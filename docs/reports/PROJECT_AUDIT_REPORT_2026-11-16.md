# Project Audit Report — Maa Ambey Enterprises EV Inventory Management System

- **Audit date:** 2026-11-16
- **Branch / commit audited:** `dev` at `b122188` (in sync with `origin/dev`; working tree clean before and after the audit)
- **Audit type:** read-only, evidence-based audit. No application code, migration, configuration, task registry or
  approved document was changed. Only this report and `docs/reports/PROJECT_TASK_STATUS_2026-11-16.csv` were created.
- **Machine-readable companion:** `docs/reports/PROJECT_TASK_STATUS_2026-11-16.csv`

---

## 1. Executive Summary

The project has a **solid, well-tested technical foundation and inventory/procurement core**, but **no sales,
reporting, import or launch work has started**, and **almost none of the client business data or approvals needed
for real operation have been supplied**.

| Measure | Value |
| --- | --- |
| Registered implementation tasks (B-01…H-10) | 59 |
| Discovery items (A-01…A-06) | 6 |
| **Total considered** | **65** |
| COMPLETED | 25 (B-01…B-09, C-01…C-04, D-01…D-04, D-06…D-08, E-01…E-05) |
| PARTIALLY_COMPLETED | 3 (A-01, C-06, D-05) |
| IN_PROGRESS | 0 (D-05 is logged as IN PROGRESS; this audit classifies it PARTIALLY_COMPLETED — see §6) |
| NOT_STARTED (dependencies met or in reach) | 32 |
| BLOCKED (client input / external decision) | 5 (C-05, A-02, A-03, A-05, A-06; see §9) |
| NEEDS_VERIFICATION | 0 |

Note: A-04 is NOT_STARTED (template can be produced now); A-02, A-03, A-05, A-06 can have their *templates* produced
now, but their *completion* depends on client data/sign-off, so they are listed as BLOCKED for completion.

### Progress — four separate readings

| Dimension | Estimate | Basis |
| --- | --- | --- |
| **Technical implementation progress** | **≈ 45 %** | Effort-weighted by the Implementation Tasks estimates (66.25 engineering days for B–H): ≈ 29.8 days of acceptance criteria verified. Task count gives 25/59 = 42 % complete. |
| **Business data readiness** | **≈ 5 %** | Only the brand roster (A-01) is recorded. No supplier/authorisation evidence, catalogue, prices, warranty terms, identifier rules, legal/GST values, opening stock or checklist policy supplied. |
| **Client approval readiness** | **≈ 5 %** | 39 of 41 open questions in `docs/ARCHITECTURE_DECISIONS.md` remain open (only OQ-6 and OQ-8 resolved, both internally). Every RBAC grant is `PROPOSED`; none approved. |
| **Production readiness** | **≈ 0–5 %** | No H-task started; release acceptance checklist 1 of 11 items ticked (brand roster). No production storage, deployment target, backup drill, or least-privilege DB role. |

### Headline findings

1. **All automated checks pass** on this commit (gofmt, go vet, go mod tidy, OpenAPI drift, Go unit + PostgreSQL
   integration tests, migration up → full rollback → up, ESLint, Prettier, tsc, Vitest 367/367, production build,
   Playwright subset 46 passed / 2 viewport skips / 0 failed). See §15.
2. **No critical defect** (duplicate sale, incorrect stock balance, data loss, auth bypass) was found in implemented code.
3. **Business-blocking gap (High):** no brand can be activated through the product. Brand activation requires two
   readiness checks — `warranty_terms` and `identifier_rules` — that are hard-coded as "pending, never met"
   (`internal/modules/catalogue/rules.go:109-110`), and **no registry task owns building them**. Purchase orders
   require an ACTIVE + AUTHORISED brand (`internal/modules/purchasing/rules.go:99`), so the whole
   PO → GRN → PDI → stock → sales chain cannot be used with real data. E2E tests work around this by inserting a fixture
   directly into the throwaway database (documented in `docs/DEVELOPMENT_SETUP.md`).
4. **Production RBAC is empty by design:** every grant is `PROPOSED`; with `RBAC_ALLOW_PROPOSED_GRANTS=false`
   (production default) every feature returns 403 until the owner signs the A-05 permission matrix.
5. **Recommended next task: E-06 — Ledger reconciliation job/report** (§18), after two small pre-steps.

---

## 2. Documents Reviewed

| # | Document | Location | Notes |
| --- | --- | --- | --- |
| 1 | 00 Research Brief & Decisions v1.2 | `documentation/00_Research_Brief_and_Decisions_v1.2.docx` + MD copy | DOCX text compared with MD copy (2220 vs 2214 words) — equivalent |
| 2 | 01 PRD v1.2 | `documentation/01_PRD_v1.2.docx` + MD | equivalent |
| 3 | 02 System Architecture v1.2 | `documentation/02_System_Architecture_v1.2.docx` + MD | equivalent |
| 4 | 03 Business Rules v1.2 | `documentation/03_Business_Rules_v1.2.docx` + MD | read in full; rules BR/INV/PO/LED/SAL/PAY/DOC/SEC/IMP/REP verified in §13 |
| 5 | 04 Design Specification v1.2 | `documentation/04_Design_Specification_v1.2.docx` + MD | equivalent |
| 6 | 05 Implementation Tasks v1.2 | `documentation/05_Implementation_Tasks_v1.2.docx` + MD | read in full; A-01…H-10 acceptance and estimates used |
| 7 | All task prompts v1.2 | `prompt-pack/Maa_Ambey_Claude_Code_All_Task_Prompts_v1.2.md` + per-task files | scope/AC of individual prompts read for B-08, D-09, E-06, E-07, F-01 and status claims |
| 8 | Task registry | `prompt-pack/TASK_REGISTRY.csv` (identical to the copy in `Maa_Ambey_Claude_Code_Task_Prompts/`, verified with `cmp`) | 59 rows |
| — | Client discovery prompts A-01…A-06 | `prompt-pack/.../00_START_HERE/00_Client_Discovery_Prompts.md` | |
| — | Changelog v1.2 | `documentation/CHANGELOG_v1.2.md` | |
| — | Project records | `CLAUDE.md`, `docs/TASK_EXECUTION_LOG.md`, `docs/TASK_EXECUTION_WORKFLOW.md`, `docs/ARCHITECTURE_DECISIONS.md` (ADR-001…027, OQ-1…41), `docs/API_CONVENTIONS.md`, `docs/DEVELOPMENT_SETUP.md`, `docs/BROWSER_TESTING_REPORT.md`, `docs/client-inputs/launch-brand-roster.md`, `docs/evidence/*` | treated as leads, re-verified against code and test runs |

### Document conflicts found

