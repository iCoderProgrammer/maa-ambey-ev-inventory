# Development Setup

## Daily workflow

```bash
make db-up            # PostgreSQL in Docker (data persists in the postgres-data volume)
make db-migrate-up    # apply pending migrations (never automatic)
make db-seed          # idempotent reference data (initial brands)
make dev              # Go API + Vite UI together; Ctrl+C stops both
```

- UI: http://localhost:5173 — calls the API through the Vite proxy (`/api` → `API_PROXY_TARGET`).
  The browser never connects to PostgreSQL; the UI needs no database settings, only the API location
  (`ui/.env`: `API_PROXY_TARGET` for dev, `VITE_API_BASE_URL` for builds). If you change `APP_PORT`,
  set `API_PROXY_TARGET` to match.
- API: http://localhost:8080/api/v1/health
- Swagger UI: http://localhost:8080/swagger/index.html (also via http://localhost:5173/swagger/index.html)

Before pushing: `make ci` (needs the database running and migrated; see Checks and CI).

## Environment files

| File | Read by | Notes |
| --- | --- | --- |
| `.env` (from `.env.example`) | Makefile → Go API, `cmd/migrate`, Docker Compose | Never committed |
| `ui/.env` (from `ui/.env.example`) | Vite | Only `VITE_*` reaches the browser — never put secrets there |

The Makefile loads `.env` and exports it. If you run the binary directly, export it first:
`set -a; . ./.env; set +a; go run ./cmd/api`.

Ports already in use? Change `APP_PORT`, `POSTGRES_HOST_PORT` and the port inside `DATABASE_URL`
in `.env`, and `API_PROXY_TARGET` in `ui/.env` (and `CORS_ALLOWED_ORIGINS` if you changed the UI port).

Second checkout or worktree on the same machine? `docker-compose.yml` names the project
`maa-ambey-inventory`, so both copies would share one container and volume. Give the second copy its
own `COMPOSE_PROJECT_NAME=<unique-name>` in `.env` plus different ports.

### Secrets policy

- `.env`, `.env.*`, `ui/.env`, `ui/.env.*`, key/certificate files are git-ignored; only the two
  `*.env.example` files are committed and they hold placeholders (`change_me`) only.
- Every `VITE_*` value is compiled into public JavaScript. The UI needs only `VITE_API_BASE_URL`;
  never add a secret with a `VITE_` prefix. `API_PROXY_TARGET` has no prefix and stays in the dev server.
- The UI reads `import.meta.env` in one place, `ui/src/lib/config/env.ts`; ESLint rejects it elsewhere.
- The API never logs or echoes `DATABASE_URL` (config errors omit the value).

### Configuration per environment

Behaviour below is what the code enforces today (`internal/config`, `internal/server`).

