# Project Audit Report — Maa Ambey Enterprises EV Inventory Management System

- **Audit date:** 2026-12-10
- **Commit audited:** `dev` at `297a16f` (in sync with `origin/dev`; only `docs/reports/` untracked)
- **Supersedes:** `PROJECT_AUDIT_REPORT_2026-11-16.md` (audited `b122188`; since then E-06, E-07, G-06, G-07,
  H-08 preflight and CI-01 were committed)
- **Type:** read-only, evidence-based. No code, migration, registry, approved document or log was changed.

---

## 1. Verification actually run for this audit

| Check | Command | Result |
| --- | --- | --- |
| Go lint/vet/fmt, ESLint (0 warnings), Prettier, tsc | `make ci` (lint + typecheck stages) | PASS |
| Go unit + PostgreSQL integration, 24 packages | `REQUIRE_INTEGRATION_TESTS=1 go test -count=1 ./...` against local DB | PASS (24/24 `ok`) |
| Vitest | `make ci` (test-frontend) | PASS — 39 files, 438/438 tests |
| Production build (Go + Vite) | `make ci` (build) | PASS |
| Remote GitHub Actions CI incl. new `e2e` job (CI-01) | `gh run list --branch dev` | PASS — run on `297a16f`, 2026-12-09 |
| Production dependency audit | `npm audit --omit=dev` | **1 high** — `react-router@8.4.0` (see BUG-03) |
| Playwright browser tests | not re-run locally in this audit (covered by the remote CI `e2e` job for G-06/H-08/E-06 only) | see §6 |

---

## 2. Overall project health

| Area | Assessment |
| --- | --- |
| Architecture | Good. Go/Gin modular monolith (`internal/modules/*`, 15 modules, 148 routes), pgx parameterised SQL (no `Sprintf` SQL found), 24 reversible migrations, swaggo OpenAPI with drift check; React/Vite feature folders, TanStack Query, Zod-validated API clients. 32 ADRs recorded. |
| Frontend | Inventory, procurement, catalogue, access, documents and opening-stock screens implemented on real APIs. Sales, Reports, Store Settings, Audit Log are `PlannedModulePage` placeholders. Dashboard renders static navigation tiles only (no data queries). |
| Backend | Complete for epics B, C (except C-05), D (except D-09), E, G-06/G-07. No sales, customer, payment, invoice, report or export module exists. |
| Database | Append-only ledgers with triggers (audit, stock movements, unit events), normalised unique chassis/frame, composite brand FKs, non-negative parts balance CHECK. No sales/payment tables. |
| Integration | All built screens use typed clients + TanStack Query; no mock adapters found in production paths. |
| Auth & security | Strong baseline: hashed passwords, sign-in throttling (429 + Retry-After), server sessions in HttpOnly SameSite=Strict cookie (`__Host-` over HTTPS), CSRF header on mutations, deny-by-default RBAC + location scope, CORS allow-list, no tokens in web storage (only theme in `localStorage`). |
| Testing | Good per-task depth (Go integration incl. race/concurrency tests, 438 Vitest, 25 Playwright specs). Consolidated H-01…H-05 suites not started. |
| Production readiness | **Not ready.** No sales flow; every RBAC grant is `PROPOSED` (production default denies everything); no brand can be activated (BUG-01); hosting, storage provider, backup drill, least-privilege DB role undecided. |

---

## 3. Scope mapping of the requested checklist

The approved scope is the 65 items of `prompt-pack/TASK_REGISTRY.csv` (B–H) plus discovery A-01…A-06. PRD §4
"Out of scope for MVP": native apps, full accounting/ERP, payroll, financing, RTO/insurer filing, payment-gateway
settlement automation, manufacturer API integrations.

| Checklist module | Maps to | Status |
| --- | --- | --- |
| Dashboard | G-01 | PLANNED (static tiles only) |
| Product management / Categories / Brands & Models / Variants | C-01…C-04, C-06; parts categories in E-03 | COMPLETED (C-06 IN PROGRESS) |
| SKU & barcode | E-03 (SKU) COMPLETED; D-09 (QR/barcode) PENDING |
| Inventory / stock, inward, outward, adjustment | D-07, E-01, E-02, E-04, E-05, E-06 | COMPLETED |
| Stock transfer (between locations) | No registry task; PRD mentions locations only for scope | NOT REQUIRED (not in registry) — raise with owner if needed |
| Purchase management / POs / Suppliers | D-01, D-02, D-03 | COMPLETED |
| Sales orders / Customers / Invoice & billing | F-01, F-06, F-07, F-10 | PENDING / PLANNED |
| Returns & refunds | F-11 | PLANNED |
| Warranty management | Warranty *terms* gate in C-02 (pending, no owning task); claims out of registry | BLOCKED (terms) / NOT REQUIRED (claims) |
| Battery management | Battery serial captured on units; uniqueness policy OQ-4 | Part of D-04/D-05; policy BLOCKED |
| Spare parts | E-03, E-04 | COMPLETED |
| Payment management | F-08 | PLANNED |
| Expenses | Not in any spec | NOT REQUIRED |
| Reports & analytics | G-02, G-03, G-04, G-05 | PENDING / PLANNED |
| User management / Roles & permissions | B-06, B-07 (grants pending A-05) | COMPLETED (mechanism) |
| Notifications | Design spec mentions UI toasts only; no registry task | NOT REQUIRED |
| Settings | Nav placeholder `/admin/settings`; no registry task | NOT REQUIRED (raise with owner) |
| Audit logs | B-08 write side COMPLETED; viewer has no owning task (`/admin/audit` placeholder) | Viewer NOT REQUIRED until owner assigns a task |

