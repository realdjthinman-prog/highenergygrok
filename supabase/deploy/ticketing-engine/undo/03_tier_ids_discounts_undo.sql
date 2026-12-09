-- Undo 3/7. Run AFTER 04_engine_rpcs_undo.sql. Safe to re-run.
-- Puts back the tiers of every event 03 changed, but only where nobody edited them since (the value still equals what 03 wrote).
-- Events edited since keep their current tiers (the extra "id" keys are harmless to the old site); the count is shown.
do $u$
declare n integer; kept integer;
begin
  if to_regclass('public.ticket_tier_id_backfill') is null then return; end if;
  update public.events e set ticket_pricing_tiers = b.before from public.ticket_tier_id_backfill b
   where b.event_id = e.id and e.ticket_pricing_tiers = b.after;
  get diagnostics n = row_count;
  select count(*) into kept from public.ticket_tier_id_backfill b join public.events e on e.id = b.event_id where e.ticket_pricing_tiers is distinct from b.before;
  raise notice 'tier ids undone on % events; % edited since and left as they are', n, kept;
  drop table public.ticket_tier_id_backfill;
end $u$;
