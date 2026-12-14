import { execFileSync } from 'node:child_process'
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test'
import { fillLogin, requirePrerequisites, signIn, unset, watchConsole } from './support'

/**
 * Stock ageing (E-07) of OPENING-STOCK units next to GOODS-RECEIPT units,
 * against the real API and PostgreSQL.
 *
 * - The band edges are read from GET /stock-ageing/configuration (never assumed):
 *   one opening-stock unit on each edge of every band, plus one held since
 *   2000-01-01. The file is uploaded through the G-06 screen, approved by a
 *   SECOND user with "received dates are the agreed opening-stock dates" = yes,
 *   and committed (G-07). Its units must age from the file's date.
 * - A second batch approved with "no" has no age (OPENING_NOT_APPROVED).
 * - Two goods receipts (fresh approved POs) are posted with received dates on
 *   the first band edge (max of band 1, min of band 2): GRN origin.
 * - API list/detail/summary/band filter, the database and the vehicle screens
 *   must agree; every unit is counted once; one stock movement per unit.
 *
 * THROWAWAY DATABASE ONLY. Needs (scripts/e2e/setup-ci-database.sh + the
 * documented test grants): E2E_CATALOGUE_* (stock.import.preview, stock.import.commit,
 * purchase_orders.view/manage, goods_receipts.view/manage/post, vehicle_units.view,
 * a location in scope), E2E_H08_APPROVER_* (stock.import.approve, purchase_orders.approve),
 * E2E_OS_* and E2E_PO_* fixtures, E2E_RECON_DB_*, and an API with
 * OPENING_STOCK_APPROVED_STATUSES containing AVAILABLE (a test setting, not OQ-47).
 * Ages use the business date in Asia/Kolkata (BUSINESS_TIME_ZONE default).
 */

const db = {
  container: process.env.E2E_RECON_DB_CONTAINER ?? '',
  user: process.env.E2E_RECON_DB_USER ?? '',
  name: process.env.E2E_RECON_DB_NAME ?? '',
}
const approverAccount = {
  username: process.env.E2E_H08_APPROVER_USERNAME ?? '',
  password: process.env.E2E_H08_APPROVER_PASSWORD ?? '',
}

function sql(query: string): string {
  return execFileSync(
    'docker',
    ['exec', db.container, 'psql', '-U', db.user, '-d', db.name, '-Atc', query],
    { encoding: 'utf8' },
  ).trim()
}

async function csrf(page: Page): Promise<string> {
  const res = await page.request.get('/api/v1/auth/session')
  return ((await res.json()) as { data: { csrfToken: string } }).data.csrfToken
}

async function call<T>(
  page: Page,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  data?: object,
  key?: string,
) {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['X-CSRF-Token'] = await csrf(page)
  if (key) headers['Idempotency-Key'] = key
  const res = await page.request.fetch(`/api/v1${path}`, { method, headers, data })
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true)
  return ((await res.json()) as { data: T }).data
}

/** Today's business date (Asia/Kolkata) minus days, as YYYY-MM-DD. */
function businessDay(minusDays: number): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(y, m - 1, d - minusDays)).toISOString().slice(0, 10)
}

function daysSince(date: string): number {
  const today = businessDay(0)
  return Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000)
}

interface Band {
  key: string
  label: string
  minDays: number
  maxDays: number | null
}
interface Ageing {
  status: string
  originDate: string | null
  originSource: string | null
  ageDays: number | null
  bandKey: string | null
  bandLabel: string | null
  missingReason: string | null
  asOf: string
}
interface Unit {
  id: string
  unitNumber: string
  chassisNumber: string | null
  sourceType: string
  ageDays: number | null
  ageing: Ageing
}
interface Summary {
  asOf: string
  total: number
  withOrigin: number
  missingOrigin: number
  unbanded: number
  bands: (Band & { count: number })[]
  missingByReason: Record<string, number>
}
interface ListOf<T> {
  items: T[]
}

