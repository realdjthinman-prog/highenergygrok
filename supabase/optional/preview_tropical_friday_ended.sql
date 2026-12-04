-- Read-only. One text column. Shows exactly what tropical_friday_ended.sql WOULD do. Changes nothing.
-- Only run this if Tropical Friday is NOT still a running weekly party. If it is still running, run nothing:
-- its dates are on the correct weekday (Fridays) and the feed already shows it as one card.
-- KEPT: the original parent row (hidden; now flagged is_discontinued so the old site cannot regenerate it) and every
-- past Tropical Friday date (history). Tonight's row stays until it is over.
with s(parent_legacy_id, group_id, label) as (values
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', 'Tropical Friday (weekly, Fridays 22:00)')
), tgt as (
  select s.label, s.parent_legacy_id, e.id, (e.event_date at time zone 'UTC')::date as d
  from s join public.events e
    on e.parent_legacy_id = s.parent_legacy_id and e.recurring_group_id = s.group_id
   and e.legacy_id is distinct from s.parent_legacy_id
  where (e.event_date at time zone 'UTC')::date > (timezone('America/Detroit', now()))::date
), par as (
  select s.label, s.parent_legacy_id, p.id, (p.event_date at time zone 'UTC')::date as d, p.is_hidden, p.is_discontinued
  from s left join public.events p on p.legacy_id = s.parent_legacy_id
), lines as (
  select s.label,
    case when par.id is null then 'PARENT ROW NOT FOUND (nothing will be changed for this series)'
         else 'KEEP original ' || par.d || ' (' || to_char(par.d, 'Dy') || ')' || case when par.is_hidden then ', hidden' else '' end
              || ' and flag it discontinued' end
    || '; REMOVE ' || coalesce(t.n, 0) || ' copies'
    || case when t.n > 0 then ' (' || t.first_d || ' ' || to_char(t.first_d, 'Dy') || ' to ' || t.last_d || ' ' || to_char(t.last_d, 'Dy')
         || ', ' || t.future_n || ' of them still in the future)' else '' end
    || '; their rows: ' || coalesce(t.people, 0) || ' event_people, ' || coalesce(t.media, 0) || ' event_media, '
    || coalesce(t.fh, 0) || ' flyer_history (all archived first; flyer history is re-pointed to the original)' as line
  from s left join par on par.parent_legacy_id = s.parent_legacy_id
  left join (
    select tgt.label, count(*) n, min(d) first_d, max(d) last_d,
           count(*) filter (where d >= (timezone('America/Detroit', now()))::date) future_n,
           (select count(*) from public.event_people ep where ep.event_id::text in (select id::text from tgt x where x.label = tgt.label)) people,
           (select count(*) from public.event_media em where em.event_id::text in (select id::text from tgt x where x.label = tgt.label)) media,
           (select count(*) from public.flyer_history fh where fh.event_id::text in (select id::text from tgt x where x.label = tgt.label)) fh
    from tgt group by tgt.label
  ) t on t.label = s.label
)
select 'Will remove the FUTURE Tropical Friday dates (from tomorrow, Detroit time). Nothing else changes.' || E'\n' || string_agg(label || ': ' || line, E'\n' order by label)
       || E'\nTOTAL to remove: ' || (select count(*) from tgt) || ' rows (copied to public.removed_event_copies first, so it can be undone with restore_tropical_friday.sql)'
       || E'\nUntouched: every standalone event, including the real Afro Plus Dancehall first-Thursday events: '
       || (select count(*) from public.events where recurring_group_id is null and title ilike '%afro%') || ' standalone events with "afro" in the title.' as preview
from lines;
