-- A charge keeps what it says: no delete (except the maintenance role, for retention), and no change to its id, or to who, what
-- or how much. At merge time this goes into a custom migration after the charges table.
CREATE OR REPLACE FUNCTION ffc_charge_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'ffc_maintenance' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' AND (NEW.id, NEW.attorney_id, NEW.referral_id, NEW.lead_id, NEW.type, NEW.adjusts, NEW.amount_cents, NEW.terms_version, NEW.at, NEW.policy)
     IS NOT DISTINCT FROM (OLD.id, OLD.attorney_id, OLD.referral_id, OLD.lead_id, OLD.type, OLD.adjusts, OLD.amount_cents, OLD.terms_version, OLD.at, OLD.policy)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'charges are never deleted or rewritten';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS charges_guard ON charges;
--> statement-breakpoint
CREATE TRIGGER charges_guard BEFORE UPDATE OR DELETE ON charges FOR EACH ROW EXECUTE FUNCTION ffc_charge_guard();
--> statement-breakpoint
DROP TRIGGER IF EXISTS charges_no_truncate ON charges;
--> statement-breakpoint
CREATE TRIGGER charges_no_truncate BEFORE TRUNCATE ON charges FOR EACH STATEMENT EXECUTE FUNCTION ffc_charge_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ffc_invoice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'ffc_maintenance' THEN RETURN OLD; END IF;
  IF TG_OP = 'UPDATE' THEN
    -- Credit notes are only ever added. Which later invoice used one (appliedTo) is the only thing that may change.
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(OLD.credit_notes) WITH ORDINALITY AS o(note, n)
               WHERE (NEW.credit_notes -> (o.n::int - 1)) - 'appliedTo' IS DISTINCT FROM o.note - 'appliedTo')
    THEN RAISE EXCEPTION 'an issued credit note is never changed or removed'; END IF;
    -- draft -> issued or void; issued -> paid or void; paid and void stay.
    IF NEW.status <> OLD.status AND NOT ((OLD.status = 'draft' AND NEW.status IN ('issued', 'void')) OR (OLD.status = 'issued' AND NEW.status IN ('paid', 'void')))
    THEN RAISE EXCEPTION 'an invoice cannot go from % to %', OLD.status, NEW.status; END IF;
    IF NEW.paid_at IS DISTINCT FROM OLD.paid_at AND NOT (OLD.status = 'issued' AND NEW.status = 'paid')
    THEN RAISE EXCEPTION 'the paid date is set only when an invoice is paid'; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.id = OLD.id AND (OLD.number = '' OR (NEW.id, NEW.attorney_id, NEW.firm, NEW.period, NEW.number, NEW.lines, NEW.due_on, NEW.issued_at, NEW.created_at)
     IS NOT DISTINCT FROM (OLD.id, OLD.attorney_id, OLD.firm, OLD.period, OLD.number, OLD.lines, OLD.due_on, OLD.issued_at, OLD.created_at))
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'an issued invoice is never edited, and no invoice is deleted';
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS invoices_guard ON invoices;
--> statement-breakpoint
CREATE TRIGGER invoices_guard BEFORE UPDATE OR DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION ffc_invoice_guard();
--> statement-breakpoint
DROP TRIGGER IF EXISTS invoices_no_truncate ON invoices;
--> statement-breakpoint
CREATE TRIGGER invoices_no_truncate BEFORE TRUNCATE ON invoices FOR EACH STATEMENT EXECUTE FUNCTION ffc_invoice_guard();
