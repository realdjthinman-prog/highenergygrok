-- Undo of hotfix/clear_default_ga_tiers.sql: puts the backed-up tiers back, but only on events that still have NO tiers (an event that has
-- since been given real tiers is left alone). Marks the backup rows as restored. Safe to run twice.
-- Expected result: one row  restored = N (events put back), skipped = M (events that already have tiers again, left as they are).
--   Right after a clear of 0 events: restored = 0, skipped = 0.
with todo as (
  select b.id bid, b.event_id, b.tiers from he_private.ticket_tier_backup b where b.batch = 'default-ga-2026-12' and b.restored_at is null
), put as (
  update public.events e set ticket_pricing_tiers = t.tiers from todo t
   where e.id = t.event_id and (e.ticket_pricing_tiers is null or e.ticket_pricing_tiers = '[]'::jsonb) returning t.bid
), mark as (
  update he_private.ticket_tier_backup b set restored_at = now() from put p where b.id = p.bid returning b.id
)
select (select count(*) from mark) as restored, (select count(*) from todo) - (select count(*) from put) as skipped;
