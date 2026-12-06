-- READ ONLY. Lists events that have at least one ticket tier whose name (or legacy "label") is a generic title:
--   General Admission, GA, General, Admission, General Tier, General Entry, Entry, Ticket, Tickets,
--   Standard, or Standard Admission
-- (case-insensitive, trimmed). Paste in Supabase > SQL Editor > Run.
--
-- How tiers are stored: ONE jsonb column, public.events.ticket_pricing_tiers (an array of {name|label, price, quantity, ...});
-- there is no ticket_tiers table. The old site wrote the key "label", Create Event wrote "name": both are checked.
--
-- This is a REVIEW list, not an automatic cleanup. A flyer that really prints "GA" or "General Admission" will appear
-- here, and that label must be kept. Compare each row with the event's flyer; only the user can tell which labels are
-- printed. Do not delete or rewrite these rows from this file.
--
-- Result: one row per matching TIER (an event with two matching tiers appears twice).
-- Columns: id, title, event_date, owner_id, created_at, inserted_via, flyer_url, tier_name, tier_price, tier_quantity, tiers.
--   Expected: a result set in this shape, ordered by created_at desc. The live row count is unknown until you run it.
--   0 rows means no stored tier uses one of these names (either they were never saved, or they already have a non-generic
--   printed label or an empty name).
--   If rows appear: open the flyer and keep the row when the label is printed; only clear a name when the flyer has a
--   price with no label (set that tier's name/label to '').
select e.id,
       e.title,
       e.event_date,
       e.owner_id,
       e.created_at,
       e.inserted_via,
       e.flyer_url,
       btrim(coalesce(t.elem->>'name', t.elem->>'label', '')) as tier_name,
       t.elem->>'price' as tier_price,
       t.elem->>'quantity' as tier_quantity,
       e.ticket_pricing_tiers as tiers
  from public.events e
  cross join lateral jsonb_array_elements(e.ticket_pricing_tiers) as t(elem)
 where jsonb_typeof(e.ticket_pricing_tiers) = 'array'
   and lower(btrim(coalesce(t.elem->>'name', t.elem->>'label', ''))) in (
         'general admission',
         'ga',
         'general',
         'admission',
         'general tier',
         'general entry',
         'entry',
         'ticket',
         'tickets',
         'standard',
         'standard admission'
       )
 order by e.created_at desc, e.id, t.elem->>'name';
