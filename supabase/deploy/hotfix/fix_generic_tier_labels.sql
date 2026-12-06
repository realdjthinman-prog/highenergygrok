-- REVERSIBLE cleanup: 11 events from check_generic_tier_labels.sql, each compared to its flyer.
-- A label is kept only when that exact wording is printed; otherwise the name is cleared or the
-- tiers are rewritten to match the flyer. A flyer with no printed ticket price gets
-- ticket_pricing_tiers = null (never a made-up "General" / $0 / "Free"). Prices are never invented.
-- ticket_price / ticket_price_raw / the flyer are not touched.
--
-- 1) rows that will change are copied to he_private.ticket_tier_backup (batch 'generic-tier-labels-2026-12'),
-- 2) then those events are updated. Three events already match their flyer and are left alone.
-- Safe to run twice: already-fixed rows no longer differ from the target. Undo: hotfix/restore_generic_tier_labels.sql.
-- Paste in Supabase > SQL Editor > Run.
--
-- Expected result: one row  updated = 8, backed_up = 8, left_alone = 3, still_wrong = 0.
--   After a successful run, check_generic_tier_labels.sql still lists the 3 left-alone events
--   plus the 2 whose printed label is ADMISSION (cruise, cookout): 5 review rows, all printed on the flyer.
--   SLOW WHiNE becomes name "FREE RSVP" / price 0, so it drops off that review list.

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

-- Target tiers, by event id. Comments are what the flyer prints (read 2026-12-06 from the live flyer_url).
-- left alone (not in this list):
--   4d5627e0-3639-4ac5-b49d-69512fb09f0b  PURE VIBES Saturday          flyer "ADMISSION $20"          stored Admission / 20
--   381e5e8a-b6d3-4a82-846b-12abdbc8bdd0  THE ANNUAL LIBRA Bash        flyer "ADMISSION $20"          stored Admission / 20
--   c6dfb230-0be6-4e18-9e70-cf0bef9ba911  LABOR DAY ALL WHITE AFFAIR   flyer "ADMISSION: $20"         stored Admission / 20
with wanted as (
  select * from (values
    -- GOOD VYBZ ONLY OLD SKOOL VS NEW SKOOL: "ADM: $15 BEFORE MIDNIGHT". Stored General / 0.
    ('5c8d8c09-9926-486a-8f32-1b057f5f346d'::uuid, '[{"name":"ADM","price":15,"notes":"BEFORE MIDNIGHT"}]'::jsonb),
    -- TASTE THE ISLAND REGGAE NIGHTS: "NO COVER" (no dollar ticket price; food prices are menu items). Stored General / 0. Tiers null — do not invent Free.
    ('cf2867c2-b472-44cc-bf6a-577badcb4726'::uuid, null::jsonb),
    -- SLOW WHiNE: "FREE RSVP ON posh". Stored General / 0. Keep Free because the flyer says FREE; notes are the rest of the printed phrase. No ticket_url is stored; none is invented.
    ('63eae31e-f3e5-49b5-9276-8a21628e13fa'::uuid, '[{"name":"FREE RSVP","price":0,"notes":"ON posh"}]'::jsonb),
    -- 4TH ANNUAL OLDIES but Goodies CRUISE: "ADMISSION: $65 INCLUDES A CARIBBEAN AND AMERICAN BUFFET". Stored General / 0.
    ('8230059b-a58e-42f2-8706-63678b53dd77'::uuid, '[{"name":"ADMISSION","price":65,"notes":"INCLUDES A CARIBBEAN AND AMERICAN BUFFET"}]'::jsonb),
    -- Shabba & Tany BIRTHDAY COOKOUT BASH: "ADMISSION FREE". Stored General / 0. Price 0 because the flyer prints FREE.
    ('914dbef8-e753-4f73-9e26-135fa23a50d4'::uuid, '[{"name":"ADMISSION","price":0}]'::jsonb),
    -- Tropical Friday: "COVER CHARGE $10 AFTER 10PM". Stored General / 0. No before-10 price is printed.
    ('42c47c59-b091-48fa-a516-b32a100fdeec'::uuid, '[{"name":"COVER CHARGE","price":10,"notes":"AFTER 10PM"}]'::jsonb),
    -- The Summer Link Up: "$20 COVER". Stored General / 0.
    ('ecff12bb-4cef-4cc8-ae0e-b2d214d0450a'::uuid, '[{"name":"COVER","price":20}]'::jsonb),
    -- Black on Black All Black Edition: "ADM: $20". Stored General / 0.
    ('9110d92a-a236-475e-8470-900e1b0a7d94'::uuid, '[{"name":"ADM","price":20}]'::jsonb)
  ) as v(id, tiers)
),
left_alone as (
  select * from (values
    ('4d5627e0-3639-4ac5-b49d-69512fb09f0b'::uuid),
    ('381e5e8a-b6d3-4a82-846b-12abdbc8bdd0'::uuid),
    ('c6dfb230-0be6-4e18-9e70-cf0bef9ba911'::uuid)
  ) as v(id)
),
hits as (
  select e.id, e.ticket_pricing_tiers as t, w.tiers as new_tiers
    from public.events e
    join wanted w on w.id = e.id
   where e.ticket_pricing_tiers is distinct from w.tiers
),
saved as (
  insert into he_private.ticket_tier_backup (event_id, tiers, batch)
  select id, coalesce(t, 'null'::jsonb), 'generic-tier-labels-2026-12'
    from hits
  returning event_id
),
updated as (
  update public.events e
     set ticket_pricing_tiers = h.new_tiers
    from hits h
   where e.id = h.id
  returning e.id
)
select (select count(*) from updated) as updated,
       (select count(*) from saved) as backed_up,
       (select count(*) from public.events e join left_alone a on a.id = e.id) as left_alone,
       (select count(*) from public.events e join wanted w on w.id = e.id
         where e.ticket_pricing_tiers is distinct from w.tiers
           and not exists (select 1 from updated u where u.id = e.id)) as still_wrong;