| # | Conflict | Sources | Impact | Recommended resolution (not applied) |
| --- | --- | --- | --- | --- |
| DC-1 | Repository layout: `/frontend` + `/backend` vs Go at repo root + React in `ui/` | Implementation Tasks B-01, every task prompt vs ADR-002, `CLAUDE.md` | Prompt paths must be mapped; no functional impact | Owner ratifies ADR-002 or the doc is amended in v1.3 |
| DC-2 | Priorities: D-09 "P1/P0 if scanner needed", E-03/E-04 "P0-basic", F-11 "P1 (basic cancellation P0)" vs all P0 in registry | Implementation Tasks §2 vs `TASK_REGISTRY.csv` | Scheduling; D-09 and full F-11 may be over-prioritised | Owner confirms whether a scanner is needed (D-09) and splits F-11 into basic cancellation (P0) and returns (P1) |
| DC-3 | B-07 ↔ B-08 dependency cycle; registry row B-08 was edited (`B-07` → `B-06`) in commit `b5267c4` | Original registry vs `CLAUDE.md` "never edit TASK_REGISTRY.csv" | Governance — registry is no longer byte-identical to the approved pack it came from (both local copies are identical to each other) | Owner ratifies the edit; record it in a v1.3 changelog |
| DC-4 | D-08 ↔ E-02 cycle | Registry | Resolved by ADR-026 (OQ-8) without editing the registry | None |
| DC-5 | PDI fail → "quality hold **or rejected**" (INV-008) vs state diagram showing only QUALITY_HOLD → REJECTED | Business Rules INV-008 vs Architecture diagram | D-06 refuses both undecided paths (OQ-31) | Client decides OQ-31 |
| DC-6 | B-08 prompt defers the audit screen to "the audit-list task" — **no such task exists** in the registry; nav item `/admin/audit` is a placeholder | B-08 prompt vs registry | Audit trail is not viewable in the product; SEC-004 auditability relies on SQL access | Add an audit-viewer task (or attach to H-04/H-09) via owner decision |
| DC-7 | Brand activation needs "warranty/identifier rules" (BR-002, C-02/ADR-012) but **no task builds them** (C-06 AC mentions verifying them, D-05 covers chassis only) | Business Rules BR-002, Implementation Tasks C-06, ADR-012 | Brands can never be activated through the product (see BUG H-1) | Owner/architect add a task (or extend C-06/D-05 scope) for approved warranty terms and per-brand identifier rules |

---

## 3. Repository Architecture

| Area | Finding |
| --- | --- |
| Stack | Matches the confirmed stack: Go 1.x + Gin, pgx, golang-migrate SQL migrations (20 versions), swaggo OpenAPI; React 19 + TS + Vite 8, React Router, Tailwind, TanStack Query, RHF + Zod, Redux Toolkit (theme/shell only). No Next.js/NestJS/ORM/Node backend found. |
| Layout | Go module at root (`cmd/api`, `cmd/migrate`, `cmd/seed`, `cmd/user`, `cmd/access`, `internal/`, `migrations/`, `seeds/`, `docs/openapi/`); UI in `ui/` (ADR-002). |
| Backend modules | `internal/modules/{health, auth, access, attachments, catalogue, pricing, suppliers, purchasing, receiving, vehicles, stock, stockitems, pdi}` — handler → service → pgx store layering in each. Cross-cutting: `internal/{audit, config, database, httpx, isolation, logger, middleware, server}`. |
| Frontend features | `ui/src/features/{system, auth, access, attachments, catalogue, pricing, suppliers, purchasing, receiving, pdi, vehicles, stock, parts, counts, dashboard}`. Sales/report nav items render `PlannedModulePage` placeholders. |
| Routing | ≈ 110 `/api/v1` routes across 13 modules; every route behind `RequireSession` (CSRF on mutations) except health/ready/login/session; feature routes add `access.Require*`. |
| Infra | `docker-compose.yml` (PostgreSQL 18, bound to 127.0.0.1), root `Makefile` (`make ci` = lint + typecheck + integration + Vitest + build), `.github/workflows/ci.yml` (on push to `main` and on pull requests). |
| Size | ≈ 37.9k lines of Go in modules; 322 Go `Test*` functions; 34 Vitest files / 367 tests; 18 Playwright specs. |

---

## 4. Complete Task Registry Audit

Legend — FE/BE/DB/Tests: ✅ done and verified · ◐ partial · — not applicable · ✗ not started.
"Re-run" = this audit re-executed the evidence on 2026-11-16 (Go unit + integration for all backend tasks; Vitest for
all frontend; Playwright subset for B-03, B-06, B-07, C-03, C-06). Other browser evidence comes from
`docs/evidence/<TASK>/` and was not re-run in this audit.

