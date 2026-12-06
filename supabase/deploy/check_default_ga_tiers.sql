-- READ ONLY. Lists events whose ONLY ticket tier is exactly "General Admission" / price 0 / quantity 100: the default tier that
-- Create Event used to add when the flyer printed no prices (src/pages/CreateEvent.jsx useState default + analyse-flyer's
-- "price ?? 0, quantity ?? 100"). Paste in Supabase > SQL Editor > Run.
--
-- How tiers are stored: ONE jsonb column, public.events.ticket_pricing_tiers (an array of {name|label, price, quantity, ...}); there is no
-- ticket_tiers table. The old site wrote the key "label", Create Event wrote "name": both are checked.
--
-- Result: one row per affected event: id, title, event_date, owner_id, created_at, inserted_via, tiers.
--   Expected on the live database checked 2026-12-05 19:30 (America/Detroit): 0 rows (none of the 301 events has this tier; the
--     leak only starts with events posted through Create Event / an updated flyer after the release).
--   If rows appear: each is an event whose price list is the made-up default. Run hotfix/clear_default_ga_tiers.sql to clear them
--     (backed up first; hotfix/restore_default_ga_tiers.sql puts them back).
--   A real "General Admission" tier with a real price, or one with quantity <> 100, is NOT listed and never touched.
select e.id, e.title, e.event_date, e.owner_id, e.created_at, e.inserted_via, e.ticket_pricing_tiers as tiers
  from public.events e
 where jsonb_typeof(e.ticket_pricing_tiers) = 'array'
   and jsonb_array_length(e.ticket_pricing_tiers) = 1
   and lower(btrim(coalesce(e.ticket_pricing_tiers->0->>'name', e.ticket_pricing_tiers->0->>'label', ''))) = 'general admission'
   and coalesce(nullif(e.ticket_pricing_tiers->0->>'price', '')::numeric, -1) = 0
   and coalesce(nullif(e.ticket_pricing_tiers->0->>'quantity', '')::numeric, -1) = 100
 order by e.created_at desc;

-- FYI (second query; run it on its own): events that SHOW "Free" before this fix without the flyer saying so. The old card showed Free for a
-- bare ticket_price of 0 (the old site's default for "no price") and for a tier whose price is null. Now they show nothing.
-- Expected 2026-12-05: about 43 rows with no tiers, ticket_price 0 and no ticket_price_raw. They stay in the data; only the label changes.
-- To see which really are free, compare with the flyer; to keep "Free" for one, set its ticket_price_raw to the printed text, e.g. 'FREE'.
-- select e.id, e.title, e.event_date, e.ticket_price, e.ticket_price_raw, e.ticket_pricing_tiers
--   from public.events e
--  where coalesce(jsonb_array_length(case when jsonb_typeof(e.ticket_pricing_tiers) = 'array' then e.ticket_pricing_tiers end), 0) = 0
--    and e.ticket_price = 0 and coalesce(e.ticket_price_raw, '') !~* 'free'
--  order by e.event_date desc;