const bandOf = (bands: Band[], age: number) =>
  bands.find((b) => b.minDays <= age && (b.maxDays === null || age <= b.maxDays))

const header =
  'brand,model_code,variant_code,colour,chassis_number,motor_serial,battery_serial,charger_serial,location_code,' +
  'stock_status,received_date,provenance,supplier,purchase_order_reference,goods_receipt_reference,' +
  'supplier_invoice_reference,acquisition_cost,notes'

function csv(lines: { chassis: string; date: string; loc: string }[]): Buffer {
  const rows = lines.map(({ chassis, date, loc }) =>
    [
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
      date,
      'E2E stock register',
      '',
      '',
      '',
      '',
      '1000',
      '',
    ].join(','),
  )
  return Buffer.from(`#template:OS-IMPORT-1\n${header}\n${rows.join('\n')}\n`)
}

/** G-06 screen upload; returns the batch ID. */
async function upload(page: Page, name: string, buffer: Buffer, rows: number): Promise<string> {
  await page.goto('/inventory/opening-stock')
  await page.getByLabel('Choose the CSV file').setInputFiles({ name, mimeType: 'text/csv', buffer })
  await page.getByRole('button', { name: 'Upload and validate' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import preview' })).toBeVisible()
  const id = new URL(page.url()).pathname.split('/').at(-1) ?? ''
  const b = await call<{ summary: { totalRows: number; validRows: number } }>(
    page,
    'GET',
    `/opening-stock-imports/${id}`,
  )
  expect(b.summary).toMatchObject({ totalRows: rows, validRows: rows })
  return id
}

async function approverPage(browser: Browser, info: TestInfo): Promise<Page> {
  const ctx = await browser.newContext({ ...info.project.use })
  const p = await ctx.newPage()
  await p.goto('/login')
  await fillLogin(p, approverAccount.username, approverAccount.password)
  await expect(p.getByRole('button', { name: /^Account: / })).toBeVisible()
  return p
}

async function approveAndCommit(
  page: Page,
  approver: Page,
  id: string,
  datesApproved: boolean,
  key: string,
) {
  await call(approver, 'POST', `/opening-stock-imports/${id}/approval`, {
    physicalCountReference: `PC-${key}`,
    physicalCountDate: businessDay(1),
    mappingsReviewed: true,
    duplicatesReviewed: true,
    receivedDatesApproved: datesApproved,
  })
  return call<{ unitsCreated: number; reference: string; batchReference: string }>(
    page,
    'POST',
    `/opening-stock-imports/${id}/commit`,
    undefined,
    key,
  )
}

/** One posted goods receipt (fresh approved PO, quantity 1) received `receivedDate`; returns the unit ID. */
async function postedReceiptUnit(
  page: Page,
  approver: Page,
  chassis: string,
  receivedDate: string,
  locId: string,
) {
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
  const po = await call<{ id: string; version: number }>(page, 'POST', '/purchase-orders', {
    supplierId,
    expectedDate: businessDay(-7),
    lines: [{ brandId, modelId, variantId, quantity: 1, unitCost: '950.00' }],
  })
  const sub = await call<{ version: number }>(page, 'POST', `/purchase-orders/${po.id}/submit`, {
    version: po.version,
  })
  await call(approver, 'POST', `/purchase-orders/${po.id}/approve`, { version: sub.version })
  let grn = await call<{ id: string; version: number; lines: { purchaseOrderLineId: string }[] }>(
    page,
    'POST',
    '/goods-receipts',
    { purchaseOrderId: po.id, receivedDate, supplierReference: `DC-${chassis}` },
    `grn-${chassis}`,
  )
  grn = await call(page, 'PUT', `/goods-receipts/${grn.id}`, {
    version: grn.version,
    receivedDate,
    supplierReference: `DC-${chassis}`,
    lines: [
      {
        purchaseOrderLineId: grn.lines[0]?.purchaseOrderLineId,
        receivedQuantity: 1,
        acceptedQuantity: 1,
        rejectedQuantity: 0,
        units: [{ condition: 'ACCEPTED', chassisNumber: chassis }],
      },
    ],
  })
  const posted = await call<{ vehicleUnits: { vehicleUnitId: string }[] }>(
    page,
    'POST',
    `/goods-receipts/${grn.id}/post`,
    { version: grn.version, locationId: locId },
    `post-${chassis}`,
  )
  return { unitId: posted.vehicleUnits[0]?.vehicleUnitId ?? '', grnId: grn.id }
}

test.describe('stock ageing of opening stock (E-07 × G-07)', () => {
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
        'E2E_PO_SUPPLIER',
        'E2E_PO_BRAND',
        'E2E_RECON_DB_CONTAINER',
        'E2E_RECON_DB_USER',
        'E2E_RECON_DB_NAME',
      ),
      'Prepare a throwaway database (scripts/e2e/setup-ci-database.sh + documented test grants) and start the ' +
        'API with OPENING_STOCK_APPROVED_STATUSES containing AVAILABLE (DEVELOPMENT_SETUP).',
    )
  })

  test('opening-stock and goods-receipt units age from their own approved dates at every band edge; API, database and screens agree', async ({
    page,
    browser,
  }, info) => {
    test.setTimeout(240_000)
    const problems = watchConsole(page)
    const tag = `${info.project.name.slice(0, 1)}${Date.now().toString(36)}`.toUpperCase()
    await signIn(page, '/', 'catalogue')
    const me = await call<{ locationScope: { locations: { id: string; code: string }[] } }>(
      page,
      'GET',
      '/me',
    )
    const loc = me.locationScope.locations.at(0)
    expect(loc, 'E2E_CATALOGUE needs a location in scope').toBeTruthy()
    const locId = loc?.id ?? ''
    const locCode = loc?.code ?? ''

    // The CURRENT configuration (bands and boundary rule come from the server).
    const config = await call<{
      bandSet: { bands: Band[] } | null
      asOf: string
      timeZone: string
    }>(page, 'GET', '/stock-ageing/configuration')
    expect(config.timeZone).toBe('Asia/Kolkata')
    expect(config.asOf).toBe(businessDay(0))
    const bands = config.bandSet?.bands ?? []
    expect(bands.length, 'a band configuration is needed').toBeGreaterThan(0)
    const edges = [
      ...new Set(bands.flatMap((b) => (b.maxDays === null ? [b.minDays] : [b.minDays, b.maxDays]))),
    ]
    const ages = [...edges, daysSince('2000-01-01')]
    const osChassis = (age: number) => `${tag}-OS-${String(age)}`

    // Scenario B: opening stock through G-06 (screen) and G-07 (second-user approval, commit).
    const approver = await approverPage(browser, info)
    const batch = await upload(
      page,
      `ageing-${tag}.csv`,
      csv(ages.map((age) => ({ chassis: osChassis(age), date: businessDay(age), loc: locCode }))),
      ages.length,
    )
    const committed = await approveAndCommit(page, approver, batch, true, `ag-${tag}`)
    expect(committed.unitsCreated).toBe(ages.length)
    // A batch whose dates were NOT approved.
    const unapproved = await upload(
      page,
      `ageing-na-${tag}.csv`,
      csv([{ chassis: `${tag}-NA-1`, date: businessDay(45), loc: locCode }]),
      1,
    )
    await approveAndCommit(page, approver, unapproved, false, `na-${tag}`)

    // Scenario A/D: two goods receipts on the first band edge (GRN origin).
    const first = bands.at(0)
    expect(first?.maxDays, 'the first band must be closed').not.toBeNull()
    const grnAges = [first?.maxDays ?? 0, (first?.maxDays ?? 0) + 1]
    const grn = new Map<number, { unitId: string; grnId: string }>()
    for (const age of grnAges)
      grn.set(
        age,
        await postedReceiptUnit(
          page,
          approver,
          `${tag}-GR-${String(age)}`,
          businessDay(age),
          locId,
        ),
      )
    await approver.context().close()

    // API: every unit, its own origin, age and band.
    const listed = await call<ListOf<Unit>>(page, 'GET', `/vehicle-units?q=${tag}&limit=100`)
    expect(listed.items).toHaveLength(ages.length + 1 + grnAges.length)
    const byChassis = new Map(listed.items.map((u) => [u.chassisNumber ?? '', u]))
    const expectedBand = new Map<string, number>()
    for (const age of ages) {
      const u = byChassis.get(osChassis(age))
      const band = bandOf(bands, age)
      expectedBand.set(band?.key ?? '', (expectedBand.get(band?.key ?? '') ?? 0) + 1)
      expect(u?.sourceType, `opening ${String(age)}`).toBe('OPENING_STOCK')
      expect(u?.ageing, `opening ${String(age)}`).toMatchObject({
        status: 'AGED',
        originSource: 'OPENING_STOCK',
        originDate: businessDay(age),
        ageDays: age,
        bandKey: band?.key,
        bandLabel: band?.label,
        asOf: businessDay(0),
      })
      expect(u?.ageDays).toBe(age)
    }
    for (const age of grnAges) {
      const u = byChassis.get(`${tag}-GR-${String(age)}`)
      const band = bandOf(bands, age)
      expectedBand.set(band?.key ?? '', (expectedBand.get(band?.key ?? '') ?? 0) + 1)
      expect(u?.sourceType, `receipt ${String(age)}`).toBe('GOODS_RECEIPT')
      expect(u?.ageing, `receipt ${String(age)}`).toMatchObject({
        status: 'AGED',
        originSource: 'GRN',
        originDate: businessDay(age),
        ageDays: age,
        bandKey: band?.key,
      })
    }
    const na = byChassis.get(`${tag}-NA-1`)
    expect(na?.ageing).toMatchObject({
      status: 'MISSING_ORIGIN',
      ageDays: null,
      bandKey: null,
      missingReason: 'OPENING_NOT_APPROVED',
    })

    // Scenario D: the summary counts each unit once; bands reconcile with the units.
    const summary = await call<Summary>(page, 'GET', `/vehicle-units/ageing-summary?q=${tag}`)
    expect(summary.total).toBe(listed.items.length)
    expect(summary.withOrigin).toBe(ages.length + grnAges.length)
    expect(summary.missingOrigin).toBe(1)
    expect(summary.missingByReason).toEqual({ OPENING_NOT_APPROVED: 1 })
    expect(summary.unbanded).toBe(0)
    for (const b of summary.bands)
      expect(b.count, `band ${b.key}`).toBe(expectedBand.get(b.key) ?? 0)
    expect(summary.bands.reduce((n, b) => n + b.count, 0)).toBe(summary.withOrigin)
    // Band filter (server-side) equals the summary count of that band.
    for (const b of bands) {
      const f = await call<ListOf<Unit>>(
        page,
        'GET',
        `/vehicle-units?q=${tag}&ageingBand=${b.key}&limit=100`,
      )
      expect(f.items.map((u) => u.ageing.bandKey).every((k) => k === b.key)).toBe(true)
      expect(f.items).toHaveLength(expectedBand.get(b.key) ?? 0)
    }
    // Exact age filter on the first band edge: one opening-stock unit + one receipt unit.
    const edge = String(first?.maxDays ?? 0)
    const atEdge = await call<ListOf<Unit>>(
      page,
      'GET',
      `/vehicle-units?q=${tag}&minAgeDays=${edge}&maxAgeDays=${edge}&limit=100`,
    )
    expect(atEdge.items.map((u) => u.ageing.originSource).sort()).toEqual(['GRN', 'OPENING_STOCK'])
    const known = await call<ListOf<Unit>>(
      page,
      'GET',
      `/vehicle-units?q=${tag}&originStatus=KNOWN&limit=100`,
    )
    expect(known.items).toHaveLength(summary.withOrigin)
    const tooOld = await page.request.get(`/api/v1/vehicle-units?maxAgeDays=36501`)
    expect(tooOld.status()).toBe(422)

    // Sources: opening stock points at its batch line; receipts at their receipt.
    const osDetail = await call<{ source: Record<string, unknown> }>(
      page,
      'GET',
      `/vehicle-units/${byChassis.get(osChassis(0))?.id ?? ''}`,
    )
    expect(osDetail.source).toMatchObject({
      type: 'OPENING_STOCK',
      openingStockBatchId: batch,
      goodsReceiptId: null,
      purchaseOrderId: null,
    })
    const grnDetail = await call<{ source: Record<string, unknown> }>(
      page,
      'GET',
      `/vehicle-units/${grn.get(grnAges[0] ?? 0)?.unitId ?? ''}`,
    )
    expect(grnDetail.source).toMatchObject({
      type: 'GOODS_RECEIPT',
      goodsReceiptId: grn.get(grnAges[0] ?? 0)?.grnId,
      openingStockBatchId: null,
    })

    // Scenario E: the database — dates as approved, one unit per chassis, one movement per unit.
    const rows =
      sql(`SELECT v.chassis_number || '|' || v.source_type || '|' || to_char(v.received_date, 'YYYY-MM-DD')
        || '|' || (v.goods_receipt_id IS NOT NULL) || '|' || (v.opening_stock_batch_id IS NOT NULL) || '|'
        || (SELECT count(*) FROM stock_movements m WHERE m.vehicle_unit_id = v.id)
      FROM vehicle_units v WHERE v.chassis_normalised LIKE '${tag}-%' ORDER BY 1`).split('\n')
    const want = [
      ...ages.map((a) => `${osChassis(a)}|OPENING_STOCK|${businessDay(a)}|false|true|1`),
      `${tag}-NA-1|OPENING_STOCK|${businessDay(45)}|false|true|1`,
      ...grnAges.map((a) => `${tag}-GR-${String(a)}|GOODS_RECEIPT|${businessDay(a)}|true|false|1`),
    ].sort()
    expect(rows).toEqual(want)
    expect(
      sql(
        `SELECT count(DISTINCT chassis_normalised) FROM vehicle_units WHERE chassis_normalised LIKE '${tag}-%'`,
      ),
    ).toBe(String(want.length))
    expect(
      sql(`SELECT received_dates_approved FROM opening_stock_import_approvals WHERE batch_id IN ('${batch}', '${unapproved}')
           ORDER BY received_dates_approved`),
    ).toBe('f\nt')
    // The ledger check agrees.
    const recon = await call<{ summary: { discrepancies: number } }>(
      page,
      'GET',
      '/stock-reconciliation',
    )
    expect(recon.summary.discrepancies).toBe(0)

    // The screens show the same values.
    await page.goto(`/inventory/vehicles?q=${tag}`)
    const panel = page.getByRole('region', { name: 'Stock ageing' })
    await expect(panel).toContainText(`${String(summary.total)} vehicles as of`)
    await expect(panel).toContainText('the approved opening-stock date')
    const tiles = panel.getByRole('list', { name: 'Vehicles by ageing band' })
    for (const b of summary.bands)
      await expect(
        tiles.getByRole('button', { name: new RegExp(`${b.label}\\s*${String(b.count)}`) }),
      ).toBeVisible()
    await expect(tiles.getByRole('button', { name: /No reliable origin date\s*1/ })).toBeVisible()
    const rowsOnScreen = page
      .getByRole('row')
      .or(page.getByRole('listitem'))
      .filter({ visible: true })
    for (const u of listed.items) {
      const r = rowsOnScreen.filter({ hasText: u.unitNumber }).first()
      if (u.ageing.status === 'AGED') {
        await expect(r).toContainText(`${String(u.ageDays)} ${u.ageDays === 1 ? 'day' : 'days'}`)
        await expect(r).toContainText(u.ageing.bandLabel ?? '')
        await expect(r).toContainText(
          u.ageing.originSource === 'GRN' ? 'from goods receipt of' : 'from opening stock of',
        )
      } else {
        await expect(r).toContainText('No reliable origin date')
        await expect(r).toContainText('Opening-stock date not approved')
      }
    }
    await page.screenshot({
      path: info.outputPath(`e07-list-${info.project.name}.png`),
      fullPage: true,
    })
    // A band tile filters server-side; panel and list agree.
    const second = summary.bands.at(1)
    if (second) {
      await tiles.getByRole('button', { name: new RegExp(second.label) }).click()
      await expect(page).toHaveURL(new RegExp(`ageingBand=${second.key}`))
      await expect(panel).toContainText(
        `${String(second.count)} ${second.count === 1 ? 'vehicle' : 'vehicles'} as of`,
      )
    }
    await tiles.getByRole('button', { name: /No reliable origin date/ }).click()
    await expect(page).toHaveURL(/originStatus=MISSING/)
    await expect(panel).toContainText('1 vehicle as of')

    // Details: origin and source shown for each origin.
    await page.goto(`/inventory/vehicles/${byChassis.get(osChassis(0))?.id ?? ''}`)
    await expect(page.getByText(/0 days \(as of/)).toBeVisible()
    await expect(page.getByText(/^OSI-\d+ · line 3$/)).toBeVisible()
    const oldest = ages.at(-1) ?? 0
    await page.goto(`/inventory/vehicles/${byChassis.get(osChassis(oldest))?.id ?? ''}`)
    await expect(page.getByText(new RegExp(`${String(oldest)} days \\(as of`))).toBeVisible()
    await page.goto(`/inventory/vehicles/${grn.get(grnAges[1] ?? 0)?.unitId ?? ''}`)
    await expect(page.getByText(new RegExp(`${String(grnAges[1])} days \\(as of`))).toBeVisible()
    await expect(page.getByText(/^GRN-\d+/).first()).toBeVisible()
    await page.screenshot({
      path: info.outputPath(`e07-grn-detail-${info.project.name}.png`),
      fullPage: true,
    })
    await page.goto(`/inventory/vehicles/${na?.id ?? ''}`)
    await expect(page.getByText('Why no age')).toBeVisible()
    await expect(page.getByText(/opening-stock date has not been approved/i)).toBeVisible()

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(1)
    expect(problems).toEqual([])
  })

  test('the ageing panel: loading, empty filter and error states', async ({ page }, info) => {
    await signIn(page, '/', 'catalogue')
    // Loading: the summary is held back; the panel shows its loading state, then the result.
    let release: () => void = () => undefined
    const held = new Promise<void>((r) => {
      release = r
    })
    await page.route('**/api/v1/vehicle-units/ageing-summary**', async (route) => {
      await held
      await route.continue()
    })
    await page.goto('/inventory/vehicles?q=NO-SUCH-UNIT-E07')
    await expect(page.getByRole('status', { name: 'Loading stock ageing' })).toBeVisible()
    release()
    await expect(page.getByRole('region', { name: 'Stock ageing' })).toContainText(
      '0 vehicles as of',
    )
    await expect(page.getByText('No vehicles match these filters')).toBeVisible()
    await page.unroute('**/api/v1/vehicle-units/ageing-summary**')
    // Error: the summary fails; the list still works and a retry is offered.
    await page.route('**/api/v1/vehicle-units/ageing-summary**', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          error: { code: 'INTERNAL_ERROR', message: 'test failure', requestId: 'e2e' },
        }),
      }),
    )
    await page.goto('/inventory/vehicles?q=NO-SUCH-UNIT-E07')
    await expect(
      page.getByRole('alert').filter({ hasText: 'Stock ageing could not be loaded.' }),
    ).toBeVisible()
    await page.screenshot({
      path: info.outputPath(`e07-error-${info.project.name}.png`),
      fullPage: true,
    })
    await page.unroute('**/api/v1/vehicle-units/ageing-summary**')
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect(page.getByRole('region', { name: 'Stock ageing' })).toContainText(
      '0 vehicles as of',
    )
  })
})