| Task ID | Feature | Priority | Status | Frontend | Backend | Database | Tests | Blocker |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A-01 | Launch brand roster & activation evidence | P0 | PARTIALLY_COMPLETED | — | — | ✅ 3 brand rows seeded (`seeds/0001_initial_brands.sql`) | — | Per-brand supplier/authorisation/catalogue evidence not supplied by client |
| A-02 | Legal & billing data | P0 | BLOCKED | — | — | — | — | No `docs/client-inputs/billing-and-legal-signoff.md`; legal/GST values + accountant sign-off pending |
| A-03 | Brand-specific catalogues | P0 | BLOCKED | — | — | — | — | Template not created; verified catalogue data pending |
| A-04 | Opening-stock template | P0 | NOT_STARTED | — | — | — | — | Template can be produced now; actual stock data pending |
| A-05 | Role permission matrix | P0 | BLOCKED | — | — | ◐ permission catalogue exists, all grants PROPOSED | — | Owner sign-off (RB-5) |
| A-06 | Delivery checklist rules | P0 | BLOCKED | — | — | — | — | Mandatory/conditional policy sign-off |
| B-01 | Repository & environment strategy | P0 | COMPLETED | ✅ | ✅ | ✅ | ✅ | — |
| B-02 | Lint, type-check, tests & CI | P0 | COMPLETED | ✅ | ✅ | — | ✅ re-run (`make ci` equivalents) | CI only runs on `main` push / PRs (see L-3) |
| B-03 | React application shell | P0 | COMPLETED | ✅ | — | — | ✅ re-run (`shell.e2e.ts`) | — |
| B-04 | Go API bootstrap & OpenAPI | P0 | COMPLETED | ✅ | ✅ | — | ✅ swagger drift check re-run | — |
| B-05 | PostgreSQL & migration baseline | P0 | COMPLETED | ✅ | ✅ | ✅ 000001 + seeds | ✅ round-trip re-run | — |
| B-06 | Authentication & sessions | P0 | COMPLETED | ✅ | ✅ | ✅ 000002 | ✅ re-run (`auth.e2e.ts`) | — |
| B-07 | RBAC & location scope | P0 | COMPLETED | ✅ | ✅ | ✅ 000004 | ✅ re-run (`access.e2e.ts`) | Grants pending A-05 (not a task blocker) |
| B-08 | Append-only audit framework | P0 | COMPLETED | — (no viewer; see DC-6) | ✅ | ✅ 000003/000005 triggers | ✅ | — |
| B-09 | Private attachment service | P0 | COMPLETED | ✅ | ✅ | ✅ 000006 | ✅ | Production storage provider (OQ-10) |
| C-01 | Brand/model/variant schema | P0 | COMPLETED | — | — | ✅ 000007 | ✅ | — |
| C-02 | Catalogue API & validation | P0 | COMPLETED | ✅ client/hooks | ✅ | ✅ 000008 | ✅ | — |
| C-03 | Catalogue & brand UI | P0 | COMPLETED | ✅ | — | — | ✅ re-run (`catalogue-ui.e2e.ts`) | — |
| C-04 | Effective-dated price history | P0 | COMPLETED | ✅ | ✅ | ✅ 000009 | ✅ | Price data pending (business) |
| C-05 | Seed verified multi-brand catalogue | P0 | BLOCKED | ✗ | ✗ | ✗ | ✗ | A-01 evidence + A-03 verified catalogue |
| C-06 | Brand rules & isolation tests | P0 | PARTIALLY_COMPLETED | ✅ | ✅ | — | ✅ re-run (`isolation.e2e.ts`) | Warranty/identifier rules not built; exports (G-05) not built; per-user brand scope (RB-5) |
| D-01 | Supplier master | P0 | COMPLETED | ✅ | ✅ | ✅ 000010 | ✅ | — |
| D-02 | Purchase order lifecycle | P0 | COMPLETED | ✅ | ✅ | ✅ 000011 | ✅ | Thresholds/approvers (OQ-21) |
| D-03 | Goods receipt drafts | P0 | COMPLETED | ✅ | ✅ | ✅ 000012 | ✅ | See BUG M-1 (brand re-check) |
| D-04 | Vehicle unit registry | P0 | COMPLETED | ✅ client/hooks | ✅ | ✅ 000013 | ✅ | — |
| D-05 | Duplicate identifier controls | P0 | PARTIALLY_COMPLETED | ✅ | ✅ | ✅ 000014 | ◐ live posting conflict not browser-verified | OQ-4 (motor/battery/charger), OQ-26 (separators) |
| D-06 | PDI checklist & disposition | P0 | COMPLETED | ✅ | ✅ | ✅ 000019 | ✅ | Checklist content (OQ-41), OQ-31 |
| D-07 | Atomic receipt posting | P0 | COMPLETED | ✅ | ✅ | ✅ 000020 | ✅ | — |
| D-08 | Vehicle list & detail UI | P0 | COMPLETED | ✅ | ✅ | — | ✅ | — |
| D-09 | QR/barcode lookup & print | P0 (doc: P1/P0) | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | Deps met; scanner need unconfirmed (DC-2) |
| E-01 | Append-only stock movement API | P0 | COMPLETED | ✅ client/hooks | ✅ | ✅ 000015 | ✅ | — |
| E-02 | Stock movement timeline UI | P0 | COMPLETED | ✅ | ✅ | — | ✅ | — |
| E-03 | Spare/accessory SKU master | P0 | COMPLETED | ✅ | ✅ | ✅ 000016 | ✅ | — |
| E-04 | Parts receipts & issues | P0 | COMPLETED | ✅ | ✅ | ✅ 000017 | ✅ | SERIAL parts refused (OQ-38) |
| E-05 | Stock count & adjustment approval | P0 | COMPLETED | ✅ | ✅ | ✅ 000018 | ✅ | Threshold policy (OQ-40) |
| E-06 | Ledger reconciliation job/report | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | Deps met — **recommended next** |
| E-07 | Stock ageing calculations | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | Deps met |
| F-01 | Customer master | P0 | NOT_STARTED | ✗ (placeholder page) | ✗ | ✗ | ✗ | Deps met |
| F-02 | Quotation builder & price snapshot | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-01; real use needs approved prices + active brand |
| F-03 | Discount approval workflow | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-02; discount limits (A-05) |
| F-04 | Reservation lifecycle | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-01, F-02 |
| F-05 | Reservation expiry job | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-04 |
| F-06 | Sales order workflow | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-02, F-03, F-04 |
| F-07 | Atomic sale finalisation | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-06, F-04, F-08, F-09 |
| F-08 | Payment receipt tracking | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-06 |
| F-09 | Delivery checklist | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-06; A-06 policy for production |
| F-10 | Invoice/receipt/delivery templates | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-07, F-08; A-02 + accountant sign-off; OQ-7 |
| F-11 | Cancellation/return/reversal | P0 (doc: P1, basic P0) | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-07, F-08 |
| G-01 | Dashboard metrics | P0 | NOT_STARTED | ◐ static links only | ✗ | ✗ | ✗ | F-07, F-08 |
| G-02 | Inventory reports | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | E-07 |
| G-03 | Sales & collections reports | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | F-07, F-08, F-10 |
| G-04 | Pending PO/PDI/reservation queues | P0 | NOT_STARTED | ✗ (PDI queue exists from D-06) | ✗ | ✗ | ✗ | F-04, F-05 |
| G-05 | CSV/XLSX export framework | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | G-02, G-03 |
| G-06 | Opening stock import preview | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | Deps met (C-01, D-04, E-03, B-09); A-04 template needed for content |
| G-07 | Opening stock import commit | P0 | NOT_STARTED | ✗ | ✗ | ✗ | ✗ | G-06 |
| H-01 | Unit & integration test suite | P0 | NOT_STARTED (as a task) | — | — | — | ◐ substantial per-task tests exist | Feature completion |
| H-02 | E2E critical workflows | P0 | NOT_STARTED | — | — | — | ◐ per-task e2e exist | F-04, F-07, F-09 |
| H-03 | Concurrency & idempotency tests | P0 | NOT_STARTED | — | — | — | ◐ per-task race tests exist (D-05, D-07, E-04) | F-04, F-05, F-07, G-07 |
| H-04 | Security & access tests | P0 | NOT_STARTED | — | — | — | ◐ | G-05 |
| H-05 | Performance & indexes | P0 | NOT_STARTED | — | — | — | ◐ E-02 timing sample only | Reports |
| H-06 | Backup & restore drill | P0 | NOT_STARTED | — | — | — | — | Production-like env; OQ-5 |
| H-07 | Staging/UAT & defect triage | P0 | NOT_STARTED | — | — | — | — | All P0 features |
| H-08 | Opening data import & reconciliation | P0 | NOT_STARTED | — | — | — | — | G-06, G-07, E-06 + client data |
| H-09 | Training docs & runbooks | P0 | NOT_STARTED | — | — | — | — | Stable workflows |
| H-10 | Production rollout & smoke test | P0 | NOT_STARTED | — | — | — | — | H-04…H-08; OQ-5, OQ-10 |

All 65 items A-01…H-10 were considered (6 discovery + 59 registry rows).

---

## 5. Completed Features (with evidence)

