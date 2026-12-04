-- REVIEW ONLY. Does not delete or hide anything unless you uncomment the optional block at the bottom.
-- Run after 15_load_legacy_events.sql (and after 16 if you want venue names).
--
-- Shared flyer files are almost always correct:
--   9 distinct flyer files are each used by more than one event (122 events in total).
--   6 of those 9 are recurring series (Tropical Friday, Afro Plus Dancehall, etc.) that share one flyer on purpose.
--   Do NOT "dedupe" those — collapsing them would drop future dates of a living series.
--
-- The other 3 groups look like Instagram-import duplicates (created minutes apart on 2026-06-19).
-- This script only ADDS an import_note 'possible_duplicate_event' and sets needs_review = true on those groups,
-- then prints a report. Look at the report before considering the optional hide/delete at the end.

begin;
set local search_path = public, extensions;

-- Flag non-recurring events that share a flyer_url with another imported event.
-- Recurring series (is_recurring or a recurring_group_id) are left alone.
update public.events e
   set needs_review = true,
       import_notes = case when 'possible_duplicate_event' = any (coalesce(e.import_notes, '{}'))
                           then e.import_notes
                           else array_append(coalesce(e.import_notes, '{}'), 'possible_duplicate_event') end
 where e.legacy_id is not null
   and e.flyer_url is not null
   and coalesce(e.is_recurring, false) = false
   and coalesce(e.recurring_group_id, '') = ''
   and exists (
         select 1 from public.events o
          where o.legacy_id is not null
            and o.id is distinct from e.id
            and o.flyer_url = e.flyer_url
            and coalesce(o.is_recurring, false) = false
            and coalesce(o.recurring_group_id, '') = ''
       );

commit;

-- Report: possible duplicate groups (non-recurring, shared flyer)
select e.flyer_url,
       count(*) as events_in_group,
       string_agg(e.legacy_id || ' | ' || coalesce(e.event_date::text,'?') || ' | ' || coalesce(e.venue,'') || ' | ' || e.title, E'\n' order by e.event_date, e.legacy_id) as rows
  from public.events e
 where e.legacy_id is not null
   and 'possible_duplicate_event' = any (e.import_notes)
 group by e.flyer_url
 order by 2 desc;

-- Recurring series that share a flyer (leave these alone; shown for context)
select flyer_url, count(*) as events, min(title) as title, min(recurring_group_id) as recurring_group_id
  from public.events
 where legacy_id is not null and flyer_url is not null
   and (is_recurring = true or coalesce(recurring_group_id,'') <> '')
 group by flyer_url
 having count(*) > 1
 order by 2 desc;

-- OPTIONAL, after you have reviewed the first report and decided which legacy_id values to retire.
-- Replace the example ids, then uncomment. Prefer hiding over deleting so the site can be undone.
--
-- begin;
-- update public.events set is_hidden = true,
--        import_notes = array_append(coalesce(import_notes,'{}'), 'hidden_as_duplicate')
--  where legacy_id in (
--    -- examples only; do not run as-is:
--    -- 'a2ab16ff-a8b1-4269-b4d0-aebb0998d3f1',  -- JERK X JOLLOF 2025-07-04 (same flyer as the 2026-07-04 row, created 15 min earlier)
--    -- '13c44e38-58e0-460b-9b1e-6107f8988d82',  -- THE LAGOS Party 2025-06-20 (same flyer as the 2026-06-20 row)
--    -- '05fb8468-9971-4b7a-9101-92e97f046105'   -- GOOD VYBZ 2026-06-27 at "15331 Fenkell St" (same flyer, date and time as the Club Caribbean row)
--  );
-- commit;
