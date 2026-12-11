-- A changed email address is no longer a verified one, whoever or whatever changed it.
CREATE OR REPLACE FUNCTION ffc_unverify_changed_email() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF lower(NEW.email) IS DISTINCT FROM lower(OLD.email) THEN NEW.email_verified := false; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
DROP TRIGGER IF EXISTS user_email_unverify ON "user";
--> statement-breakpoint
CREATE TRIGGER user_email_unverify BEFORE UPDATE OF email ON "user" FOR EACH ROW EXECUTE FUNCTION ffc_unverify_changed_email();
