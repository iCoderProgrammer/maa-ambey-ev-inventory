import { execFileSync } from 'node:child_process'
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type Page,
  type TestInfo,
} from '@playwright/test'
import { fillLogin, requirePrerequisites, signIn, unset, watchConsole } from './support'

/**
 * Opening stock REVIEW → APPROVAL → COMMIT (G-07) against the real API and
 * PostgreSQL: upload a controlled file, a SECOND user records the approval,
 * the importer commits it (first response lost: the page asks the server instead
 * of sending again), the same request replayed creates nothing, a batch with a
 * line that became a duplicate after approval is refused whole, a line with a
 * status the test configuration does not approve is refused, and users without
 * stock.import.commit cannot commit. Every scenario compares database counts
 * before and after.
 *
 * THROWAWAY DATABASE ONLY, never one that already holds committed opening stock
 * from another run of a different suite (counts are compared per batch and in
 * total). Needs:
 * - E2E_CATALOGUE_*: stock.import.preview + stock.import.commit +
 *   vehicle_units.view + stock.reconciliation.view, one or more locations in scope;
 * - E2E_H08_APPROVER_*: stock.import.approve + locations.all, WITHOUT commit;
 * - E2E_CATALOGUE_VIEWER_*: no import permission;
 * - E2E_OS_BRAND/MODEL/VARIANT naming an ACTIVE catalogue fixture, E2E_RECON_DB_*;
 * - an API with OPENING_STOCK_APPROVED_STATUSES = AVAILABLE,RECEIVED_PENDING_PDI
 *   (test configuration, not an owner decision; QUALITY_HOLD must stay out).
 * Strict mode (E2E_STRICT_RBAC=1): the API runs with RBAC_ALLOW_PROPOSED_GRANTS=false
 * and the grants above are test-only APPROVED grants (scripts/e2e/strict-test-grants.sh);
 * the test then proves that a PROPOSED grant (stock_items.view) does not count.
 * Placeholder identifiers only.
 */

const db = {
  container: process.env.E2E_RECON_DB_CONTAINER ?? '',
  user: process.env.E2E_RECON_DB_USER ?? '',
  name: process.env.E2E_RECON_DB_NAME ?? '',
}
const fixture = {
  brand: process.env.E2E_OS_BRAND ?? '',
  model: process.env.E2E_OS_MODEL ?? '',
  variant: process.env.E2E_OS_VARIANT ?? '',
}
const approverAccount = {
  username: process.env.E2E_H08_APPROVER_USERNAME ?? '',
  password: process.env.E2E_H08_APPROVER_PASSWORD ?? '',
}
const strict = process.env.E2E_STRICT_RBAC === '1'

function sql(query: string): string {
  return execFileSync(
    'docker',
    ['exec', db.container, 'psql', '-U', db.user, '-d', db.name, '-Atc', query],
    {
      encoding: 'utf8',
    },
  ).trim()
}

/** Whole-database stock counts plus one batch's rows (strings as psql prints them). */
function snapshot(batchId = '00000000-0000-0000-0000-000000000000') {
  return {
    units: sql('SELECT count(*) FROM vehicle_units'),
    movements: sql('SELECT count(*) FROM stock_movements'),
    commits: sql('SELECT count(*) FROM opening_stock_import_commits'),
    batchUnits: sql(
      `SELECT count(*) FROM vehicle_units WHERE opening_stock_batch_id = '${batchId}'`,
    ),
    batchMovements: sql(
      `SELECT count(*) FROM stock_movements WHERE source_id = '${batchId}' AND movement_type = 'OPENING_BALANCE'`,
    ),
    batchCommits: sql(
      `SELECT count(*) FROM opening_stock_import_commits WHERE batch_id = '${batchId}'`,
    ),
  }
}

const header =
  'brand,model_code,variant_code,colour,chassis_number,motor_serial,battery_serial,charger_serial,location_code,' +
  'stock_status,received_date,provenance,supplier,purchase_order_reference,goods_receipt_reference,' +
  'supplier_invoice_reference,acquisition_cost,notes'

const line = (chassis: string, location: string, status: string) =>
  [
    fixture.brand,
    fixture.model,
    fixture.variant,
    '',
    chassis,
    '',
    '',
    '',
    location,
    status,
    '2026-01-15',
    'E2E stock register',
    '',
    '',
    '',
    '',
    '1000',
    '',
  ].join(',')