All backend tasks below were re-verified by this audit's full Go integration run against a fresh PostgreSQL 18
database; all frontend tasks by the Vitest run. Commits from `git log`; migrations from `migrations/`.

| Task | Evidence (code · tests · commit) |
| --- | --- |
| B-01 | Single repo, `Makefile`, `.env.example`, compose bound to localhost; ADR-001/002 · `2e3b708` |
| B-02 | `make ci`, `.github/workflows/ci.yml` (lint, migrate, seed, integration, build, UI lint/type/test/build); last remote CI runs green (2026-10-13, 2026-10-27) · `2e3b708` |
| B-03 | `ui/src/app/{routes.tsx,navigation.ts}`, layout components, `shell.e2e.ts` re-run ✅ · `2e3b708` |
| B-04 | `internal/server`, `internal/httpx` error envelope, request ID, timeout, CORS, rate-limit middleware; `docs/openapi` drift check ✅ · `2e3b708` |
| B-05 | 20 migrations, `cmd/migrate` (refuses unconfirmed down in staging/prod), idempotent seeds; `TestMigrationsRoundTrip` ✅; manual up/down-to-0/up ✅ · `455c0a8` |
| B-06 | argon2id passwords, server-side sessions, HttpOnly SameSite=Strict cookie (`__Host-` when Secure; Secure forced in staging/prod by config validation), CSRF header with constant-time compare, login throttle; `auth.e2e.ts` ✅ · `455c0a8` |
| B-07 | `internal/modules/access` deny-by-default `Require/RequireAny`, location `Scope`, PROPOSED grants gated by `RBAC_ALLOW_PROPOSED_GRANTS`; `access.e2e.ts` ✅ · `b5267c4`, `2b27cca` |
| B-08 | `audit_events` with UPDATE/DELETE/TRUNCATE-refusing triggers (`000003`), anonymous actor (`000005`), `audit.Record` in caller's transaction · `b5267c4`, `09a1726` |
| B-09 | Private local driver outside web root, MIME sniffing + size limit, short-lived signed links re-checked against session and permission, `nosniff` + sandbox CSP, download audit · `77eb78d` |
| C-01 | Brand → model → variant → colour with composite brand FKs, per-brand unique codes (`000007`) · `a7eb952` |
| C-02 | Lifecycle (PENDING_VERIFICATION/ACTIVE/ARCHIVED), provenance/confidence, activation readiness gate, optimistic versioning, audit · `20429e0` |
| C-03 | Catalogue screens (brands/models/variants/detail), activation warning with server's unmet list; `catalogue-ui.e2e.ts` ✅ · `9609244` |
| C-04 | `price_lists`/`price_items` effective-dated, maker-checker approval, immutable approved rows (`000009` triggers), lookup · `2594848` |
| D-01 | Suppliers, contacts, documents, verified supplier↔brand links, no-delete triggers (`000010`) · `f4034a2` |
| D-02 | PO DRAFT→SUBMITTED→APPROVED→PARTIALLY_RECEIVED/RECEIVED/CANCELLED, self-approval refused, idempotent create, activation chain enforced (`purchasing/rules.go`) · `4a5a9c0` |
| D-03 | GRN drafts against PO, partial receipts, per-unit serial capture, attachments, over-receipt authorisation · `e962ee6` |
| D-04 | `vehicle_units` with internal `MAE-VEH-…` number, chassis/motor/battery/charger fields, guard trigger, `vehicle_unit_events` immutable · `25a5578`, `ba7ca84` |
| D-06 | PDI checklist items, inspections append-only (`000019`), PASS/HOLD/REJECT via ledger, evidence required for HOLD/REJECT, refused undecided paths · `e82572d`, `3713a7b` |
| D-07 | One-transaction posting: locks, blockers, chassis checks, unit registration + RECEIPT movement, PO quantities, audit; per-actor idempotency; duplicate → 409 `DUPLICATE_IDENTIFIER` (`post_integration_test.go`) · `2a70a65`, `fbb09a4` |
| D-08 | `GET /vehicle-units` filters, detail, per-unit movements/PDI/documents; list/detail screens · `1b3b2ad`, `02a109a` |
| E-01 | `stock_movements` append-only triggers, from/to status+location, actor, source, idempotency key, ledger↔unit reconcile constraint trigger (`vehicle_units_ledger_reconciles`) · `9efe1cf`, `21a28c0` |
| E-02 | `GET /stock-movements` with 13 filters, source hiding by permission/scope; timeline + detail screens · `2b06c7e`, `b122188` |
| E-03 | SKU master, UOM, tracking mode, supplier links, compatibility, reorder level (`000016`) · `78aa5e0`, `3898301` |
| E-04 | Parts receipts/issues, `stock_item_balances_not_negative` CHECK + locked balance check → 409 `INSUFFICIENT_STOCK` (`000017`) · `98a5207`, `43c250e` |
| E-05 | Counts DRAFT→SUBMITTED→APPROVED/REJECTED, variance reason, separation of duties, re-check against ledger at approval (`000018`) · `ab77cbe`, `893dd43`, `2c6fd81` |

"COMPLETED" means the task's technical acceptance criteria are implemented and verified. It does **not** mean the
feature is production-usable: most depend on pending grants (A-05) and business data (A-01/A-03).

---

## 6. Partially Implemented Features

| Task | Done | Remaining |
| --- | --- | --- |
| **A-01** | `docs/client-inputs/launch-brand-roster.md` records the roster, limits (roster ≠ authorisation; Ujagar ≠ Saffron EV Group) and an evidence table per brand; three `PENDING_VERIFICATION` brand rows seeded | Client evidence for each brand (legal supplier, authorisation document, catalogue source, approver, verification date) |
| **C-06** | Composite FKs block cross-brand model/variant/price pairs; API refuses mismatched filters; `isolation.e2e.ts` passes | Warranty and serial-field (identifier) rules per brand are not built (no schema, no task owner — DC-7); brand-filtered **exports** cannot be verified until G-05; per-user brand scope for "All brands" (BR-007) pending RB-5 |
| **D-05** | Unique index `vehicle_units_chassis_key` on normalised chassis; race tests (2-way, 8-parallel) pass; 409 `DUPLICATE_IDENTIFIER` mapped to field in the UI; posting route now returns it (Go test) | Live browser verification of the posting conflict (log still `IN PROGRESS`); motor/battery/charger uniqueness (OQ-4/OQ-30); separator normalisation (OQ-26) |

## 7. In-Progress Features

None actively in progress in the working tree (clean). The execution log lists D-05 as `IN PROGRESS`; see §6.

## 8. Pending Features (NOT_STARTED, dependencies satisfied now)

- **E-06** Ledger reconciliation (deps E-01, D-04, E-04 ✅)
- **E-07** Stock ageing (deps D-04, D-07 ✅)
- **F-01** Customer master (deps B-06, B-07, B-08 ✅)
- **D-09** QR/barcode lookup & print (deps D-04, D-08, B-07 ✅)
- **G-06** Opening stock import preview (deps C-01, D-04, E-03, B-09 ✅) — needs A-04 template for content
- **A-04** Opening-stock template (documentation)