| Setting | Local (`development`) | Staging (`staging`) | Production (`production`) |
| --- | --- | --- | --- |
| Source of values | `.env` copied from `.env.example` | Platform secret manager / env vars | Platform secret manager / env vars |
| Gin mode | debug | release | release |
| `DATABASE_URL` sslmode | `disable` OK (Compose DB) | `require` recommended | `disable` **rejected at startup** |
| `SWAGGER_ENABLED` default | `true` | `true` | `false` (opt in explicitly) |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` or empty with the Vite proxy | Real UI origin(s); `*` rejected | Real UI origin(s); `*` rejected |
| `TRUSTED_PROXIES` | empty | Load balancer IP/CIDR | Load balancer IP/CIDR |
| `LOG_LEVEL` | `debug` | `info` | `info` (or `warn`) |
| `VITE_API_BASE_URL` (build time) | `/api/v1` via Vite proxy | `/api/v1` behind same origin, or absolute API URL | Same as staging |
| Database | Docker Compose `postgres` | Managed PostgreSQL | Managed PostgreSQL with backups (H-06) |
| Migrations | `make db-migrate-up` by hand | Explicit release step | Explicit release step after verified backup |

The hosting provider, API host, database region and backup RPO/RTO are still open
(ARCHITECTURE_DECISIONS OQ-5), so no deployment manifests exist yet.

### Staging / production

- Set `APP_ENV=staging|production`. Outside `development` Gin runs in release mode. In production
  Swagger is off unless `SWAGGER_ENABLED=true`, and `DATABASE_URL` must not use `sslmode=disable`.
- Inject secrets from the deployment platform's secret manager, never from files in the repo.
- Set `CORS_ALLOWED_ORIGINS` to the real UI origin(s) and `TRUSTED_PROXIES` to the load balancer.
- Build the UI with `VITE_API_BASE_URL` pointing at the API (or serve both behind one origin and
  keep `/api/v1`).
- Run migrations as a separate, explicit release step after a verified backup.

## Database migrations

```bash
make db-migrate-create NAME=create_models   # new empty up/down pair
make db-migrate-up                          # apply all pending
make db-migrate-version                     # show current version / dirty flag
make db-migrate-down                        # roll back ONE migration
make db-migrate-down STEPS=2                # roll back two
make db-psql                                # inspect with psql
```

Policy (enforced in code, ADR-003):
- Files are `NNNNNN_snake_case.up.sql` + `.down.sql`, starting at `000001`, no gaps, one name per
  version. They are embedded into the binaries (`migrations/migrations.go`), so `go test ./migrations`
  and every build fail on a missing `down`, a gap or a bad name.
- Every `up` has a working `down`. `make test-integration` runs `up → down → up` (plus one-step
  down/up) in a throwaway database it creates and drops, never in your dev database.
- Never edit a migration that has run anywhere shared; add a new one.
- The API never migrates, resets or drops anything. If the schema is not exactly at the version the
  build expects (unmigrated, pending, newer, or dirty), the API logs a warning and
  `GET /api/v1/ready` answers 503 with `"migrations": "down"`; the UI header shows
  "Schema not ready". Run `make db-migrate-up`; readiness recovers without a restart.
- `down` and `force` with `APP_ENV=staging|production` are refused unless `--confirm` is given
  (`make db-migrate-down CONFIRM=1`), after a verified backup. There is no "drop everything" command.
- If a migration fails midway the version is marked dirty: fix the SQL, repair the DB manually,
  then `go run ./cmd/migrate force <last good version>`.

Bad configuration fails before anything runs, with the reason and never the password: missing
`DATABASE_URL`, non-postgres scheme, no host, no database name, `sslmode=disable` in production,
unreachable server ("is `make db-up` running?") or wrong credentials.

## Seeds

- `make db-seed` runs every embedded `seeds/*.sql` in name order inside one transaction (`cmd/seed`).
  It refuses to run until the schema is current, and an empty seed set is an error.
- Every seed file **must be idempotent** (`INSERT ... ON CONFLICT DO NOTHING`), so re-running is
  always safe. `make test-integration` checks the real seed files by running them three times.
- Seed only client-confirmed reference data. Today that is the three brand identities. Catalogue,
  prices, suppliers and stock come from verified sources via C-05 / G-06 / G-07, never from seeds
  with invented values.

## Users and sign-in

There is no built-in admin account. Create the first user from the command line (needs the
database migrated):

```bash
make user ARGS="create --username asha.verma --name 'Asha Verma'"   # prompts for the password twice
make user ARGS="list"
make user ARGS="disable --username asha.verma"          # also ends all their sessions
make user ARGS="enable --username asha.verma"
make user ARGS="set-password --username asha.verma"     # also ends all their sessions
make user ARGS="revoke-sessions --username asha.verma"
```

- Passwords: 12–128 characters, not the username. Typed at a hidden prompt; when stdin is not a
  terminal the first stdin line is used (scripts). Never pass a password as a flag.
- Then sign in at http://localhost:5173/login. Every other page needs a session; the API answers
  401 for any `/api/v1` route except health, readiness, login and session.
- Local development uses `SESSION_COOKIE_SECURE=false` (plain HTTP). Behind HTTPS leave it `true`.
- Use made-up names for local test accounts, never real staff passwords.

## Tests

| Command | What runs |
| --- | --- |
| `make test-backend` | Go unit tests; DB integration tests are skipped (visible with `go test -v`) |
| `make test-integration` | Go tests incl. PostgreSQL integration (`TEST_DATABASE_URL`, defaults to `DATABASE_URL`). Writes run inside rolled-back transactions. Requires `db-up` + `db-migrate-up`. Exits 1 if the URL is empty and sets `REQUIRE_INTEGRATION_TESTS=1`, so a test that cannot reach its DB config fails instead of skipping. |
| `make test-frontend` | Vitest + Testing Library (jsdom); a run with no test files fails |

New DB integration tests must get their connection through the `testConfig` helper pattern
(skip normally, `t.Fatal` when `REQUIRE_INTEGRATION_TESTS=1`).

## Roles, permissions and locations

Nobody has any permission until the owner approves the permission matrix (RB-5). Grants, role
assignments and location scope are data, changed only with the audited `cmd/access` tool:

```bash
make access ARGS="roles"                     # roles, grants and matrix status
make access ARGS="permissions"               # permission catalogue
make access ARGS="assign --username asha.verma --role viewer"
make access ARGS="grant --role viewer --permission access.roles.view"            # PROPOSED
make access ARGS="grant --role owner --permission reports.export --approved-by 'Name' --approval-ref 'Signed matrix 2026-10-20'"  # APPROVED
make access ARGS="location-create --code SR1 --name 'Showroom name'"
make access ARGS="scope-add --username asha.verma --location SR1"
make access ARGS="show --username asha.verma"
```

- Record an **APPROVED** grant only with the owner's real sign-off. To try features locally before
  that, record **PROPOSED** grants and set `RBAC_ALLOW_PROPOSED_GRANTS=true` in `.env` (`APP_ENV=development` only — test, staging and production refuse to start with it;
  the UI then shows a "Development mode" notice). Restart the API after changing it.
- Role and grant changes apply to signed-in users on their next request.

## End-to-end browser tests (Playwright)

`ui/e2e/*.e2e.ts` drive the real stack in headless Google Chrome (installed Chrome, no browser
download), on a desktop and a phone-sized viewport. They do not start servers or create users:

```bash
make db-up && make db-migrate-up && make db-seed && make dev        # or any running stack
make user ARGS="create --username e2e.active --name 'E2E Active'"
make user ARGS="create --username e2e.disabled --name 'E2E Disabled'"
make user ARGS="disable --username e2e.disabled"
# optional, for the roles-page test: a user holding access.roles.view (needs RBAC_ALLOW_PROPOSED_GRANTS=true)
make user ARGS="create --username e2e.roles --name 'E2E Roles'"
make access ARGS="assign --username e2e.roles --role viewer"
make access ARGS="grant --role viewer --permission access.roles.view"
# optional, for the attachment tests (B-09): an uploader+viewer and a second viewer (same flag)
make user ARGS="create --username e2e.attach --name 'E2E Attach'"
make user ARGS="create --username e2e.attachviewer --name 'E2E Attach Viewer'"
make access ARGS="assign --username e2e.attach --role inventory_manager"
make access ARGS="assign --username e2e.attachviewer --role sales_executive"
make access ARGS="grant --role inventory_manager --permission attachments.upload"
make access ARGS="grant --role inventory_manager --permission attachments.view"
make access ARGS="grant --role sales_executive --permission attachments.view"
# optional, for the catalogue API tests (C-02): every catalogue key, and view only (same flag)
make user ARGS="create --username e2e.catalogue --name 'E2E Catalogue'"
make user ARGS="create --username e2e.catviewer --name 'E2E Catalogue Viewer'"
make access ARGS="assign --username e2e.catalogue --role owner"
make access ARGS="assign --username e2e.catviewer --role accountant"
for p in catalogue.view catalogue.manage catalogue.verify catalogue.activate catalogue.archive \
         catalogue.brand.authorise catalogue.brand.activate; do
  make access ARGS="grant --role owner --permission $p"; done
make access ARGS="grant --role accountant --permission catalogue.view"
# optional, for the price tests (C-04): the catalogue user drafts, a different user approves
for p in catalogue.price.view catalogue.price.manage catalogue.cost_price.view catalogue.cost_price.edit; do
  make access ARGS="grant --role owner --permission $p"; done
make user ARGS="create --username e2e.priceapprover --name 'E2E Price Approver'"
make access ARGS="assign --username e2e.priceapprover --role sales_executive"
for p in catalogue.view catalogue.price.view catalogue.price.approve; do
  make access ARGS="grant --role sales_executive --permission $p"; done
# optional, for the supplier tests (D-01)
for p in suppliers.view suppliers.manage suppliers.verify suppliers.archive attachments.upload attachments.view; do
  make access ARGS="grant --role owner --permission $p"; done
make access ARGS="grant --role accountant --permission suppliers.view"
# optional, for the purchase order tests (D-02)
for p in purchase_orders.view purchase_orders.manage purchase_orders.approve purchase_orders.cancel; do
  make access ARGS="grant --role owner --permission $p"; done
make access ARGS="grant --role accountant --permission purchase_orders.view"
for p in purchase_orders.view purchase_orders.approve; do
  make access ARGS="grant --role sales_executive --permission $p"; done
# optional, for the goods receipt tests (D-03)
for p in goods_receipts.view goods_receipts.manage; do
  make access ARGS="grant --role owner --permission $p"; done
make access ARGS="grant --role accountant --permission goods_receipts.view"
for p in goods_receipts.view goods_receipts.manage goods_receipts.over_receipt; do
  make access ARGS="grant --role sales_executive --permission $p"; done
# optional, for the spare parts and accessories tests (E-03)
for p in stock_items.view stock_items.manage stock_items.archive; do
  make access ARGS="grant --role owner --permission $p"; done
make access ARGS="grant --role accountant --permission stock_items.view"
cd ui && E2E_BASE_URL=http://localhost:5173 \
  E2E_USERNAME=e2e.active E2E_PASSWORD=... \
  E2E_DISABLED_USERNAME=e2e.disabled E2E_DISABLED_PASSWORD=... \
  E2E_ROLES_USERNAME=e2e.roles E2E_ROLES_PASSWORD=... \
  E2E_ATTACH_USERNAME=e2e.attach E2E_ATTACH_PASSWORD=... \
  E2E_ATTACH_VIEWER_USERNAME=e2e.attachviewer E2E_ATTACH_VIEWER_PASSWORD=... \
  E2E_CATALOGUE_USERNAME=e2e.catalogue E2E_CATALOGUE_PASSWORD=... \
  E2E_CATALOGUE_VIEWER_USERNAME=e2e.catviewer E2E_CATALOGUE_VIEWER_PASSWORD=... \
  E2E_PRICE_APPROVER_USERNAME=e2e.priceapprover E2E_PRICE_APPROVER_PASSWORD=... npm run test:e2e
```

- Use a non-production database and throwaway accounts; never put the passwords in files in the repo.
- The suite makes failed sign-ins on purpose (including one per viewport for the disabled account),
  and the login throttle is in memory: restart the API before re-running within 15 minutes, and
  start it with a higher `LOGIN_MAX_FAILURES_PER_IP` (e.g. 1000) since every request comes from one IP.
- The catalogue API test (C-02) sends dozens of requests in a few seconds from one IP: start the API with
  a higher `RATE_LIMIT_BURST` (e.g. `RATE_LIMIT_RPS=100 RATE_LIMIT_BURST=200`) or it can get `429 RATE_LIMITED`.
  It creates placeholder brands/models: throwaway database only. `e2e/catalogue-ui.e2e.ts` (C-03) drives the
  catalogue screens with the same two accounts (plus `e2e.active` for the no-permission case) on desktop and mobile;
  `e2e/prices.e2e.ts` (C-04) also needs `E2E_PRICE_APPROVER_*`; `e2e/isolation.e2e.ts` (C-06) uses `E2E_CATALOGUE_*`.
  `e2e/suppliers.e2e.ts` (D-01) uses `E2E_CATALOGUE_*` with the supplier grants above (throwaway database only).
  `e2e/purchase-orders.e2e.ts` (D-02) uses `E2E_CATALOGUE_*` and `E2E_PRICE_APPROVER_*` with the purchase order
  grants above. Its approval test also needs an eligible fixture — an `ACTIVE`/`AUTHORISED` brand with an active model
  and variant, a verified supplier with a verified current link to it, and a cost price list with an approved `COST`
  price — inserted directly into the throwaway database (brand activation cannot pass through the API yet) and named
  in `E2E_PO_SUPPLIER`, `E2E_PO_BRAND`, `E2E_PO_COST_LIST`; without them that test is skipped.
  `e2e/goods-receipts.e2e.ts` (D-03) uses the same fixture (it creates, submits and approves its own purchase order
  through the API) with `E2E_CATALOGUE_*` (receives, without over-receipt), `E2E_PRICE_APPROVER_*` (authorises
  over-receipt) and `E2E_CATALOGUE_VIEWER_*` (read-only) and the goods receipt grants above. Set `E2E_EVIDENCE_DIR`
  to save desktop/mobile screenshots.
  `e2e/goods-receipt-posting.e2e.ts` (D-07) uses the same fixture with `E2E_CATALOGUE_*` (the D-02/D-03 grants plus
  `goods_receipts.post` and `vehicle_units.view`, and one location in scope) and `E2E_PRICE_APPROVER_*` (approves the
  PO; has `goods_receipts.view/manage` but not `goods_receipts.post`). Throwaway database only.
  `e2e/vehicles.e2e.ts` (D-08) uses the same fixture: `E2E_CATALOGUE_*` (the D-07 grants plus
  `vehicle_units.cost.view`, `vehicle_units.pdi.record`, `vehicle_units.pdi.checklist.manage`, `attachments.*`, one
  location) creates 30 units per run through posting and records one PDI pass (it adds a placeholder checklist item
  for the fixture brand if none applies); `E2E_PRICE_APPROVER_*` approves the PO; `E2E_CATALOGUE_VIEWER_*` needs
  `vehicle_units.view` in the same location but no cost or attachment permission; `E2E_USERNAME` needs nothing.
  `e2e/stock-movements.e2e.ts` (E-02) uses the same fixture: `E2E_CATALOGUE_*` (the D-08 grants plus
  `goods_receipts.view`) creates 3 units per run through posting and one PDI pass, then checks the timeline against
  the ledger; `E2E_PRICE_APPROVER_*` (receipt/count view permissions but neither `vehicle_units.view` nor
  `stock.parts.view`) and `E2E_USERNAME` must be denied; optional `E2E_ROLES_*` with `vehicle_units.view` but **not**
  `goods_receipts.view`, in the same location (e.g. `make access ARGS="grant --role viewer --permission
  vehicle_units.view"` and `scope-add`), checks hidden sources. Throwaway database only.
  `e2e/parts-stock.e2e.ts` (E-04) uses `E2E_CATALOGUE_*` with `stock.parts.view/receive/issue`,
  `stock_items.view/manage` and `suppliers.view/manage`, and `E2E_CATALOGUE_VIEWER_*` with `stock_items.view` and
  `stock.parts.view`; both need a location in their scope (`cmd/access scope-add`). Throwaway database only.
  `e2e/reconciliation.e2e.ts` (E-06) uses `E2E_CATALOGUE_*` with `stock.reconciliation.view`, `vehicle_units.view`,
  `stock.parts.view/receive`, `stock_items.view/manage` and `suppliers.view/manage` and a location in scope, and
  `E2E_CATALOGUE_VIEWER_*` **without** `stock.reconciliation.view` (must be refused). It injects a parts-balance drift
  with psql inside the database container (`E2E_RECON_DB_CONTAINER`, `E2E_RECON_DB_USER`, `E2E_RECON_DB_NAME`) by
  switching the balance table's user triggers off for one statement, and restores it; without those variables the
  drift test is skipped. **Throwaway database only — never point it at a shared or production database.**
  `e2e/ageing.e2e.ts` (E-07) uses `E2E_CATALOGUE_*` with `goods_receipts.view/manage/post` and `vehicle_units.view`
  and a location in scope, `E2E_AGEING_PO` (an `APPROVED` purchase order with one line of quantity ≥ 7, inserted as a
  throwaway fixture — brand activation is not possible through the product, audit H-1) and the `E2E_RECON_DB_*`
  variables (psql drift of one unit's received date, restored at the end). It creates and posts seven receipts per
  run through the API with received dates 0/30/31/60/61/90/91 days before the business date. Throwaway database only.
  The API reads `BUSINESS_TIME_ZONE` (default `Asia/Kolkata`) for stock ages. Seven receipts per project need an
  `E2E_AGEING_PO` with enough open quantity: use a separate PO per project (desktop, mobile).
  `e2e/ageing-opening-stock.e2e.ts` (E-07 × G-07) needs no PO fixture: it reads the bands from
  `GET /stock-ageing/configuration`, uploads opening stock through the G-06 screen (one unit per band edge plus one
  held since 2000-01-01, and a second batch with dates NOT approved), has `E2E_H08_APPROVER_*` approve it, commits it,
  and posts two goods receipts on the first band edge from fresh POs (`E2E_PO_*`, approved by the same approver). It
  uses the setup script's grants plus a PROPOSED `stock.import.commit` on `inventory_manager`, an API with
  `OPENING_STOCK_APPROVED_STATUSES` containing `AVAILABLE` (test setting, not OQ-47) and `RATE_LIMIT_RPS=100
  RATE_LIMIT_BURST=200` (all requests come from one IP). It CREATES opening-stock and posted units: throwaway
  database only, never one shared with the H-08 spec.
  `e2e/opening-stock.e2e.ts` (G-06) uses `E2E_CATALOGUE_*` with `stock.import.preview` and `vehicle_units.view` and a
  location in scope, `E2E_CATALOGUE_VIEWER_*` **without** `stock.import.preview`, `E2E_OS_BRAND`/`E2E_OS_MODEL`/
  `E2E_OS_VARIANT` naming an ACTIVE catalogue entry (throwaway fixture) and the `E2E_RECON_DB_*` variables (row counts
  only — it writes nothing with psql). Its "already registered" chassis is a unit the test registers itself through
  a goods receipt posting (`e2e/receivedUnit.ts`), so it also needs `E2E_PRICE_APPROVER_*` (approves the PO), the
  `E2E_PO_*` eligible fixture and, on `E2E_CATALOGUE_*`, `catalogue.view`, `purchase_orders.view/manage` and
  `goods_receipts.view/manage/post` (PROPOSED grants); it is skipped without them. This creates one posted receipt
  and one vehicle unit per run (append-only, never deleted). Missing prerequisites skip the test locally (reported
  as skipped, with the missing variable names); set `REQUIRE_E2E_FIXTURES=1` (the E2E counterpart of
  `REQUIRE_INTEGRATION_TESTS=1`) to fail instead — use it for any mandatory run. A named fixture that is not in the
  database always fails with a pointer to `docs/evidence/BROWSER-TEST-2026-11-11/po-fixture.sql`. Test data
  lifecycle: never delete posted receipts, units, movements or audit rows to clean up; use a disposable database per
  E2E session (create, migrate, seed, apply the fixture, run, then drop the whole database) — runs on one database
  stay correct because every chassis and reference carries a per-run tag. It uploads a controlled CSV and checks that no stock table changed. The API reads
  `IMPORT_MAX_BYTES`, `IMPORT_MAX_ROWS` and `IMPORT_PREVIEW_TTL`. Throwaway database only.
  `e2e/opening-stock-commit.e2e.ts` (G-07) uses the same variables plus `E2E_H08_APPROVER_*` (a SECOND user who
  approves; the importer commits) and `E2E_CATALOGUE_VIEWER_*` (refused). Importer: `stock.import.preview`,
  `stock.import.commit`, `vehicle_units.view`, `stock.reconciliation.view`; approver: `stock.import.approve`,
  `locations.all`. API: `OPENING_STOCK_APPROVED_STATUSES=AVAILABLE,RECEIVED_PENDING_PDI` (a test setting, never an
  owner decision; `QUALITY_HOLD` must stay out). It approves and commits controlled files — this CREATES vehicle
  units: throwaway database only, never one shared with the H-08 spec.
  **Strict mode (as run for the G-07 close-out):** after the setup script run
  `DATABASE_URL=…/e2e_<name> E2E_BIN_DIR=bin scripts/e2e/strict-test-grants.sh` (refuses any database not named
  `e2e_*`; records the grants above as APPROVED with approver "E2E TEST FIXTURE - not an owner sign-off" — not an
  owner decision, RB-5 unchanged), start the API with `RBAC_ALLOW_PROPOSED_GRANTS=false`, and run the spec with
  `E2E_STRICT_RBAC=1`: it then also checks that a PROPOSED grant (`stock_items.view`) does not count. Those minimal
  grants do not cover the G-06 spec (`opening-stock.e2e.ts` needs supplier/PO/GRN permissions for its fixture unit);
  run the other specs in their own documented configuration.
  `e2e/duplicate-identifier-posting.e2e.ts` (D-05 close-out) uses the G-07 setup above plus `E2E_PRICE_APPROVER_*`,
  `E2E_PO_*` and `E2E_RECON_DB_*`: it commits one opening-stock vehicle, then a goods receipt carrying the same chassis
  is refused at posting (409 `DUPLICATE_IDENTIFIER`, nothing written), corrected and posted; a chassis from a posted
  receipt is refused at draft save. It CREATES opening-stock and posted units: run it after the H-08 spec, or on its
  own database (the H-08 spec expects no opening-stock unit in the database).
  `e2e/opening-stock-preflight.e2e.ts` (H-08) uses `E2E_CATALOGUE_*` (`stock.import.preview` with **two** locations in
  scope), `E2E_CATALOGUE_VIEWER_*` without import permissions, `E2E_OS_*`, optionally `E2E_OS_PENDING_BRAND`/
  `_MODEL`/`_VARIANT` (a catalogue entry pending verification) and `E2E_H08_APPROVER_*` (`stock.import.approve` +
  `locations.all`, PROPOSED grants), and `E2E_RECON_DB_*`. It briefly deactivates the second location with psql
  (restored at the end) and records one G-07 approval; it never commits. Run with `OPENING_STOCK_APPROVED_STATUSES`
  empty. Throwaway database only.
  Run each stack on its own host name or one at a time: the session cookie is per host, not per port, so two
  stacks on `localhost` in one browser sign each other out.
  `e2e/stock-counts.e2e.ts` (E-05) uses `E2E_CATALOGUE_*` (the E-04 grants plus `stock.adjustment.view/create`),
  `E2E_PRICE_APPROVER_*` (`stock.adjustment.view/approve`), `E2E_CATALOGUE_VIEWER_*` (`stock.adjustment.view`) and
  `E2E_*` (no grants, denied); all three granted users need the same location in scope. Throwaway database only.
  `e2e/pdi.e2e.ts` (D-06) uses `E2E_CATALOGUE_*` with `vehicle_units.view`, `vehicle_units.pdi.record`,
  `vehicle_units.pdi.checklist.manage`, `attachments.upload`, `attachments.view`, `E2E_CATALOGUE_VIEWER_*` with
  `vehicle_units.view` (both scoped to the units' location) and `E2E_*` (denied). It needs at least two vehicle units
  awaiting PDI with chassis numbers; until receipt posting exists (D-07) insert them into the throwaway database with
  `docs/evidence/D-06/browser-fixture.sql` (placeholder data; location `E06`, users `e2e.catalogue`/`e2e.catviewer`).
  Each run passes one unit and holds then rejects another, creates a checklist item and retires it at the end.
- The expired-link test waits for the link to expire: start the API with `ATTACHMENT_LINK_TTL=30s`.
  Only do the attachment grants on a throwaway database: they are PROPOSED and count only with
  `RBAC_ALLOW_PROPOSED_GRANTS=true` in development.
- Failure screenshots and traces go to `ui/test-results/` (git-ignored).
- Not part of `make ci` yet: CI has no running UI/API stack.

### Browser tests in CI (CI-01)

The `e2e` job in `.github/workflows/ci.yml` runs the mandatory browser regression on every push to `main` and
every pull request: `e2e/opening-stock.e2e.ts` (G-06), `e2e/opening-stock-preflight.e2e.ts` (H-08) and
`e2e/reconciliation.e2e.ts` (E-06), desktop + Pixel 7.

- **Database:** a `postgres:18-alpine` service container created for the job (database `e2e_ci`) and removed with
  it — every run, including concurrent runs, has its own. Nothing is deleted row by row.
- **Setup:** `scripts/e2e/setup-ci-database.sh` (refuses any database not named `e2e_*`) applies migrations and
  seeds, creates the throwaway users `e2e.catalogue`, `e2e.catviewer`, `e2e.approver` with a password generated
  for the run (masked in logs), PROPOSED test grants (honoured only with `APP_ENV=development`; no owner approval is
  recorded), locations `E2EA`/`E2EB`, and the placeholder fixtures `docs/evidence/BROWSER-TEST-2026-11-11/po-fixture.sql`
  and `scripts/e2e/opening-stock-fixture.sql`. It writes the `E2E_*` variables to `$E2E_ENV_FILE` (`KEY=value`
  lines; values may contain spaces, so load them with `while IFS='=' read -r k v; do export "$k=$v"; done`).
- **Build once:** `make build-backend` runs first; the setup script then uses `bin/migrate`, `bin/seed`, `bin/user`
  and `bin/access` (`E2E_BIN_DIR=bin`; without it the script falls back to `go run`). It also checks that `psql`
  and `openssl` exist before touching the database.
- **Test grants vs production authorization:** the job's grants are PROPOSED rows written to its own disposable
  database. The API counts PROPOSED grants only when `APP_ENV=development` and `RBAC_ALLOW_PROPOSED_GRANTS=true`;
  any other `APP_ENV` refuses to start with that flag, and in staging/production only owner-APPROVED grants count
  (none exist for these permissions; RB-5). Nothing in the job can reach a real database or record an approval.
- **Workflow permissions:** `contents: read` only (workflow level); the job uses no repository secrets.
- **Services:** `bin/api` (`APP_ENV=development`, `OPENING_STOCK_APPROVED_STATUSES` empty — commits stay refused)
  and Vite on `localhost:5173`; readiness by bounded `curl --retry` on `/api/v1/ready`, no fixed sleeps.
- **Strict mode:** `REQUIRE_E2E_FIXTURES=1`; then `scripts/e2e/check-playwright-results.mjs` fails the job unless
  every test passed and none failed, was flaky or was skipped, and writes the table to the job summary.
- **On failure:** artifact `playwright-<run>-<attempt>` (HTML report, traces, screenshots, JSON results, API and
  Vite logs), kept 7 days.
- **Same flow locally:** create an empty `e2e_<name>` database, run the setup script against it, start the API and
  Vite with the job's variables, run the job's `npx playwright test …` command, then drop the database.
- **Not in CI yet:** `e2e/duplicate-identifier-posting.e2e.ts` (D-05) needs the same G-07 grants and statuses
  below (it registers its "existing" vehicle through an opening-stock commit) and its own database or ordering after
  the H-08 spec. `e2e/opening-stock-commit.e2e.ts` (G-07; verified locally in strict mode 2026-12-10) needs the
  owner's approved opening statuses (OQ-47/OQ-49c), the warning policy (OQ-49a) and approve/commit grants (RB-5)
  before CI may run it with a non-empty status list; `e2e/ageing.e2e.ts` (E-07) needs
  a documented, approved receipt-ready purchase-order fixture (`E2E_AGEING_PO`); `e2e/ageing-opening-stock.e2e.ts`
  (E-07 × G-07) needs the same approved opening statuses and commit grant as the G-07 spec. Once those exist: add their
  variables to the setup script, the spec files to the job's test command, and (G-07) the approved status list to
  the API step.

## Checks and CI

| Target | Commands | Fails when |
| --- | --- | --- |
| `make lint-backend` | `make swagger-check` (regenerate to a temp dir and diff), `gofmt -l cmd internal`, `go vet ./...`, `go mod tidy -diff`, `golangci-lint run` (only if installed) | stale `docs/openapi`, unformatted Go, vet finding, untidy `go.mod`/`go.sum`, lint finding |
| `make lint-frontend` | `eslint . --max-warnings=0`, `prettier --check .` | any ESLint error **or warning**, unformatted file |
| `make typecheck-frontend` (`make typecheck`) | `tsc -b --noEmit` | type error |
| `make test-integration` | `go test -count=1 ./...` with DB | failing test, empty DB URL |
| `make test-frontend` | `vitest run` | failing test |
| `make build-backend` / `make build-frontend` | `go build` ×3 / `tsc -b && vite build` | compile/bundle error |
| `make ci` | all of the above (`lint typecheck test-integration test-frontend build`) | any step fails (stops at the first failure) |

GitHub Actions (`.github/workflows/ci.yml`, on push to `main` and every pull request):

- **backend:** Go from `go.mod`; PostgreSQL 18 service with throwaway CI-only credentials;
  `make lint-backend` → `make db-migrate-up` → `make db-seed` → `make test-integration` → `make build-backend`.
- **frontend:** Node 24, `npm ci`; `make lint-frontend` → `make typecheck-frontend` → `make test-frontend` → `make build-frontend`.

Not in CI yet: `golangci-lint` (optional locally, no pinned config),
browser/E2E tests (Playwright, added with the first UI task that needs them).

## Adding a backend module

1. Create `internal/modules/<name>/` with `handler.go`, `service.go`, `repository.go` and tests.
2. Use pgx with parameterised SQL; wrap multi-row stock changes in one transaction.
3. Register routes in `internal/server/server.go` on the `/api/v1` group.
4. Add swag annotations; run `make swagger` and commit `docs/openapi/*`.
5. Add any schema via `make db-migrate-create`.
6. Brand-aware queries must filter by the caller's permitted brands (server-side), never only by a
   client-supplied `brandId`.
- Sensitive create/update/approve/cancel/export actions record an audit event with `audit.Record` in the
  same transaction (see API_CONVENTIONS "Audit events").

## Adding a frontend feature

1. Create `ui/src/features/<name>/` with `api/` (functions using `apiRequest` + Zod schemas),
   `hooks/` (TanStack Query hooks and query keys), `components/` and the page component.
2. Never call `fetch` directly — ESLint blocks it outside `src/lib/api/client.ts`.
3. Reuse `src/components/ui` (Button, Field, Input, Select, Table, Badge, Dialog, Card, state views).
4. Replace the route's `PlannedModulePage` in `src/app/routes.tsx` and clear `backlog` for the item
   in `src/app/navigation.ts`.
5. Handle loading, empty, error (with request ID), 401/403, 409 conflict and offline states.
6. Keep brands, statuses and permissions API-driven; do not hardcode them.

## Toolchain notes

- Go 1.26+ (`go.mod`). `go.mod` has `ignore ./ui`, so `./...` never includes the UI or `node_modules`.
- `swag` is pinned as a Go tool (`go tool swag`), no global install needed.
- Node 22.22+ (React Router 8 requirement).
- `golangci-lint` is optional; `make lint` uses it when installed, otherwise `gofmt` + `go vet`.
- Snap-installed Go inside restricted shells: if `go version` prints nothing, run
  `make GO=/snap/go/current/bin/go <target>`.
