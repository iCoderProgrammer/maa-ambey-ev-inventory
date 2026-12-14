#!/usr/bin/env bash
# STRICT-MODE browser tests (G-07): records TEST-ONLY APPROVED grants in a DISPOSABLE
# database already prepared by scripts/e2e/setup-ci-database.sh, so the API can run with
# RBAC_ALLOW_PROPOSED_GRANTS=false (only APPROVED grants count, as outside development).
#
#   DATABASE_URL=postgres://.../e2e_<anything> E2E_BIN_DIR=bin scripts/e2e/strict-test-grants.sh
#
# The approver name and reference say plainly that this is NOT an owner sign-off. Never
# run it against a real database: it refuses any database whose name does not start with
# "e2e_". The owner's permission matrix (RB-5) is unchanged; nothing here is a seed or a
# migration. Grants not listed stay PROPOSED and therefore do not count — the specs use one
# of them (stock_items.view on inventory_manager) as a canary proving the API is strict.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to a disposable e2e_* database}"
GO="${GO:-go}"
E2E_BIN_DIR="${E2E_BIN_DIR:-}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

db_name="${DATABASE_URL##*/}"
db_name="${db_name%%\?*}"
if [[ ! "$db_name" =~ ^e2e_[a-z0-9_]+$ ]]; then
  echo "✗ refusing database \"$db_name\": test-only approvals go only into disposable e2e_* databases" >&2
  exit 1
fi

cli() {
  local name="$1"; shift
  if [[ -n "$E2E_BIN_DIR" ]]; then
    [[ -x "$E2E_BIN_DIR/$name" ]] || { echo "✗ $E2E_BIN_DIR/$name missing: run make build-backend" >&2; exit 1; }
    "$E2E_BIN_DIR/$name" "$@"
  else
    "$GO" run "./cmd/$name" "$@"
  fi
}

export APP_ENV=development
approver="E2E TEST FIXTURE - not an owner sign-off"
ref="E2E-ONLY-$db_name"
approve() { cli access grant --role "$1" --permission "$2" --approved-by "$approver" --approval-ref "$ref" >/dev/null; }

echo "→ test-only APPROVED grants in $db_name (not an owner sign-off)"
# Importer and committer (e2e.catalogue): preview, commit, see the units and the ledger check.
for p in stock.import.preview stock.import.commit vehicle_units.view stock.reconciliation.view; do
  approve inventory_manager "$p"
done
# Second user (e2e.approver): records the physical-count approval only — no commit.
for p in stock.import.approve locations.all; do
  approve accountant "$p"
done
echo "✓ strict test grants recorded; start the API with RBAC_ALLOW_PROPOSED_GRANTS=false"
