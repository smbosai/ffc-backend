-- The audit log can only be added to. Uses ffc_insert_only() from the migration before this one.
create trigger audit_events_insert_only before update or delete on audit_events for each row execute function ffc_insert_only();
--> statement-breakpoint
create trigger audit_events_no_truncate before truncate on audit_events for each statement execute function ffc_insert_only();
--> statement-breakpoint
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'ffc_app') then
    revoke update, delete, truncate on audit_events from ffc_app;
  end if;
end $$;
