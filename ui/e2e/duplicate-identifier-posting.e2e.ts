import { execFileSync } from 'node:child_process'
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test'
import { registerUnitThroughReceipt } from './receivedUnit'
import { hasAccount, requirePrerequisites, signIn, unset, watchConsole } from './support'

/**
 * D-05 close-out: duplicate chassis/frame numbers against the real posting route
 * (D-07), API and PostgreSQL.
 *
 * Draft saves only compare chassis numbers with other receipts; a vehicle that
 * exists without a receipt (opening stock, G-07) is caught when the receipt is
 * posted, by the unique index `vehicle_units_chassis_key`. That is the live
 * path to 409 DUPLICATE_IDENTIFIER exercised here, then the correction. A chassis
 * registered through a posted receipt is refused earlier, at draft save.
 *
 * THROWAWAY DATABASE ONLY (scripts/e2e/setup-ci-database.sh). Needs, besides the
 * CI grants: stock.import.approve and stock.import.commit on E2E_CATALOGUE's role
 * (PROPOSED test grants), an API started with OPENING_STOCK_APPROVED_STATUSES
 * containing AVAILABLE (test configuration), the E2E_PO_* and E2E_OS_* fixtures,
 * and E2E_RECON_DB_* for the ledger counts. Placeholder identifiers only; posted
 * stock is append-only, so the test's units stay (their chassis carry its tag).
 */

const db = {
  container: process.env.E2E_RECON_DB_CONTAINER ?? '',
  user: process.env.E2E_RECON_DB_USER ?? '',
  name: process.env.E2E_RECON_DB_NAME ?? '',
}

function sql(query: string): string {
  return execFileSync(
    'docker',
    ['exec', db.container, 'psql', '-U', db.user, '-d', db.name, '-Atc', query],
    { encoding: 'utf8' },
  ).trim()
}

async function csrf(request: APIRequestContext): Promise<string> {
  const res = await request.get('/api/v1/auth/session')
  return ((await res.json()) as { data: { csrfToken: string } }).data.csrfToken
}

async function call<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  data?: object,
  key?: string,
): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrf(page.request)
  if (key) headers['Idempotency-Key'] = key
  const res = await page.request.fetch(`/api/v1${path}`, { method, headers, data })
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
  return ((await res.json()) as { data: T }).data
}

type ListOf<T> = { items: T[] }
interface Draft {
  id: string
  number: string
  version: number
  status: string
  lines: { purchaseOrderLineId: string }[]
}

function day(offset = 0): string {
  const d = new Date(Date.now() + offset * 86_400_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Full-page screenshot kept in the test's output folder (evidence) and attached to the report. */
async function shot(page: Page, info: TestInfo, name: string) {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path, fullPage: true })
  await info.attach(name, { path, contentType: 'image/png' })
}

const chassisField = (page: Page, unit: number) =>
  page.getByLabel(`Chassis/frame number (line 1, unit ${String(unit)})`)

/** An approved one-unit PO for the E2E_PO_* fixture (creator submits, a second user approves). */
async function approvedPO(page: Page, approver: Page): Promise<{ id: string; number: string }> {
  const q = (v: string | undefined) => encodeURIComponent(v ?? '')
  const supplierId = (
    await call<ListOf<{ id: string }>>(
      page,
      'GET',
      `/suppliers?q=${q(process.env.E2E_PO_SUPPLIER)}`,
    )
  ).items[0]?.id
  const brandId =
    (await call<ListOf<{ id: string }>>(page, 'GET', `/brands?q=${q(process.env.E2E_PO_BRAND)}`))
      .items[0]?.id ?? ''
  const modelId =
    (await call<ListOf<{ id: string }>>(page, 'GET', `/models?brandId=${brandId}`)).items[0]?.id ??
    ''
  const variantId =
    (await call<ListOf<{ id: string }>>(page, 'GET', `/variants?modelId=${modelId}`)).items[0]
      ?.id ?? ''
  const po = await call<{ id: string; number: string; version: number }>(
    page,
    'POST',
    '/purchase-orders',
    {
      supplierId,
      expectedDate: day(7),
      lines: [{ brandId, modelId, variantId, quantity: 1, unitCost: '950.00' }],
    },
  )
  const sub = await call<{ version: number }>(page, 'POST', `/purchase-orders/${po.id}/submit`, {
    version: po.version,
  })
  await call(approver, 'POST', `/purchase-orders/${po.id}/approve`, { version: sub.version })
  return po
}

/**
 * Registers one AVAILABLE opening-stock vehicle with `chassis` through the
 * product's G-07 path (preview upload → approval → commit). Test precondition,
 * not under test here.
 */