---

## 4. Feature status dashboard (registry items)

Legend: ✅ done & verified · ◐ partial · ✗ not started · — not applicable.

| Module | ID | Feature | FE | BE | DB | Test | Overall |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Discovery | A-01 | Launch brand roster & evidence | — | — | ✅ seeded | — | BLOCKED (client evidence) |
| Discovery | A-02 | Legal & billing data | — | — | — | — | BLOCKED (client/accountant) |
| Discovery | A-03 | Brand model catalogues | — | — | — | — | BLOCKED (client/supplier) |
| Discovery | A-04 | Opening-stock template | — | — | — | — | PENDING (template can be produced now) |
| Discovery | A-05 | Role permission matrix | — | — | ◐ all PROPOSED | — | BLOCKED (owner sign-off) |
| Discovery | A-06 | Delivery checklist rules | — | — | — | — | BLOCKED (owner decision) |
| Foundation | B-01…B-09 | Repo/CI, shell, API, DB, auth, RBAC, audit, attachments | ✅ | ✅ | ✅ | ✅ | COMPLETED (9) |
| Catalogue | C-01…C-04 | Schema, API, UI, price history | ✅ | ✅ | ✅ | ✅ | COMPLETED (4) |
| Catalogue | C-05 | Seed verified catalogue | ✗ | ✗ | ✗ | ✗ | BLOCKED (A-01, A-03, BUG-01) |
| Catalogue | C-06 | Brand rules & isolation | ✅ | ◐ | — | ✅ | IN PROGRESS (warranty/identifier rules, exports, per-user scope) |
| Procurement | D-01…D-04 | Suppliers, POs, GRN draft, unit registry | ✅ | ✅ | ✅ | ✅ | COMPLETED (4) |
| Procurement | D-05 | Duplicate identifier controls | ✅ | ✅ | ✅ | ◐ | IN PROGRESS (live `DUPLICATE_IDENTIFIER` browser check never run) |
| Procurement | D-06…D-08 | PDI, atomic posting, vehicle list/detail | ✅ | ✅ | ✅ | ✅ | COMPLETED (3) |
| Procurement | D-09 | QR/barcode lookup & print | ✗ | ✗ | ✗ | ✗ | PENDING (deps met; priority unconfirmed) |
| Stock | E-01…E-06 | Ledger, timeline, SKUs, parts, counts, reconciliation | ✅ | ✅ | ✅ | ✅ | COMPLETED (6) |
| Stock | E-07 | Stock ageing | ✅ | ✅ | ✅ | ◐ | IN PROGRESS (opening-stock origin path not exercised E2E; now possible via G-07) |
| Sales | F-01 | Customer master | ✗ placeholder | ✗ | ✗ | ✗ | PENDING (deps met) |
| Sales | F-02…F-11 | Quotation, discount, reservation, expiry, order, finalisation, payments, delivery, templates, cancellation | ✗ | ✗ | ✗ | ✗ | PLANNED (10; chain from F-01) |
| Reports | G-01 | Dashboard metrics | ◐ static | ✗ | ✗ | ✗ | PLANNED (needs F-07/F-08) |
| Reports | G-02 | Inventory reports | ✗ | ✗ | ✗ | ✗ | PENDING (E-07 data available) |
| Reports | G-03…G-05 | Sales reports, queues, export framework | ✗ | ✗ | ✗ | ✗ | PLANNED (3) |
| Import | G-06 | Opening stock preview | ✅ | ✅ | ✅ | ✅ | COMPLETED (technical) |
| Import | G-07 | Opening stock commit | ✅ | ✅ | ✅ | ◐ | IN PROGRESS (E2E not run; prod commit gated on OQ-47/49, RB-5) |
| QA/Ops | H-01…H-05 | Unit, E2E, concurrency, security, performance suites | — | — | — | ◐ per-task | PLANNED (5; consolidation after F/G) |
| QA/Ops | H-06 | Backup & restore drill | — | — | — | ✗ | BLOCKED (hosting OQ-5) |
| QA/Ops | H-07 | Staging/UAT | — | — | — | ✗ | PLANNED |
| QA/Ops | H-08 | Opening data import & reconciliation | ✅ preflight | ✅ preflight | — | ✅ | BLOCKED (real file, physical count OQ-50) |
| QA/Ops | H-09, H-10 | Runbooks, production rollout | — | — | — | ✗ | PLANNED (2) |

