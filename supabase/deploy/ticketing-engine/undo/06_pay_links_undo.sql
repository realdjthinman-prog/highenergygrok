-- Undo 6/7 (run undo files newest first: 06, 05, 04, 03, 01). Removes the pay-link functions. Safe to re-run.
-- Data is kept: pay_links rows and their orders/seats stay until 01_seats_schema_undo.sql.
do $u$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('link_create', 'link_update', 'link_close', 'link_public', 'link_book', 'link_mine', 'link_payments', 'tkt_slugify') loop
    execute 'drop function ' || f;
  end loop;
end $u$;
