-- Undo 4/7. Run AFTER 05_legacy_wrappers_undo.sql. Removes the engine functions from 04. Safe to re-run.
-- Keeps 01's helpers (tkt_rand62, tkt_rand_bytes32, tkt_receipt_no, tkt_short_name, tkt_initials, tkt_event_ended, tkt_mint_legacy).
do $u$
declare f regprocedure;
begin
  if exists (select 1 from pg_trigger where tgname in ('tkt_legacy_order_insert', 'tkt_legacy_order_update') and not tgisinternal) then
    raise exception 'run 05_legacy_wrappers_undo.sql first';
  end if;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'tkt\_%'
             and p.proname not in ('tkt_rand62', 'tkt_rand_bytes32', 'tkt_receipt_no', 'tkt_short_name', 'tkt_initials', 'tkt_event_ended', 'tkt_mint_legacy') loop
    execute 'drop function ' || f;
  end loop;
end $u$;
-- v1.2 added four columns to ticket_scans (offline, manual, client_at, idem_key). They stay: harmless, and 01's undo drops the table.