---

## 5. Implementation summary

| Status | Count | Items |
| --- | --- | --- |
| COMPLETED | 27 | B-01…B-09, C-01…C-04, D-01…D-04, D-06…D-08, E-01…E-06, G-06 |
| IN PROGRESS | 4 | C-06, D-05, E-07, G-07 |
| PENDING | 4 | A-04, D-09, F-01, G-02 (dependencies met, not started) |
| PLANNED | 22 | F-02…F-11 (10), G-01, G-03, G-04, G-05 (4), H-01…H-05 (5), H-07, H-09, H-10 (3) |
| BLOCKED | 8 | A-01, A-02, A-03, A-05, A-06, C-05, H-06, H-08 |
| NOT REQUIRED | 0 in registry | (checklist-only modules in §3 are outside the registry and not counted) |
| **Total** | **65** | 27 + 4 + 4 + 22 + 8 |

**Completion methodology:** a registry item counts as completed only if its log entry is COMPLETE *and* code,
migrations and tests exist *and* those tests passed in this audit's run. Partial work counts zero.

- All in-scope items: **27 / 65 = 41.5 %**
- Implementation tasks only (B–H, 59): **27 / 59 = 45.8 %**
- Sales epic F: **0 / 11 = 0 %** · Reports/import epic G: **1 / 7** · QA/Ops epic H: **0 / 10**

Effort-weighted progress was not recalculated (would require re-deriving estimates); counts above are exact.

---

## 6. Pending work report (actionable items, dependencies met)

| ID | Current state | Missing | Files (expected) | DB / API | Complexity | Acceptance |
| --- | --- | --- | --- | --- | --- | --- |
| D-05 | Backend + FE done; posting returns 409 `DUPLICATE_IDENTIFIER` (D-07) | Live browser verification of duplicate on posting; log closure | `ui/e2e/` (new or extend `goods-receipt*.e2e.ts`), `docs/evidence/D-05/`, log | none | Low | Posting a GRN whose chassis exists shows field-level duplicate error; nothing posted; ledger unchanged |
| E-07 | GRN-origin ageing verified | Opening-stock origin exercised end to end via a G-07 committed batch | `ui/e2e/stock-ageing*.e2e.ts`, `internal/modules/ageing` tests | none | Low–Med | Opening-stock unit ages from approved opening date; band boundaries match |
| G-07 | Backend + FE + browser done | Playwright E2E in strict mode; approve/commit fixture | `ui/e2e/opening-stock-commit*.e2e.ts`, `scripts/e2e/*` | none (test-only grants) | Medium | Commit exactly once; replay idempotent; blocked rows refuse whole batch |
| A-04 | — | Template CSV + data dictionary for client | `docs/client-inputs/opening-stock-template.csv`, `.md` | none | Low | Columns match G-06 parser and template version |
| F-01 | Nav placeholder `/sales/customers` | Whole feature: table, CRUD, dedupe by phone, consent, RBAC, audit | new `internal/modules/customers/*`, `migrations/000025_create_customers.*`, `ui/src/features/customers/*`, `routes.tsx`, `navigation.ts` | **new table (non-destructive, additive)** + `/api/v1/customers` | Medium | per F-01 prompt |
| D-09 | — | QR/barcode label print + lookup | new `vehicles` endpoints + UI | additive | Medium | per D-09 prompt; owner to confirm priority |
| G-02 | — | Inventory reports (stock on hand, ageing, movements) | new `reports` module + UI | read-only queries/indexes | Medium | figures reconcile with ledger |

Blocked items need client/owner input only: A-01/02/03/05/06, C-05, H-06 (hosting), H-08 (real file + count).

---

## 7. Bug and technical-debt report

