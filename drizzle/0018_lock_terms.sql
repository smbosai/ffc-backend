-- Terms versions and acceptances can only be added. Not expressible in the Drizzle schema: at merge time this goes into
-- a custom migration (drizzle-kit generate --custom). Tests apply it. Only the maintenance role may delete (retention).
create or replace function ffc_insert_only() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and current_user = 'ffc_maintenance' then return old; end if;
  raise exception '% is insert-only', tg_table_name;
end $$;
--> statement-breakpoint
create trigger firm_terms_insert_only before update or delete on firm_terms for each row execute function ffc_insert_only();
--> statement-breakpoint
create trigger firm_terms_no_truncate before truncate on firm_terms for each statement execute function ffc_insert_only();
--> statement-breakpoint
create trigger terms_acceptances_insert_only before update or delete on terms_acceptances for each row execute function ffc_insert_only();
--> statement-breakpoint
create trigger terms_acceptances_no_truncate before truncate on terms_acceptances for each statement execute function ffc_insert_only();
--> statement-breakpoint
-- Belt and braces: the app's role is not granted the right in the first place (default grants would give it).
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ffc_app') then
    revoke update, delete, truncate on firm_terms, terms_acceptances from ffc_app;
  end if;
end $$;