async function registerOpeningStockUnit(page: Page, tag: string, chassis: string, loc: string) {
  const header =
    'brand,model_code,variant_code,colour,chassis_number,motor_serial,battery_serial,charger_serial,location_code,' +
    'stock_status,received_date,provenance,supplier,purchase_order_reference,goods_receipt_reference,' +
    'supplier_invoice_reference,acquisition_cost,notes'
  const row = [
    process.env.E2E_OS_BRAND,
    process.env.E2E_OS_MODEL,
    process.env.E2E_OS_VARIANT,
    '',
    chassis,
    '',
    '',
    '',
    loc,
    'AVAILABLE',
    '2026-01-15',
    'E2E stock register',
    '',
    '',
    '',
    '',
    '1000',
    '',
  ].join(',')
  const upload = await page.request.post('/api/v1/opening-stock-imports', {
    headers: { 'X-CSRF-Token': await csrf(page.request), 'Idempotency-Key': `os-${tag}` },
    multipart: {
      file: {
        name: `d05-${tag}.csv`,
        mimeType: 'text/csv',
        buffer: Buffer.from(`#template:OS-IMPORT-1\n${header}\n${row}\n`),
      },
    },
  })
  expect(upload.ok(), `upload: ${await upload.text()}`).toBe(true)
  const batch = ((await upload.json()) as { data: { id: string } }).data
  await call(page, 'POST', `/opening-stock-imports/${batch.id}/approval`, {
    physicalCountReference: `PC-D05-${tag}`,
    physicalCountDate: day(-1),
    mappingsReviewed: true,
    duplicatesReviewed: true,
    receivedDatesApproved: true,
  })
  await call(page, 'POST', `/opening-stock-imports/${batch.id}/commit`, undefined, `osc-${tag}`)
  const units = await call<ListOf<{ id: string; chassisNumber: string }>>(
    page,
    'GET',
    `/vehicle-units?q=${encodeURIComponent(chassis)}`,
  )
  const unit = units.items.find((u) => u.chassisNumber === chassis)
  expect(unit, 'the opening-stock commit did not register the unit').toBeTruthy()
  return unit?.id ?? ''
}