| ID | Priority | Finding | Evidence | Recommendation |
| --- | --- | --- | --- | --- |
| BUG-01 | **High** (business) | No brand can ever be activated: `warranty_terms` and `identifier_rules` readiness checks are hard-coded pending; no registry task owns them. POs need an ACTIVE brand → whole PO→GRN→stock→sale chain unusable with real data. | `internal/modules/catalogue/rules.go:107-111`; `purchasing/rules.go` | Owner decision: assign a task (record warranty terms + identifier rules per brand) or approve an interim rule. Do not bypass. |
| BUG-02 | **High** (ops) | Production RBAC empty: all grants `PROPOSED`; with `RBAC_ALLOW_PROPOSED_GRANTS=false` every feature returns 403. | `migrations/000004…`, access module | Obtain A-05 sign-off. By design; not a code defect. |
| BUG-03 | Medium (security) | `react-router@8.4.0` in advisory range 8.0.0–8.5.0 (SSR route-manifest DoS; turbo-stream prototype pollution). App is a client-side SPA (`createBrowserRouter`), so the SSR path is unlikely reachable, but the package ships in production. | `npm audit --omit=dev` | Patch bump to ≥ 8.5.1; re-run Vitest + E2E. Low effort. |
| DEBT-01 | Medium | `TASK_EXECUTION_LOG.md` statuses stale: E-06/E-07/G-06/G-07 still say "not committed"; CI-01 says "uncommitted / remote PENDING" but is committed (`297a16f`) and remote CI passed 2026-12-09. Status board may disagree with entries. | log lines 3194, 3268, 3331, 3392, 3448, 3597 | Log-only correction (needs your go-ahead; log is project record). |
| DEBT-02 | Medium | Remote E2E job covers only G-06, H-08, E-06; 22 other Playwright specs never run in CI. | `.github/workflows/ci.yml`, `ui/e2e/` | Extend CI fixture to more specs (part of H-02). |
| DEBT-03 | Medium (prod) | No least-privilege runtime DB role; app uses migration owner role. Storage provider (OQ-10) and hosting (OQ-5) undecided. | `docker-compose.yml`, `.env.example` | Before H-10. |
| DEBT-04 | Low | Dashboard shows static tiles only. | `ui/src/features/dashboard/DashboardPage.tsx` (no queries) | G-01 after F-07/F-08. |
| DEBT-05 | Low | Vitest emits jsdom "Not implemented: scrollTo / navigation to another Document" noise. | `make ci` output | Stub `window.scrollTo` in `ui/src/test/setup.ts`. |
| DEBT-06 | Low | Leftover throwaway DB `h08_scratch` on local PostgreSQL. | `pg_database` | Drop when not needed (local only; your call). |
| DEBT-07 | Low | 44 of 48 open questions in `ARCHITECTURE_DECISIONS.md` unresolved. | OQ table | Client discovery session. |

No runtime errors, failing tests, auth bypass, SQL injection vector, secret leakage or token-in-storage issue found.
Responsive/console behaviour not re-inspected in a browser in this audit (last browser evidence per task under `docs/evidence/`).

---

## 8. Implementation roadmap (dependency order)

| # | Task | Category | Priority | Depends on | Files | Acceptance / tests |
| --- | --- | --- | --- | --- | --- | --- |
| R1 | BUG-03 react-router patch | Security | Medium | — | `ui/package.json`, lockfile | `npm audit` clean; Vitest + E2E pass |
| R2 | D-05 close-out | Feature completion | P0 | D-07 ✅ | `ui/e2e`, evidence, log | Live duplicate posting refused in browser |
| R3 | G-07 E2E | Feature completion | P0 | G-06 ✅ | `ui/e2e`, `scripts/e2e` | Strict-mode E2E commit + replay |
| R4 | E-07 close-out | Feature completion | P0 | R3 | `ui/e2e`, ageing tests | Opening-stock ageing E2E |
| R5 | A-04 template | Discovery | P0 | — | `docs/client-inputs/` | Template parses in G-06 preview |
| R6 | F-01 Customer master | Missing BE + FE | P0 | B-07 ✅ | new module + migration 000025 (additive) | Full 4-stage workflow |
| R7 | F-02 → F-04 → F-05 → F-06 → F-08 → F-09 → F-07 → F-10 → F-03 → F-11 | Sales chain | P0 | R6 (+ A-02, A-05, A-06 for production) | new modules | per prompts; concurrency tests on F-04/F-07 |
| R8 | G-02, G-04, G-03, G-05, G-01 | Reports | P0 | E-07, F-chain | `reports` module | figures reconcile with ledger |
| R9 | D-09 | Feature | P1/P0 | owner priority | vehicles | per prompt |
| R10 | H-01…H-05 | Testing | P0 | F/G | tests, CI | consolidated suites in CI |
| R11 | DEBT-03, H-06, H-07, H-09, H-10 | Production | P0 | OQ-5, OQ-10, A-05 | infra/docs | drills pass, smoke test |
| — | BUG-01, C-05, H-08, A-01/02/03/05/06 | Blocked | — | client/owner | — | needs decisions |

**Recommended next task:** R2 (D-05 close-out) — small, dependencies verified, closes an IN PROGRESS item.
Then R3/R4, then F-01 (first new feature; adds an additive migration — impact will be stated before running it).
