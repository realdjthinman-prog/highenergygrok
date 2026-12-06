-- REVERSIBLE cleanup: events whose only tier is the made-up default "General Admission" / 0 / 100 get NO tiers (ticket_pricing_tiers = null).
-- 1) the affected rows are copied to he_private.ticket_tier_backup (id, tiers, time, batch), 2) then cleared. Nothing else is touched
-- (not ticket_price, not the flyer). Run check_default_ga_tiers.sql first to see the list. Safe to run twice: rows already backed up and
-- cleared no longer match. Undo: hotfix/restore_default_ga_tiers.sql. Paste in Supabase > SQL Editor > Run.
--
-- Expected result: one row  cleared = N (the number of rows check_default_ga_tiers.sql listed), backed_up = N, still_matching = 0.
--   On the live database as of 2026-12-05 19:30: cleared = 0, backed_up = 0 (nothing to clear). Running it again: 0 / 0 / 0.
create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;
create table if not exists he_private.ticket_tier_backup (
  id           bigint generated always as identity primary key,
  event_id     uuid not null,
  tiers        jsonb not null,
  batch        text not null,
  backed_up_at timestamptz not null default now(),
  restored_at  timestamptz
);
alter table he_private.ticket_tier_backup enable row level security;
revoke all on he_private.ticket_tier_backup from public, anon, authenticated;

with hits as (
  select e.id, e.ticket_pricing_tiers t
    from public.events e
   where jsonb_typeof(e.ticket_pricing_tiers) = 'array'
     and jsonb_array_length(e.ticket_pricing_tiers) = 1
     and lower(btrim(coalesce(e.ticket_pricing_tiers->0->>'name', e.ticket_pricing_tiers->0->>'label', ''))) = 'general admission'
     and coalesce(nullif(e.ticket_pricing_tiers->0->>'price', '')::numeric, -1) = 0
     and coalesce(nullif(e.ticket_pricing_tiers->0->>'quantity', '')::numeric, -1) = 100
), saved as (
  insert into he_private.ticket_tier_backup (event_id, tiers, batch) select id, t, 'default-ga-2026-12' from hits returning event_id
), cleared as (
  update public.events e set ticket_pricing_tiers = null from saved s where e.id = s.event_id returning e.id
)
select (select count(*) from cleared) as cleared,
       (select count(*) from saved) as backed_up,
       (select count(*) from public.events e
         where jsonb_typeof(e.ticket_pricing_tiers) = 'array' and jsonb_array_length(e.ticket_pricing_tiers) = 1
           and lower(btrim(coalesce(e.ticket_pricing_tiers->0->>'name', e.ticket_pricing_tiers->0->>'label', ''))) = 'general admission'
           and coalesce(nullif(e.ticket_pricing_tiers->0->>'price', '')::numeric, -1) = 0
           and coalesce(nullif(e.ticket_pricing_tiers->0->>'quantity', '')::numeric, -1) = 100
           and not exists (select 1 from cleared c where c.id = e.id)) as still_matching;