Pending with unmet task dependencies: F-02…F-11, G-01…G-05, G-07, H-01…H-10.

## 9. Blocked Features

| Item | Blocked by | What unblocks it |
| --- | --- | --- |
| C-05 | A-01 evidence, A-03 verified catalogue (and DC-7: brand activation impossible) | Client supplies evidence + catalogue; warranty/identifier-rule capability built |
| A-02 | Client legal/GST values; accountant | Client documents + accountant reviewer named |
| A-03 | Client/supplier catalogue data | Per-brand verified catalogue files |
| A-05 | Owner sign-off of granular matrix | Owner approves grants, thresholds, self-approval rules |
| A-06 | Owner decision on mandatory/conditional items | Owner fills Required/Conditional/Optional/N/A per item |
| (production use of all completed modules) | A-05 grants + brand activation (H-1) | See §17 |

---

## 10. Frontend Code Review

**Strengths**
- Feature-based structure; one central `apiRequest` client; Zod contract parsing of responses; TanStack Query for
  server state; RHF + Zod forms; Redux Toolkit used only for theme/shell (justified).
- CSRF token held in memory only (`ui/src/lib/api/csrf.ts`); `localStorage` used only for the theme preference
  (no secrets/tokens) — complies with SEC-006.
- States: loading/empty/error/permission/conflict states present in reviewed pages; posting errors mapped per code
  (`ui/src/features/receiving/lib/postErrors.ts`, including an explicit "uncertain outcome" message for network
  failure on posting — never shows false success).
- No mock adapters in the production path (searched; mocks only in tests).
- Accessibility/responsiveness exercised in Playwright on desktop + Pixel 7.

**Issues**
- Single 1.09 MB JS chunk (build warning > 500 kB) — no route-level code splitting (L-2).
- Sales/report/admin-settings/audit nav entries render `PlannedModulePage` placeholders (expected for unstarted tasks;
  `/admin/audit` has no owning task — DC-6). `admin/users` shows roles read-only; user management is CLI-only
  (`cmd/user`, `cmd/access`) — acceptable for MVP but undocumented as a product decision.
- Known shared `useListParams` same-frame filter race in older list pages (E-02 uses its own `useUrlFilters`) (L-5).
- Dashboard (`features/dashboard/DashboardPage.tsx`) is static navigation tiles; real metrics are G-01.

## 11. Backend Code Review

**Strengths**
- Consistent handler → service → pgx store layering; parameterised SQL throughout (no string-built values found in
  reviewed stores; filter builders bind parameters).
- Standard error envelope with field-level `details`; specific conflict codes (`VERSION_CONFLICT`,
  `DUPLICATE_IDENTIFIER`, `POSTING_BLOCKED`, `INSUFFICIENT_STOCK`, `IDEMPOTENCY_KEY_REUSED`, `SELF_APPROVAL_NOT_ALLOWED`).
- Transactions with row locks for posting, counts approval, parts issues; per-actor idempotency keys with
  request-hash comparison on every critical mutation; refusals audited as `DENIED`.
- Deny-by-default enforced twice: session middleware for every non-public route, then `access.Require*` per route;
  object-level location scope in stores.
- OpenAPI annotations complete and drift-checked.

**Issues**
- Receiving (D-03 drafts / D-07 posting) does not re-check brand/model/variant operational status (M-1).
- Runtime connects as the database owner/superuser (M-2).
- Client-aborted requests are logged as HTTP 500 `context canceled` (L-4, observability only).
- `golangci-lint` is optional and not installed locally; only `go vet` runs (L-6).

## 12. Database Review

| Check | Result |
| --- | --- |
| Migrations | 20 versioned up/down pairs; **up → down 20 → up** executed cleanly on a disposable PostgreSQL 18 database in this audit; `TestMigrationsRoundTrip` and policy tests pass |
| Foreign keys | Composite brand FKs (`(model_id, brand_id)`, `(variant_id, brand_id)`) make cross-brand rows impossible at DB level |
| Unique constraints | `vehicle_units_chassis_key` (normalised chassis), per-brand model/variant codes, SKU normalised, supplier legal name/GSTIN, one open supplier-brand link, PDI once per movement, idempotency keys per actor |
| Append-only | Triggers refuse UPDATE/DELETE/TRUNCATE on `audit_events`, `stock_movements`, `vehicle_unit_events`, PDI tables, supplier documents; price history protected; suppliers no-delete |
| Integrity | `vehicle_units_ledger_reconciles` and `stock_item_balances_ledger_reconciles` constraint triggers keep the unit/balance row equal to the last movement; `stock_item_balances_not_negative` CHECK |
| Indexes | Present for list/filter paths reviewed (audit by entity/actor/action/time, unit location, chassis, movements by unit); E-02 measured 8–21 ms at 30k movements |
| Gaps | No least-privilege runtime role (M-2); chassis normalisation trims + upper-cases only (OQ-26, M-5); motor/battery/charger not unique (OQ-4) |

## 13. Business Rules Verification

| Area | Rule | Status | Evidence / note |
| --- | --- | --- | --- |
| Multi-brand | Brands are DB-driven, addable without code | ✅ | `brands` table + seed; no brand enums in code (`internal/isolation/nocode_test.go`) |
| | Model/variant brand-scoped | ✅ | composite FKs (000007) |
| | Brand-specific pricing | ✅ | price lists per brand (000009) |
| | Brand-specific warranty & serial rules | ✗ | not built; no owning task (DC-7, H-1) |
| | Brand filters | ✅ | list APIs + UI filters; isolation e2e |
| | Unverified brands blocked from purchasing | ✅ | `purchasing/rules.go:99` |
| | Unverified brands blocked from sales | n/a | sales not built |
| | Ujagar ≠ Saffron EV Group | ✅ | no alias anywhere; roster doc states it |
| Vehicles | Internal unit ID | ✅ | `unit_number` sequence |
| | Chassis mandatory before saleable | ✅ | `vehicle_units_chassis_after_receipt` CHECK + PDI PASS requires chassis |
| | Duplicate chassis prevented at DB | ✅ | unique index; race tests |
| | Motor/battery/charger configurable rules | ✗ | pending OQ-4 |
| | Lifecycle transitions validated | ✅ | `stock_movements_transition_valid` + services |
| | PDI failure prevents saleable stock | ✅ | HOLD/REJECT movements; only PASS → AVAILABLE |
| | Stock history auditable | ✅ | append-only ledger + audit |
| Ledger | Append-only | ✅ | triggers |
| | Actor/timestamp/source on every movement | ✅ | NOT NULL + `stock_movements_source_complete` |
| | Corrections via reversal records | ◐ | count adjustments post new movements; generic reversal type not defined (OQ-33) |
| | Negative stock prevented | ✅ | CHECK + locked check |
| | Count variance requires reason | ✅ | E-05 |
| | Approval enforced server-side | ✅ | separation of duties; threshold not configured (OQ-40) |
| Reservation & sales | All SAL-* rules | ✗ | F-epic not started |
| Payments & delivery | PAY-*, SAL-009/010 | ✗ | not started; checklist categories not yet in code (correctly — policy pending) |
| Invoice & tax | DOC-* | ✗ | not started; **no GST/ITR filing feature exists** ✅; no fabricated legal/GST values found ✅ |
| Security | SEC-001 deny by default | ✅ | |
| | SEC-002 location scope | ✅ | stores filter by scope; brand scope per user ✗ (RB-5) |
| | SEC-003 dedicated permissions | ✅ for built areas (cost price, adjustments, over-receipt) |
| | SEC-004 audited sensitive changes | ✅ for built areas; role/grant changes via CLI audited (B-07 log); exports n/a |
| | SEC-005 private attachments | ✅ | |
| | SEC-006 secure cookies, no localStorage tokens | ✅ | |