test.describe('duplicate chassis on goods receipt posting (D-05 + D-07)', () => {
  test.beforeEach(() => {
    requirePrerequisites(
      [
        ...(hasAccount('catalogue') ? [] : ['E2E_CATALOGUE_USERNAME/PASSWORD']),
        ...(hasAccount('priceApprover') ? [] : ['E2E_PRICE_APPROVER_USERNAME/PASSWORD']),
        ...unset(
          'E2E_PO_SUPPLIER',
          'E2E_PO_BRAND',
          'E2E_OS_BRAND',
          'E2E_OS_MODEL',
          'E2E_OS_VARIANT',
          'E2E_RECON_DB_CONTAINER',
          'E2E_RECON_DB_USER',
          'E2E_RECON_DB_NAME',
        ),
      ],
      'Prepare a throwaway database with scripts/e2e/setup-ci-database.sh, grant stock.import.approve/commit ' +
        '(test only) and start the API with OPENING_STOCK_APPROVED_STATUSES=AVAILABLE (DEVELOPMENT_SETUP).',
    )
  })

  test('posting refuses an already registered chassis, changes nothing, and posts once corrected', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(180_000)
    const problems = watchConsole(page)
    const tag = `${info.project.name.slice(0, 1)}${Date.now().toString(36)}`.toUpperCase()
    const existing = `D5-${tag}-OS`
    await signIn(page, '/', 'catalogue')
    const actx = await browser.newContext({ ...info.project.use })
    const approver = await actx.newPage()
    await signIn(approver, '/', 'priceApprover')
    const loc = (
      await call<{ locationScope: { locations: { id: string; code: string; name: string }[] } }>(
        page,
        'GET',
        '/me',
      )
    ).locationScope.locations[0]
    expect(loc, 'E2E_CATALOGUE needs a location in scope').toBeTruthy()

    // The existing vehicle: registered from opening stock (no goods receipt carries its chassis).
    const existingId = await registerOpeningStockUnit(page, tag, existing, loc.code)
    await page.goto(`/inventory/vehicles/${existingId}`)
    await expect(page.getByText(existing).filter({ visible: true }).first()).toBeVisible()
    const unitRow = () =>
      sql(
        `SELECT status || '|' || version || '|' || coalesce(location_id::text, '') || '|' || source_type
         FROM vehicle_units WHERE id = '${existingId}'`,
      )
    const existingBefore = unitRow()
    expect(existingBefore).toMatch(/\|OPENING_STOCK$/)

    // A draft whose only unit repeats that chassis in another case and spacing (normalised equal).
    const po = await approvedPO(page, approver)
    let d = await call<Draft>(
      page,
      'POST',
      '/goods-receipts',
      { purchaseOrderId: po.id, receivedDate: day(0), supplierReference: `DC-${tag}` },
      `grn-${tag}`,
    )
    d = await call<Draft>(page, 'PUT', `/goods-receipts/${d.id}`, {
      version: d.version,
      receivedDate: day(0),
      supplierReference: `DC-${tag}`,
      lines: [
        {
          purchaseOrderLineId: d.lines[0]?.purchaseOrderLineId,
          receivedQuantity: 1,
          acceptedQuantity: 1,
          rejectedQuantity: 0,
          units: [{ condition: 'ACCEPTED', chassisNumber: ` ${existing.toLowerCase()} ` }],
        },
      ],
    })
    expect(d.status).toBe('DRAFT')

    const counts = () => ({
      units: sql('SELECT count(*) FROM vehicle_units'),
      movements: sql('SELECT count(*) FROM stock_movements'),
      forReceipt: sql(
        `SELECT count(*) FROM vehicle_units v JOIN goods_receipt_units u ON u.id = v.goods_receipt_unit_id
         WHERE u.goods_receipt_id = '${d.id}'`,
      ),
      receipt: sql(`SELECT status || '|' || version FROM goods_receipts WHERE id = '${d.id}'`),
      poReceived: sql(
        `SELECT sum(received_quantity)::text FROM purchase_order_lines WHERE purchase_order_id = '${po.id}'`,
      ),
      chassisRows: sql(
        `SELECT count(*) FROM vehicle_units WHERE chassis_normalised = '${existing.toUpperCase()}'`,
      ),
    })
    const before = counts()
    expect(before).toMatchObject({ forReceipt: '0', poReceived: '0', chassisRows: '1' })

    // Post through the screen: refused with the field named; nothing posted.
    await page.goto(`/procurement/goods-receipts/${d.id}`)
    await expect(page.getByRole('heading', { level: 1, name: d.number })).toBeVisible()
    await page.getByRole('button', { name: 'Post receipt' }).click()
    const dialog = page.getByRole('dialog', { name: `Post ${d.number}?` })
    await dialog.getByLabel(/Received at/).selectOption({ label: `${loc.code} — ${loc.name}` })
    const postRequests: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith(`/goods-receipts/${d.id}/post`))
        postRequests.push(r.headers()['idempotency-key'] ?? '')
    })
    const answer = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith(`/goods-receipts/${d.id}/post`),
    )
    await dialog.getByRole('button', { name: 'Post receipt' }).click()
    const res = await answer
    expect(res.status()).toBe(409)
    const body = (await res.json()) as {
      error: { code: string; message: string; details: { field: string; message: string }[] }
    }
    expect(body.error.code).toBe('DUPLICATE_IDENTIFIER')
    expect(body.error.details).toEqual([
      { field: 'lines[0].units[0].chassisNumber', message: 'is already registered' },
    ])
    // Nothing about the other vehicle is disclosed.
    expect(JSON.stringify(body)).not.toContain(existingId)
    expect(JSON.stringify(body).toUpperCase()).not.toContain(existing.toUpperCase())

    await expect(
      dialog.getByText(
        'A chassis/frame number is already registered to another vehicle. Nothing was posted:',
      ),
    ).toBeVisible()
    await expect(dialog.getByText('Line 1, unit 1: chassis/frame number')).toBeVisible()
    await expect(dialog.getByText(/already registered to another vehicle$/)).toBeVisible()
    await expect(dialog.getByText(/ posted\./)).toHaveCount(0)
    // One request, no automatic retry.
    await page.waitForTimeout(1_000)
    expect(postRequests).toHaveLength(1)
    await shot(page, info, 'd05-posting-refused')

    // Database: receipt still DRAFT at the same version; no unit, movement or PO change.
    expect(counts()).toEqual(before)
    expect(unitRow()).toBe(existingBefore)
    expect(
      (await call<{ status: string; version: number }>(page, 'GET', `/goods-receipts/${d.id}`))
        .status,
    ).toBe('DRAFT')
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // After a reload the receipt is still a draft and still offers posting.
    await page.reload()
    await expect(page.getByRole('button', { name: 'Post receipt' })).toBeVisible()
    await expect(
      page.getByRole('list', { name: 'Vehicle units registered by this receipt' }),
    ).toHaveCount(0)

    // Correct the chassis in the editor, save, and post the same receipt once.
    const fixed = `D5-${tag}-NEW`
    await page.getByRole('button', { name: /Unit identifiers/ }).click()
    await chassisField(page, 1).fill(fixed)
    await page.getByRole('button', { name: 'Save draft' }).click()
    await expect(page.getByText(/Draft saved .* Stock is unchanged/)).toBeVisible()
    await page.getByRole('button', { name: 'Post receipt' }).click()
    const again = page.getByRole('dialog', { name: `Post ${d.number}?` })
    await again.getByLabel(/Received at/).selectOption({ label: `${loc.code} — ${loc.name}` })
    await again.getByRole('button', { name: 'Post receipt' }).click()
    await expect(
      page.getByText(new RegExp(`${d.number} posted\\.`)).filter({ visible: true }),
    ).toBeVisible()
    expect(postRequests).toHaveLength(2)
    await expect(
      page
        .getByRole('list', { name: 'Vehicle units registered by this receipt' })
        .getByText('Awaiting PDI'),
    ).toHaveCount(1)
    await shot(page, info, 'd05-corrected-posted')

    const after = counts()
    expect(Number(after.units)).toBe(Number(before.units) + 1)
    expect(Number(after.movements)).toBeGreaterThan(Number(before.movements))
    expect(after).toMatchObject({ forReceipt: '1', poReceived: '1', chassisRows: '1' })
    expect(after.receipt).toMatch(/^POSTED\|/)
    expect(
      sql(`SELECT count(*) FROM vehicle_units WHERE chassis_normalised = '${fixed.toUpperCase()}'`),
    ).toBe('1')
    // The movements added belong to the new unit only; the existing vehicle is untouched.
    expect(
      sql(
        `SELECT count(*) FROM stock_movements m JOIN vehicle_units v ON v.id = m.vehicle_unit_id
         WHERE v.chassis_normalised = '${fixed.toUpperCase()}'`,
      ),
    ).toBe(String(Number(after.movements) - Number(before.movements)))
    expect(unitRow()).toBe(existingBefore)

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(1)
    await actx.close()
    expect(problems).toEqual([])
  })

  test('a chassis registered through a posted receipt is refused at draft save, on its field', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(180_000)
    const problems = watchConsole(page)
    const tag = `${info.project.name.slice(0, 1)}${Date.now().toString(36)}`.toUpperCase()
    const existing = `D5-${tag}-GRN`
    await signIn(page, '/', 'catalogue')
    const actx = await browser.newContext({ ...info.project.use })
    const approver = await actx.newPage()
    await signIn(approver, '/', 'priceApprover')
    await registerUnitThroughReceipt(page, approver, `${tag}A`, existing)

    const po = await approvedPO(page, approver)
    const d = await call<Draft>(
      page,
      'POST',
      '/goods-receipts',
      { purchaseOrderId: po.id, receivedDate: day(0), supplierReference: `DC-${tag}` },
      `grn-${tag}`,
    )
    const before = {
      units: sql('SELECT count(*) FROM vehicle_units'),
      movements: sql('SELECT count(*) FROM stock_movements'),
      receipt: sql(`SELECT status || '|' || version FROM goods_receipts WHERE id = '${d.id}'`),
    }

    await page.goto(`/procurement/goods-receipts/${d.id}`)
    await expect(page.getByRole('heading', { level: 1, name: d.number })).toBeVisible()
    await page.getByLabel('Received (line 1)').fill('1')
    await page.getByRole('button', { name: /Unit identifiers/ }).click()
    await page.getByRole('button', { name: 'Add unit' }).click()
    await chassisField(page, 1).fill(existing.toLowerCase())
    const answer = page.waitForResponse(
      (r) => r.request().method() === 'PUT' && r.url().endsWith(`/goods-receipts/${d.id}`),
    )
    await page.getByRole('button', { name: 'Save draft' }).click()
    const res = await answer
    expect(res.status()).toBe(409)
    const body = (await res.json()) as { error: { code: string; details: { field: string }[] } }
    expect(body.error.code).toBe('DUPLICATE')
    expect(body.error.details.map((x) => x.field)).toEqual(['lines[0].units[0].chassisNumber'])
    await expect(
      page.getByText(/is already on the posted goods receipt GRN-\d{6}/).first(),
    ).toBeVisible()
    // Entries kept for correction; nothing saved or registered.
    await expect(chassisField(page, 1)).toHaveValue(existing.toLowerCase())
    expect({
      units: sql('SELECT count(*) FROM vehicle_units'),
      movements: sql('SELECT count(*) FROM stock_movements'),
      receipt: sql(`SELECT status || '|' || version FROM goods_receipts WHERE id = '${d.id}'`),
    }).toEqual(before)
    await shot(page, info, 'd05-draft-refused')
    await actx.close()
    expect(problems).toEqual([])
  })
})
