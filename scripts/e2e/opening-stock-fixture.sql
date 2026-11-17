-- Opening stock E2E catalogue fixture (placeholder data, DISPOSABLE DATABASE ONLY).
-- Mirrors the Go integration fixture (internal/modules/openingstock/preview_integration_test.go):
-- one ACTIVE brand/model/variant (E2E_OS_BRAND/MODEL/VARIANT) and one brand pending
-- verification (E2E_OS_PENDING_*). Not client data; never apply to a real database.
DO $$
DECLARE ap uuid; b uuid; m uuid; p uuid; pm uuid;
BEGIN
  SELECT id INTO ap FROM users WHERE username = 'e2e.catviewer';
  IF ap IS NULL THEN RAISE EXCEPTION 'user e2e.catviewer missing: run scripts/e2e/setup-ci-database.sh'; END IF;
  INSERT INTO brands (name, slug, lifecycle_status, authorisation_status, manufacturer_legal_name, authorisation_reference, verified_by, verified_at)
    VALUES ('E2E OS Brand', 'e2e-os-brand', 'ACTIVE', 'AUTHORISED', 'Example Manufacturer', 'TEST-AUTH', ap, now()) RETURNING id INTO b;
  INSERT INTO models (brand_id, name, internal_code, lifecycle_status, confidence, source_url, source_date, verified_by, verified_at)
    VALUES (b, 'E2E OS Model', 'E2EOSM', 'ACTIVE', 'SUPPLIER_CONFIRMED', 'https://example.com/m', current_date, ap, now()) RETURNING id INTO m;
  INSERT INTO variants (brand_id, model_id, name, variant_code, lifecycle_status, confidence, source_url, source_date, verified_by, verified_at)
    VALUES (b, m, 'E2E OS Variant', 'STD', 'ACTIVE', 'SUPPLIER_CONFIRMED', 'https://example.com/v', current_date, ap, now());
  INSERT INTO brands (name, slug) VALUES ('E2E Pending Brand', 'e2e-pending-brand') RETURNING id INTO p;
  INSERT INTO models (brand_id, name, internal_code) VALUES (p, 'E2E Pending Model', 'E2EPM') RETURNING id INTO pm;
  INSERT INTO variants (brand_id, model_id, name, variant_code) VALUES (p, pm, 'E2E Pending Variant', 'STD');
END $$;