## 14. Security Review

| Topic | Finding |
| --- | --- |
| Authentication | Argon2id, generic failure messages, per-user and per-IP throttling, idle (2h) + absolute (12h) session expiry, revocation on password change/disable — sound |
| Session/CSRF | HttpOnly, SameSite=Strict, `__Host-` prefix with Secure; config refuses insecure cookies in staging/production; JSON-only login blocks form-based login CSRF; X-CSRF-Token required on all mutations |
| Authorisation | Middleware + per-route permission + object scope; direct API calls cannot bypass UI hiding (negative tests in `access`, `isolation` and module integration tests) |
| Location scope | Enforced in reviewed stores. Minor: vehicle list allows `location_id IS NULL` rows for scoped users (`internal/modules/vehicles/pgstore.go:135`) — L-1 |
| Attachments | Private storage, signed short-lived links bound to user, permission re-checked per download, `nosniff`, CSP sandbox, audited |
| Audit immutability | Triggers block UPDATE/DELETE/TRUNCATE from the application; **but** the runtime DB user is the table owner, so triggers could be disabled by anyone holding the app's DB credentials (M-2) |
| Secrets | `.env` git-ignored, `.env.example` placeholders only; no secrets found in report or code review; attachment signing key required from env |
| Transport/headers | CORS explicit allow-list (`*` rejected); trusted proxies configurable; request timeout and rate limit present |
| Not yet testable | IDOR/export restrictions on exports (G-05), H-04 security suite |

## 15. Test and Build Results (run on 2026-11-16 by this audit)

Environment: Go (toolchain per `go.mod`), Node v24.3.0, disposable PostgreSQL 18 container on 127.0.0.1:55499
(removed afterwards). Shared dev database and its container were **not touched**. Build output went to the session
scratch directory (not `ui/dist`).

| Check | Command | Result |
| --- | --- | --- |
| gofmt | `gofmt -l cmd internal` | ✅ no files |
| go vet | `go vet ./...` | ✅ exit 0 |
| Module tidy | `go mod tidy -diff` | ✅ exit 0 |
| OpenAPI drift | `make -s swagger-check` | ✅ exit 0 |
| Go build | `go build ./...` | ✅ exit 0 |
| Go unit tests | `TEST_DATABASE_URL= go test -count=1 ./...` | ✅ all packages ok |
| Migrations up | `go run ./cmd/migrate up` (disposable DB) | ✅ version 20, not dirty |
| Migrations rollback | `go run ./cmd/migrate down 20` then `up` | ✅ exit 0 both; final "version 20 (dirty=false)" |
| Go integration tests | `TEST_DATABASE_URL=… REQUIRE_INTEGRATION_TESTS=1 go test -count=1 ./...` | ✅ all 22 test packages ok (51.5 s; stock 49 s, catalogue 27 s, vehicles 26 s, receiving 25 s) |
| ESLint | `npx eslint . --max-warnings=0` | ✅ exit 0 |
| Prettier | `npx prettier --check .` | ✅ all files formatted |
| TypeScript | `npx tsc -b --noEmit` | ✅ exit 0 |
| Vitest | `npx vitest run` | ✅ 34 files, 367 tests passed (jsdom "scrollTo not implemented" notices only) |
| Production build | `npx vite build --outDir <scratch>` | ✅ built; ⚠ 1,094.93 kB JS chunk warning |
| Playwright (headless, throwaway stack: API :8197, Vite :5197) | `npx playwright test auth shell access catalogue-ui isolation` | First run: 44 passed, 2 skipped, **2 failed** (isolation) — cause: this audit's environment lacked the `catalogue.price.*` grants the setup doc requires (403 on `/price-lists`), not a code defect. After adding the documented grants: isolation **2 passed**. Net: **46 passed, 2 skipped (viewport-specific by design), 0 failed** |
| golangci-lint | — | NOT RUN — not installed (environment) |
| Other Playwright specs (attachments, catalogue API, prices, suppliers, POs, GRN, posting, PDI, vehicles, movements, parts, counts) | — | NOT RUN in this audit — require the DB-inserted activation fixture and many extra grants; last recorded full-suite result in the log: 91 passed / 5 skipped / 0 failed (2026-11-12, E-02 entry) — treated as a lead only |
| Remote CI | `gh run list` | Last runs (2026-10-13, 2026-10-27) green; **no CI run for the ~30 commits pushed to `dev` since** because CI triggers only on `main` pushes and PRs (L-3) |

## 16. Bugs and Technical Debt

### Critical
None found. No duplicate-sale path exists (sales not built); stock balances are protected by DB constraints and
reconciliation triggers; no data-loss or authentication-bypass path was found in the reviewed code.

### High

| ID | File / component | Problem | Business impact | Recommended fix |
| --- | --- | --- | --- | --- |
| H-1 | `internal/modules/catalogue/rules.go:109-110` (`warranty_terms`, `identifier_rules` readiness checks); `internal/modules/purchasing/rules.go:99` | Two brand-activation checks are permanently "pending" and no registry task builds the capability they wait for. No brand can become ACTIVE via the API, so no PO can be created for real brands. | Procurement → receiving → PDI → stock → (future) sales cannot be used with real data; go-live impossible regardless of other progress | Owner/architect decision: add a task (or formally extend C-06/D-05) for approved per-brand warranty terms and identifier rules; feed it from A-03/OQ-4. Do not relax the gate. |
| H-2 | `internal/modules/access` + `.env.example` (`RBAC_ALLOW_PROPOSED_GRANTS=false`) | Every role→permission grant is `PROPOSED`; none approved. Working as designed, but nothing is usable in production. | All users get 403 in production | Complete A-05: produce `docs/client-inputs/role-permission-matrix.md`, obtain owner sign-off, then record approved grants |

### Medium

