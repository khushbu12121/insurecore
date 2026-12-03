-- Audit log is append-only: block UPDATE and DELETE at the database level.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
--> statement-breakpoint
-- Business-rule constraints the ORM cannot express.
ALTER TABLE products ADD CONSTRAINT products_sum_range_chk CHECK (min_sum_insured > 0 AND max_sum_insured >= min_sum_insured);
--> statement-breakpoint
ALTER TABLE policies ADD CONSTRAINT policies_dates_chk CHECK (expiry_date > effective_date);
--> statement-breakpoint
ALTER TABLE policies ADD CONSTRAINT policies_amounts_chk CHECK (premium >= 0 AND sum_insured > 0 AND deductible >= 0);
--> statement-breakpoint
ALTER TABLE claims ADD CONSTRAINT claims_amount_chk CHECK (claimed_amount > 0 AND (approved_amount IS NULL OR approved_amount >= 0));
--> statement-breakpoint
ALTER TABLE payments ADD CONSTRAINT payments_amount_chk CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE quotes ADD CONSTRAINT quotes_amounts_chk CHECK (premium >= 0 AND sum_insured > 0);