const csv = (lines: string[]) =>
  Buffer.from(`#template:OS-IMPORT-1\n${header}\n${lines.join('\n')}\n`)

async function csrf(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/v1/auth/session')
  return ((await res.json()) as { data: { csrfToken: string } }).data.csrfToken
}

const tagOf = (info: TestInfo) =>
  `${info.project.name.slice(0, 1)}${Date.now().toString(36)}`.toUpperCase()

async function firstLocation(page: Page): Promise<string> {
  const me = (await (await page.request.get('/api/v1/me')).json()) as {
    data: { locationScope: { locations: { code: string }[] } }
  }
  const loc = me.data.locationScope.locations.at(0)?.code ?? ''
  expect(loc, 'E2E_CATALOGUE needs a location in scope').not.toBe('')
  return loc
}

/** Uploads through the screen, checks the preview counts, opens the review page; returns the batch ID. */
async function upload(page: Page, name: string, lines: string[], valid = lines.length) {
  await page.goto('/inventory/opening-stock')
  await page.getByLabel('Choose the CSV file').setInputFiles({
    name,
    mimeType: 'text/csv',
    buffer: csv(lines),
  })
  await page.getByRole('button', { name: 'Upload and validate' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import preview' })).toBeVisible()
  await expect(
    page.getByText('Preview completed. No inventory records have been created or modified.'),
  ).toBeVisible()
  // The preview itself never commits.
  await expect(page.getByRole('button', { name: /commit/i })).toHaveCount(0)
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? ''
  expect(id).toMatch(/^[0-9a-f-]{36}$/)
  const rows = (await (await page.request.get(`/api/v1/opening-stock-imports/${id}`)).json()) as {
    data: { status: string; summary: { totalRows: number; validRows: number } }
  }
  expect(rows.data.status).toBe('PREVIEWED')
  expect(rows.data.summary).toMatchObject({ totalRows: lines.length, validRows: valid })
  await page.getByRole('link', { name: 'Review, approve and commit' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Review and commit' })).toBeVisible()
  return id
}

/** A second, signed-in user who may approve but not commit. */
async function approverPage(browser: Browser, info: TestInfo): Promise<Page> {
  const ctx = await browser.newContext({ ...info.project.use })
  const p = await ctx.newPage()
  await p.goto('/login')
  await fillLogin(p, approverAccount.username, approverAccount.password)
  await expect(p.getByRole('button', { name: /^Account: / })).toBeVisible()
  return p
}

/** The approver records the physical-count approval through the screen. */
async function approve(approver: Page, batchId: string, reference: string) {
  await approver.goto(`/inventory/opening-stock/${batchId}/commit`)
  await expect(approver.getByRole('heading', { level: 1, name: 'Review and commit' })).toBeVisible()
  await approver.getByLabel(/Physical count reference/).fill(reference)
  await approver.getByLabel(/Physical count date/).fill('2026-11-15')
  await approver.getByRole('checkbox', { name: /reviewed the brand, model/ }).check()
  await approver.getByRole('checkbox', { name: /reviewed the duplicate/ }).check()
  await approver.getByRole('radio', { name: /^Yes/ }).check()
  await approver.getByRole('button', { name: 'Review the approval…' }).click()
  const dialog = approver.getByRole('dialog', { name: 'Record this approval?' })
  await expect(dialog.getByText(reference)).toBeVisible()
  await dialog.getByRole('button', { name: 'Record approval' }).click()
  await expect(approver.getByText('Approved', { exact: true }).first()).toBeVisible()
  // The approver holds no commit permission: the page says so and offers nothing.
  await expect(
    approver.getByText(/stock\.import\.commit permission\. You do not have it/),
  ).toBeVisible()
  await expect(approver.getByRole('button', { name: 'Commit this batch…' })).toBeDisabled()
}

async function openCommit(page: Page) {
  await page.getByRole('button', { name: 'Commit this batch…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Commit this batch into stock?' })
  await dialog.getByRole('checkbox').check()
  return dialog
}

async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true })
  await info.attach(name, { path, contentType: 'image/png' })
}

test.describe('opening stock commit (G-07)', () => {
  test.beforeEach(() => {
    requirePrerequisites(
      unset(
        'E2E_CATALOGUE_USERNAME',
        'E2E_CATALOGUE_PASSWORD',
        'E2E_H08_APPROVER_USERNAME',
        'E2E_H08_APPROVER_PASSWORD',
        'E2E_OS_BRAND',
        'E2E_OS_MODEL',
        'E2E_OS_VARIANT',
        'E2E_RECON_DB_CONTAINER',
        'E2E_RECON_DB_USER',
        'E2E_RECON_DB_NAME',
      ),
      'Prepare a throwaway database (scripts/e2e/setup-ci-database.sh, then for strict mode ' +
        'scripts/e2e/strict-test-grants.sh) and start the API with ' +
        'OPENING_STOCK_APPROVED_STATUSES=AVAILABLE,RECEIVED_PENDING_PDI (DEVELOPMENT_SETUP).',
    )
  })

  test('approve (second user), commit once through a lost response, replay is safe, provenance and ledger in the database', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(180_000)
    const problems = watchConsole(page)
    const tag = tagOf(info)
    await signIn(page, '/inventory/opening-stock', 'catalogue')

    if (strict) {
      // Strict API: only APPROVED grants count. stock_items.view is PROPOSED on the same role.
      const me = (await (await page.request.get('/api/v1/me')).json()) as {
        data: { permissions: string[] }
      }
      expect(me.data.permissions).toEqual(
        expect.arrayContaining(['stock.import.preview', 'stock.import.commit']),
      )
      expect(me.data.permissions).not.toContain('stock_items.view')
      expect(me.data.permissions).not.toContain('stock.import.approve')
    }

    const loc = await firstLocation(page)
    const id = await upload(page, `commit-${tag}.csv`, [
      line(`G7-${tag}-1`, loc, 'AVAILABLE'),
      line(`G7-${tag}-2`, loc, 'RECEIVED_PENDING_PDI'),
    ])
    await expect(page.getByText(id)).toBeVisible()
    // Not approved yet: nothing to commit.
    await expect(
      page.getByText('The batch must be approved before it can be committed.'),
    ).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /reviewed the brand, model/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Commit this batch…' })).toBeDisabled()
    const before = snapshot(id)
    expect(before).toMatchObject({ batchUnits: '0', batchMovements: '0', batchCommits: '0' })

    // Approval by a second user (no commit permission).
    const approver = await approverPage(browser, info)
    await approve(approver, id, `PC-E2E-${tag}`)
    expect(snapshot(id)).toEqual(before)
    await page.reload()
    await expect(page.getByText(`PC-E2E-${tag}`)).toBeVisible()

    // The first commit response is lost after the server committed: one POST only.
    const keys: string[] = []
    await page.route(`**/api/v1/opening-stock-imports/${id}/commit`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      keys.push(route.request().headers()['idempotency-key'] ?? '')
      await route.fetch()
      await route.abort('connectionreset')
    })
    const dialog = await openCommit(page)
    await dialog.getByRole('button', { name: /Commit 2 line/ }).dblclick()
    await expect(page.getByRole('heading', { name: /Committed · OSC-/ })).toBeVisible()
    expect(keys).toHaveLength(1)
    await page.unroute(`**/api/v1/opening-stock-imports/${id}/commit`)
    await expect(page.getByText(/2 vehicle unit\(s\) were created/)).toBeVisible()
    await expect(page.getByRole('link', { name: /^MAE-VEH-/ })).toHaveCount(2)
    await shot(page, info, 'g07-committed')

    // Database: exactly once, with provenance, one OPENING_BALANCE movement per line.
    const after = snapshot(id)
    expect(after).toMatchObject({ batchUnits: '2', batchMovements: '2', batchCommits: '1' })
    expect(Number(after.units) - Number(before.units)).toBe(2)
    expect(Number(after.movements) - Number(before.movements)).toBe(2)
    expect(Number(after.commits) - Number(before.commits)).toBe(1)
    expect(
      sql(`SELECT string_agg(v.chassis_number || ':' || v.status || ':' || v.source_type || ':' ||
             v.opening_stock_row_number || ':' || (m.from_status IS NULL) || ':' || m.to_status || ':' ||
             m.quantity_before::int || '>' || m.quantity_after::int || ':' || (m.to_location_id = v.location_id) || ':' ||
             (m.source_id = v.opening_stock_batch_id), ',' ORDER BY v.chassis_number)
           FROM vehicle_units v JOIN stock_movements m ON m.vehicle_unit_id = v.id
           WHERE v.opening_stock_batch_id = '${id}'`),
    ).toBe(
      `G7-${tag}-1:AVAILABLE:OPENING_STOCK:3:true:AVAILABLE:0>1:true:true,` +
        `G7-${tag}-2:RECEIVED_PENDING_PDI:OPENING_STOCK:4:true:RECEIVED_PENDING_PDI:0>1:true:true`,
    )
    // Balance: each unit's ledger ends at quantity 1 in its location; no other movement.
    expect(
      sql(`SELECT sum(m.quantity_after - m.quantity_before)::int FROM stock_movements m
           JOIN vehicle_units v ON v.id = m.vehicle_unit_id WHERE v.opening_stock_batch_id = '${id}'`),
    ).toBe('2')
    // The ledger check (E-06) finds no discrepancy anywhere.
    const recon = (await (await page.request.get('/api/v1/stock-reconciliation')).json()) as {
      data: { summary: { discrepancies: number; vehicleUnitsChecked: number } }
    }
    expect(recon.data.summary.discrepancies).toBe(0)
    expect(recon.data.summary.vehicleUnitsChecked).toBeGreaterThanOrEqual(2)

    // Replay: the same request again answers with the same commit and writes nothing.
    const token = await csrf(page.request)
    const replay = await page.request.post(`/api/v1/opening-stock-imports/${id}/commit`, {
      headers: { 'X-CSRF-Token': token, 'Idempotency-Key': keys[0] ?? '' },
    })
    expect(replay.status()).toBe(200)
    expect(replay.headers()['idempotent-replayed']).toBe('true')
    const replayed = (await replay.json()) as {
      data: { replayed: boolean; unitsCreated: number; batchStatus: string; reference: string }
    }
    expect(replayed.data).toMatchObject({
      replayed: true,
      unitsCreated: 2,
      batchStatus: 'COMMITTED',
    })
    // A new key for the same batch: refused, nothing written.
    const again = await page.request.post(`/api/v1/opening-stock-imports/${id}/commit`, {
      headers: { 'X-CSRF-Token': token, 'Idempotency-Key': `again-${tag}` },
    })
    expect(again.status()).toBe(409)
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe(
      'IMPORT_ALREADY_COMMITTED',
    )
    expect(snapshot(id)).toEqual(after)
    // The same chassis can never be registered twice.
    expect(
      sql(
        `SELECT count(*) FROM vehicle_units WHERE chassis_normalised IN ('G7-${tag}-1', 'G7-${tag}-2')`,
      ),
    ).toBe('2')

    // Reload: the server's commit is shown again; nothing is offered.
    await page.reload()
    await expect(
      page.getByRole('heading', { name: new RegExp(`Committed · ${replayed.data.reference}`) }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Commit this batch…' })).toHaveCount(0)

    // The vehicle shows where it came from.
    await page
      .getByRole('link', { name: /^MAE-VEH-/ })
      .first()
      .click()
    await expect(page.getByText(/^OSI-\d+ · line 3$/)).toBeVisible()
    const width = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(width).toBeLessThanOrEqual(1)
    await approver.context().close()
    expect(problems).toEqual([])
  })

  test('a line that became a duplicate after approval refuses the whole batch: nothing is created', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(180_000)
    const problems = watchConsole(page)
    const tag = tagOf(info)
    await signIn(page, '/inventory/opening-stock', 'catalogue')
    const loc = await firstLocation(page)
    const approver = await approverPage(browser, info)

    // Batch 1: two valid lines, approved.
    const first = await upload(page, `atomic-${tag}.csv`, [
      line(`G7-${tag}-A`, loc, 'AVAILABLE'),
      line(`G7-${tag}-B`, loc, 'AVAILABLE'),
    ])
    await approve(approver, first, `PC-A-${tag}`)
    // Batch 2 registers line B's chassis first (committed by the importer through the API).
    const second = await upload(page, `atomic2-${tag}.csv`, [line(`G7-${tag}-B`, loc, 'AVAILABLE')])
    await approve(approver, second, `PC-B-${tag}`)
    const committed = await page.request.post(`/api/v1/opening-stock-imports/${second}/commit`, {
      headers: { 'X-CSRF-Token': await csrf(page.request), 'Idempotency-Key': `second-${tag}` },
    })
    expect(committed.status(), await committed.text()).toBe(201)

    // Batch 1 is now refused whole: line A (still valid) is not created either.
    const before = snapshot(first)
    await page.goto(`/inventory/opening-stock/${first}/commit`)
    await expect(page.getByText(`PC-A-${tag}`)).toBeVisible()
    const answer = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith(`/${first}/commit`),
    )
    const dialog = await openCommit(page)
    await dialog.getByRole('button', { name: /Commit 2 line/ }).click()
    const res = await answer
    expect(res.status()).toBe(422)
    const body = (await res.json()) as {
      error: { code: string; details: { field: string; message: string }[] }
    }
    expect(body.error.code).toBe('IMPORT_ROWS_BLOCKED')
    expect(body.error.details.map((d) => d.field)).toEqual(['rows[4].chassis_number'])
    expect(body.error.details[0]?.message).toMatch(/DUPLICATE/)
    await expect(page.getByText('Nothing was committed.')).toBeVisible()
    await expect(page.getByRole('heading', { name: /Committed · OSC-/ })).toHaveCount(0)
    await shot(page, info, 'g07-blocked')

    // Database: identical — no unit for line A, no movement, no commit row.
    expect(snapshot(first)).toEqual(before)
    expect(before).toMatchObject({ batchUnits: '0', batchMovements: '0', batchCommits: '0' })
    expect(sql(`SELECT count(*) FROM vehicle_units WHERE chassis_normalised = 'G7-${tag}-A'`)).toBe(
      '0',
    )
    expect(sql(`SELECT count(*) FROM vehicle_units WHERE chassis_normalised = 'G7-${tag}-B'`)).toBe(
      '1',
    )
    // The batch keeps its approval and stays uncommitted.
    const batch = (await (
      await page.request.get(`/api/v1/opening-stock-imports/${first}`)
    ).json()) as {
      data: { approval: { physicalCountReference: string } | null; commit: unknown }
    }
    expect(batch.data.approval?.physicalCountReference).toBe(`PC-A-${tag}`)
    expect(batch.data.commit).toBeNull()
    await approver.context().close()
    expect(problems).toEqual([])
  })

  test('a line with an unapproved status is refused and nothing is created', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(120_000)
    const tag = tagOf(info)
    await signIn(page, '/inventory/opening-stock', 'catalogue')
    const loc = await firstLocation(page)
    const id = await upload(page, `hold-${tag}.csv`, [line(`G7-${tag}-H`, loc, 'QUALITY_HOLD')])
    const approver = await approverPage(browser, info)
    await approve(approver, id, `PC-E2E-${tag}`)
    await page.reload()
    const before = snapshot(id)
    const dialog = await openCommit(page)
    await dialog.getByRole('button', { name: /Commit 1 line/ }).click()
    await expect(page.getByText('Nothing was committed.')).toBeVisible()
    await expect(page.getByText(/STATUS_NOT_APPROVED/)).toBeVisible()
    expect(snapshot(id)).toEqual(before)
    expect(before.batchCommits).toBe('0')
    await approver.context().close()
  })

  test('users without stock.import.commit cannot commit (screen and API)', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(120_000)
    requirePrerequisites(
      unset('E2E_CATALOGUE_VIEWER_USERNAME', 'E2E_CATALOGUE_VIEWER_PASSWORD'),
      'Set E2E_CATALOGUE_VIEWER_* (a user without import permissions).',
    )
    const tag = tagOf(info)
    await signIn(page, '/inventory/opening-stock', 'catalogue')
    const loc = await firstLocation(page)
    const id = await upload(page, `deny-${tag}.csv`, [line(`G7-${tag}-D`, loc, 'AVAILABLE')])
    const approver = await approverPage(browser, info)
    await approve(approver, id, `PC-D-${tag}`)
    const before = snapshot(id)

    // The approver (approve only) is refused by the API.
    const byApprover = await approver.request.post(`/api/v1/opening-stock-imports/${id}/commit`, {
      headers: { 'X-CSRF-Token': await csrf(approver.request), 'Idempotency-Key': `deny-a-${tag}` },
    })
    expect(byApprover.status()).toBe(403)

    // A user without any import permission: the screen is denied, the API too.
    const vctx = await browser.newContext({ ...info.project.use })
    const viewer = await vctx.newPage()
    await signIn(viewer, `/inventory/opening-stock/${id}/commit`, 'catalogueViewer')
    await expect(viewer.getByText(/do not have permission/i)).toBeVisible()
    const byViewer = await viewer.request.post(`/api/v1/opening-stock-imports/${id}/commit`, {
      headers: { 'X-CSRF-Token': await csrf(viewer.request), 'Idempotency-Key': `deny-v-${tag}` },
    })
    expect(byViewer.status()).toBe(403)
    expect(snapshot(id)).toEqual(before)
    expect(before.batchCommits).toBe('0')
    await vctx.close()
    await approver.context().close()
  })
})