| ID | File / component | Problem | Business impact | Recommended fix |
| --- | --- | --- | --- | --- |
| M-1 | `internal/modules/receiving/post.go` (`postBlockers`), receiving draft store | Receiving drafts and posting never re-check brand/model/variant `lifecycle_status`/`authorisation_status`, although ADR-012 says D-03 must require the operational chain and BR-008 forbids receiving new stock for pending/archived items | A PO approved while a brand was ACTIVE can still be received after the brand is archived or its authorisation REVOKED | Add the operational-chain check to posting blockers (`POSTING_BLOCKED`), or record an owner decision that already-approved POs may still be received |
| M-2 | `.env.example` (`DATABASE_URL` user = `POSTGRES_USER`), migrations (no `GRANT`/`REVOKE`) | The API connects as the database owner/superuser; append-only guarantees rest on triggers the owner can disable | Audit/ledger immutability can be bypassed by anyone with the app's DB credentials (defence-in-depth) | Before H-10: separate migration-owner and runtime roles; runtime gets INSERT/SELECT only on append-only tables; document in DEVELOPMENT_SETUP and the H-10 runbook |
| M-3 | `internal/modules/access` | No per-user brand scope; BR-007 "All brands" aggregation for permitted brands only is not enforced | Users see every brand's data once they hold a view permission | Decide in A-05 whether brand scope is needed; implement with B-07 extension if so |
| M-4 | `ui/src/app/navigation.ts` (`/admin/audit`), registry | No audit-log viewer and no task for it (DC-6); `audit.events.view` permission exists unused | Owner/accountant cannot review the audit trail in the product | Add an audit-list task via owner decision |
| M-5 | `migrations/000013`/`000014` (`chassis_normalised`) | Normalisation is trim + upper only; separators undecided (OQ-26) | `CH-123` and `CH 123` are treated as different chassis | Client decides OQ-26; add a migration with a pre-check (as in 000014) |
| M-6 | D-05 | Live posting conflict not browser-verified; motor/battery/charger uniqueness not enforced (OQ-4) | Residual risk of duplicate component serials | Run the D-05 re-verification now; implement component rules after OQ-4 |

### Low

| ID | File / component | Problem | Recommended fix |
| --- | --- | --- | --- |
| L-1 | `internal/modules/vehicles/pgstore.go:135` | Scope filter admits `location_id IS NULL` units to every scoped user | Confirm NULL is unreachable after D-07 (posting always sets a location) or remove the `IS NULL` branch |
| L-2 | `ui` build | Single 1.09 MB JS chunk | Route-level `lazy()` splitting before H-05 |
| L-3 | `.github/workflows/ci.yml` | CI runs only on `main` pushes and PRs; `dev` pushes are unchecked remotely | Add `push: branches: [dev]` or open PRs for each task |
| L-4 | request logging middleware | Client-aborted requests logged as 500 `context canceled` | Map `context.Canceled` to 499/info level |
| L-5 | `useListParams` (older list pages) | Same-frame filter race (documented in E-02 log) | Migrate pages to `useUrlFilters` |
| L-6 | Makefile `lint-backend` | `golangci-lint` optional, not installed | Install in CI to make it mandatory |
| L-7 | `docs/TASK_EXECUTION_LOG.md` | Status board says D-07/E-02 frontend "uncommitted" though committed (`fbb09a4`, `b122188`); D-05 entry's final status line is followed by D-08's final status text (≈ lines 2511-2513); D-05 still `IN PROGRESS`; A-02…A-06 absent from the discovery table | Correct the log in a documentation-only change |
| L-8 | Git history | Commit `893dd43` has message "implement" (E-05 frontend) | Use descriptive messages going forward (no history rewrite) |
| L-9 | Governance | Registry row B-08 edited in `b5267c4` (DC-3) | Owner ratifies; note in v1.3 changelog |

---

## 17. Client Input Dependencies

| Input | Needed for | Status |
| --- | --- | --- |
| Per-brand supplier identity, authorisation document, approver, date (A-01) | Brand activation, C-05, all purchasing/sales | Pending |
| Ujagar Electric ↔ Saffron EV Group relationship evidence | A-01 | Pending (correctly not assumed) |
| Legal name, GSTIN, address/state, FY, invoice series, accountant (A-02, OQ-7, OQ-18) | F-10, invoices, tax config | Pending |
| Verified catalogues, warranty terms, identifier rules per brand (A-03, OQ-4, OQ-26, OQ-30) | C-05, brand activation (H-1), D-05 completion | Pending |
| Opening stock file + physical count sign-off (A-04) | G-06, G-07, H-08 | Pending |
| Granular permission matrix, thresholds, self-approval rules (A-05, OQ-2, 13, 14, 17, 20, 21, 27, 40) | Any production use (H-2) | Pending |
| Delivery checklist policy (A-06) | F-09 production, SAL-010 | Pending |
| PDI checklist items & dispositions (OQ-31, OQ-41) | Real PDI | Pending |
| Deployment, storage, backup RPO/RTO (OQ-5, OQ-10) | H-06, H-10 | Pending |

## 18. Next Feature Recommendation

### Pre-steps (small, before starting the next task)
1. **Close D-05:** run the live posting `DUPLICATE_IDENTIFIER` browser check on a throwaway stack and update D-05's
   status (no code change expected).
2. **Correct log drift** (L-7) — documentation only.
3. **Raise H-1, M-1, M-4 with the owner** as decisions (no code until decided). These do not block E-06.
4. In parallel (business track): produce the A-03, A-04, A-05, A-06 templates in `docs/client-inputs/` so the client
   can start supplying data — these are the real critical path to go-live.

### 1. Task: **E-06 — Ledger reconciliation job/report**

### 2. Priority: P0

### 3. Why next
- All dependencies verified complete (E-01, D-04, E-04) and it needs **no client input**.
- It closes Epic E's integrity loop (LED-003 "unit record and movement ledger must reconcile") **before** further
  movement producers are added (F-04/F-07 reservations and sales, F-11 reversals, G-07 opening stock). Detecting drift
  early is cheaper than after sales data exists.
- It is a hard prerequisite of H-08 (opening data import and physical reconciliation), which is on the go-live path.
- It mitigates M-2: write-time triggers can be bypassed by an owner-level DB user; an independent read-only
  reconciliation detects such drift.
- Alternatives considered: **B-09** is already COMPLETED (`77eb78d`); **F-01** is the start of the sales chain but
  F-02 onward cannot be used with real data until H-1 is resolved; **E-07** is next in line; **D-09** has an unconfirmed
  priority (DC-2); **C-05** is blocked.

### 4. Dependencies and verified status

| Dependency | Status | Evidence |
| --- | --- | --- |
| E-01 | COMPLETED | `000015` append-only ledger, reconcile constraint trigger; stock integration tests pass (re-run) |
| D-04 | COMPLETED | `000013` `vehicle_units`; vehicles tests pass (re-run) |
| E-04 | COMPLETED | `000017` `stock_item_balances` + not-negative CHECK; parts tests pass (re-run) |

