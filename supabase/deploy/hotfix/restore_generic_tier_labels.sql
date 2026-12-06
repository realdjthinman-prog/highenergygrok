-- Undo of hotfix/fix_generic_tier_labels.sql: puts the backed-up tiers back, but only on events whose
-- current tiers still equal what that fix wrote (an event that has since been given different tiers is
-- left alone). Marks the backup rows as restored. Safe to run twice.
-- Expected result: one row  restored = N (events put back), skipped = M (events that already changed again, left as they are).
--   Right after a successful fix of 8 events: restored = 8, skipped = 0.
--   If the fix has not been run: restored = 0, skipped = 0.

with wanted as (
  select * from (values
    ('5c8d8c09-9926-486a-8f32-1b057f5f346d'::uuid, '[{"name":"ADM","price":15,"notes":"BEFORE MIDNIGHT"}]'::jsonb),
    ('cf2867c2-b472-44cc-bf6a-577badcb4726'::uuid, null::jsonb),
    ('63eae31e-f3e5-49b5-9276-8a21628e13fa'::uuid, '[{"name":"FREE RSVP","price":0,"notes":"ON posh"}]'::jsonb),
    ('8230059b-a58e-42f2-8706-63678b53dd77'::uuid, '[{"name":"ADMISSION","price":65,"notes":"INCLUDES A CARIBBEAN AND AMERICAN BUFFET"}]'::jsonb),
    ('914dbef8-e753-4f73-9e26-135fa23a50d4'::uuid, '[{"name":"ADMISSION","price":0}]'::jsonb),
    ('42c47c59-b091-48fa-a516-b32a100fdeec'::uuid, '[{"name":"COVER CHARGE","price":10,"notes":"AFTER 10PM"}]'::jsonb),
    ('ecff12bb-4cef-4cc8-ae0e-b2d214d0450a'::uuid, '[{"name":"COVER","price":20}]'::jsonb),
    ('9110d92a-a236-475e-8470-900e1b0a7d94'::uuid, '[{"name":"ADM","price":20}]'::jsonb)
  ) as v(id, tiers)
),
todo as (
  select b.id as bid, b.event_id, b.tiers
    from he_private.ticket_tier_backup b
    join wanted w on w.id = b.event_id
    join public.events e on e.id = b.event_id
   where b.batch = 'generic-tier-labels-2026-12'
     and b.restored_at is null
     and e.ticket_pricing_tiers is not distinct from w.tiers
),
put as (
  update public.events e
     set ticket_pricing_tiers = t.tiers
    from todo t
   where e.id = t.event_id
  returning t.bid
),
mark as (
  update he_private.ticket_tier_backup b
     set restored_at = now()
    from put p
   where b.id = p.bid
  returning b.id
)
select (select count(*) from mark) as restored,
       (select count(*) from todo) - (select count(*) from put) as skipped;
