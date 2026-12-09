#!/usr/bin/env bash
# Prepares a DISPOSABLE database for the mandatory browser tests (CI-01):
# migrations, seeds, throwaway test users with a password generated for this run,
# PROPOSED test grants, two locations and the documented placeholder fixtures.
#
#   DATABASE_URL=postgres://.../e2e_<anything> E2E_ENV_FILE=/path/e2e.env \
#     scripts/e2e/setup-ci-database.sh
#
# Writes the E2E_* variables the Playwright specs read to $E2E_ENV_FILE (mode 600).
# Refuses any database whose name does not start with "e2e_": it creates users and
# grants and is never meant for a developer, staging or production database.
# Requires: psql, openssl and either Go (GO=/path/to/go to override `go`) or the CLIs
# built by `make build-backend` (E2E_BIN_DIR=bin uses bin/migrate, seed, user, access).
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to a disposable e2e_* database}"
: "${E2E_ENV_FILE:?set E2E_ENV_FILE (where the E2E_* variables are written)}"
GO="${GO:-go}"
E2E_BIN_DIR="${E2E_BIN_DIR:-}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

db_name="${DATABASE_URL##*/}"
db_name="${db_name%%\?*}"
if [[ ! "$db_name" =~ ^e2e_[a-z0-9_]+$ ]]; then
  echo "✗ refusing database \"$db_name\": only disposable e2e_* databases may be prepared" >&2
  exit 1
fi

for tool in psql openssl; do
  command -v "$tool" >/dev/null || { echo "✗ $tool not found: install the PostgreSQL client / openssl" >&2; exit 1; }
done

# cli NAME ARGS…: the built binary when E2E_BIN_DIR is set, otherwise `go run ./cmd/NAME`.
cli() {
  local name="$1"; shift
  if [[ -n "$E2E_BIN_DIR" ]]; then
    [[ -x "$E2E_BIN_DIR/$name" ]] || { echo "✗ $E2E_BIN_DIR/$name missing: run make build-backend" >&2; exit 1; }
    "$E2E_BIN_DIR/$name" "$@"
  else
    "$GO" run "./cmd/$name" "$@"
  fi
}

# The CLIs read APP_ENV; PROPOSED grants are honoured only in development (B-07).
export APP_ENV=development RBAC_ALLOW_PROPOSED_GRANTS=true

echo "→ migrations"
cli migrate up
echo "→ seeds"
cli seed

password="E2E-$(openssl rand -hex 16)"
if [[ -n "${GITHUB_ACTIONS:-}" ]]; then echo "::add-mask::$password"; fi

echo "→ test users (throwaway)"
for u in e2e.catalogue e2e.catviewer e2e.approver; do
  printf '%s\n' "$password" | cli user create --username "$u" --name "E2E $u" >/dev/null
done

access() { cli access "$@" >/dev/null; }
echo "→ locations and PROPOSED test grants (development only; no owner approval recorded)"
access location-create --code E2EA --name "E2E Location A"
access location-create --code E2EB --name "E2E Location B"
access assign --username e2e.catalogue --role inventory_manager
access assign --username e2e.catviewer --role viewer
access assign --username e2e.approver --role accountant
# G-06 (preview + its registered unit via D-02/D-03/D-07), H-08 (preflight), E-06 (reconciliation).
for p in stock.import.preview vehicle_units.view stock.reconciliation.view stock.parts.view stock.parts.receive \
  stock_items.view stock_items.manage suppliers.view suppliers.manage catalogue.view purchase_orders.view \
  purchase_orders.manage goods_receipts.view goods_receipts.manage goods_receipts.post; do
  access grant --role inventory_manager --permission "$p"
done
# Second user: approves the test PO (maker-checker) and records the H-08 test approval.
for p in purchase_orders.view purchase_orders.approve stock.import.approve locations.all; do
  access grant --role accountant --permission "$p"
done
access scope-add --username e2e.catalogue --location E2EA
access scope-add --username e2e.catalogue --location E2EB

echo "→ placeholder fixtures"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f docs/evidence/BROWSER-TEST-2026-11-11/po-fixture.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f scripts/e2e/opening-stock-fixture.sql

umask 077
cat >"$E2E_ENV_FILE" <<EOF
E2E_CATALOGUE_USERNAME=e2e.catalogue
E2E_CATALOGUE_PASSWORD=$password
E2E_CATALOGUE_VIEWER_USERNAME=e2e.catviewer
E2E_CATALOGUE_VIEWER_PASSWORD=$password
E2E_PRICE_APPROVER_USERNAME=e2e.approver
E2E_PRICE_APPROVER_PASSWORD=$password
E2E_H08_APPROVER_USERNAME=e2e.approver
E2E_H08_APPROVER_PASSWORD=$password
E2E_PO_SUPPLIER=E2E Fixture Supplier
E2E_PO_BRAND=E2E Fixture Brand
E2E_PO_COST_LIST=E2E Fixture Costs
E2E_OS_BRAND=E2E OS Brand
E2E_OS_MODEL=E2EOSM
E2E_OS_VARIANT=STD
E2E_OS_PENDING_BRAND=E2E Pending Brand
E2E_OS_PENDING_MODEL=E2EPM
E2E_OS_PENDING_VARIANT=STD
EOF
echo "✓ disposable database $db_name prepared; variables written to $E2E_ENV_FILE"