### 5. Current implementation gaps
- Only write-time checks exist (`vehicle_units_ledger_reconciles`, `stock_item_balances_ledger_reconciles`). There is
  no after-the-fact, read-only scan, no run record, no discrepancy report and no screen.

### 6. Backend work
- `internal/modules/stock/reconcile*.go` (or a `reconciliation` module): read-only service in a `REPEATABLE READ`
  read-only transaction comparing, per vehicle unit, current `status`/`location_id` with the last movement and the
  existence of a `RECEIPT` movement; per (SKU, location), `stock_item_balances.quantity` with the sum/last
  `quantity_after` of movements; orphan movements (unit/SKU missing); negative computed balances; sequence gaps if
  applicable.
- Run summary (run ID, started/finished, actor/trigger, counts by type/severity) and discrepancy rows (type, severity,
  item type/ID, location, expected vs actual, last movement ID/seq).
- Safe rerun: identical results for unchanged data; concurrency guard (advisory lock) so two runs don't overlap.
- Never mutates operational tables; corrections only via existing E-05 adjustment flow (and future reversal flow).
- Audit `stock.reconciliation.run` (SUCCESS/DENIED).

### 7. Frontend work (`ui/src/features/stock/` or `features/reconciliation/`)
- Read-only page: run list (time, actor, totals), run detail table (discrepancy type, severity, source IDs, expected vs
  actual), links to unit/SKU/movement pages only where the viewer is authorised; "Run reconciliation" action gated by
  permission with confirm dialog; **no repair button**.
- States: loading, empty (no runs), clean run (0 discrepancies), discrepancies, 403, 409 (run already in progress),
  network error. Responsive table → cards on phone.

### 8. Database changes
- Migration `000021_stock_reconciliation` (up/down): `stock_reconciliation_runs` and
  `stock_reconciliation_discrepancies` (append-only triggers like `000015`), indexes on `(run_id)`,
  `(item_type, item_id)`; new permission keys inserted into the permission catalogue (no grants).

### 9. API endpoints (proposed; final contract defined in the task)
- `POST /api/v1/stock-reconciliation/runs` — start a run (CSRF, Idempotency-Key; 409 if one is running)
- `GET /api/v1/stock-reconciliation/runs` — list runs (paged)
- `GET /api/v1/stock-reconciliation/runs/{id}` — summary
- `GET /api/v1/stock-reconciliation/runs/{id}/discrepancies` — filter by type/severity/item/location (paged)

### 10. Business rules to enforce
LED-001, LED-002 (no silent correction), LED-003 (unit ↔ ledger), LED-004 (no negative balance), REP-005 (consistent
definitions), INV-009 (location change must have a movement).

### 11. Security requirements
- New permissions (e.g. `stock.reconciliation.view`, `stock.reconciliation.run`) — deny by default, no grants
  (PROPOSED only, A-05).
- Results filtered by the caller's location scope and item-view permissions (`vehicle_units.view`,
  `stock.parts.view`); no cost data unless `vehicle_units.cost.view`.
- Audit every run and every denied attempt.

### 12. Tests
- Unit: classification of each discrepancy type; severity mapping.
- Integration (PostgreSQL): clean ledger → 0 discrepancies; **inject** drift by disabling the guard trigger inside a
  test-only transaction (unit status/location mismatch, balance mismatch, missing RECEIPT) → each detected; rerun is
  identical; row counts of operational tables unchanged before/after; concurrent run → 409; scope/permission
  negative tests (403, out-of-scope rows hidden).
- Vitest: page states, no repair control, permission-hidden action.
- Playwright (desktop + mobile, throwaway stack): run, view, filter, link-through, 403 user, phone layout.

### 13. Acceptance criteria (from the task prompt)
Injected discrepancy is detected; report is repeatable; no mutation occurs during reconciliation; results are
permission-checked.

### 14. Risks and blockers
- Injecting drift in tests requires bypassing guard triggers — keep it confined to throwaway databases.
- Large-ledger performance: scan cost grows with movements; use set-based SQL and measure (H-05 follow-up).
- Scheduled runs (job) need a scheduler decision; deliver on-demand runs + a CLI entry point unless the owner wants a
  schedule (no new infrastructure without decision).
- No client input needed.

### 15. Definition of Done
Per `docs/TASK_EXECUTION_WORKFLOW.md` and Implementation Tasks §5: UI → backend → integration → browser stages logged;
gofmt/vet/tidy/swagger-check, Go unit + integration, ESLint/Prettier/tsc/Vitest/build all pass; migration round-trip
passes; Playwright desktop + mobile pass on a throwaway stack; OpenAPI and `API_CONVENTIONS.md` updated; ADR recorded;
no mutation proven by test; no grants added; log entry COMPLETE with evidence in `docs/evidence/E-06/`.

## 19. Next Three Tasks (dependency order, after E-06)

1. **E-07 — Stock ageing calculations** (deps D-04, D-07 ✅). Age from accepted GRN date (opening-stock date later via
   G-07); configurable bands with LED-008 recommended defaults; missing origin labelled, never invented. Unblocks G-02.
2. **F-01 — Customer master** (deps B-06, B-07, B-08 ✅). Starts the sales critical path; minimal fields (SAL-008),
   normalised phone search, duplicate warning, permission-protected fields. No client data needed to build.
3. **F-02 — Quotation builder and price snapshot** (deps C-04 ✅, F-01, D-04 ✅, B-07 ✅). Mechanism can be built and
   tested with throwaway fixtures; **real use is blocked by H-1** (no active brand) and pending approved prices.
   If H-1 is still undecided at that point, consider **D-09** (if the owner confirms a scanner need) or **G-06**
   (once the A-04 template exists) instead.

## 20. Final Readiness Assessment

| Dimension | Assessment |
| --- | --- |
| Code quality & tests | **Good.** Consistent architecture, strong DB-level invariants, every automated check green, no critical defects. |
| Functional coverage | **≈ 45 %** of the engineering backlog: foundation, catalogue, procurement, PDI and stock ledger done; sales, payments, delivery, invoicing, reports, import/export and all launch work not started. |
| Business data | **Not ready.** Only the brand roster exists; no brand can be activated (H-1 + missing evidence). |
| Client approvals | **Not ready.** Permission matrix, thresholds, checklist policy, invoice settings, 39 open questions pending. |
| Production | **Not ready.** No deployment target, storage, backups, least-privilege DB role, UAT or runbooks. |

**Verdict:** technically healthy and on a sound path; the main schedule risk is now **client data and approvals**
plus the **brand-activation capability gap (H-1)**, not engineering quality. Recommended: start E-06 after the
D-05 re-verification, and in parallel drive A-03/A-04/A-05/A-06 templates to the client and get an owner decision on
H-1, M-1 and M-4.
