-- Read-only. One text column. Shows exactly what remove_generated_copies.sql WOULD do. Changes nothing.
-- WHY: the old site's hourly "recurring events" worker kept topping each series up with 8 future copies. For monthly
-- series with no weekday/ordinal set it repeats the same day-of-month, so the copies land on random weekdays
-- (Afro Plus Dancehall is first Thursdays, but its copies fell on the 2nd: Sat, Tue, Tue, Fri, Sun, Wed, Fri, Mon...).
-- KEPT: each series' original (parent) row, which is already hidden, now also flagged is_discontinued. All real
-- standalone events (e.g. the real Afro Plus Dancehall first Thursdays) are not in a series and are never touched.
-- NOT touched: Tropical Friday (weekly, correct weekday). See tropical_friday_ended.sql, only if it has ended.
with s(parent_legacy_id, group_id, label) as (values
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'Afro Plus Dancehall (monthly)'),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', 'UUID-titled "9d2d78e0 6564 ..." (monthly)'),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '"img 1845" (monthly)'),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', 'UUID-titled "2e9ab6c4 f768 ..." (weekly)')
), tgt as (
  select s.label, s.parent_legacy_id, e.id, (e.event_date at time zone 'UTC')::date as d
  from s join public.events e
    on e.parent_legacy_id = s.parent_legacy_id and e.recurring_group_id = s.group_id
   and e.legacy_id is distinct from s.parent_legacy_id
  where true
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
select 'Will remove every auto-generated copy (past and future) of 4 recurring series. Nothing else changes.' || E'\n' || string_agg(label || ': ' || line, E'\n' order by label)
       || E'\nTOTAL to remove: ' || (select count(*) from tgt) || ' rows (copied to public.removed_event_copies first, so it can be undone with restore_generated_copies.sql)'
       || E'\nUntouched: every standalone event, including the real Afro Plus Dancehall first-Thursday events: '
       || (select count(*) from public.events where recurring_group_id is null and title ilike '%afro%') || ' standalone events with "afro" in the title.' as preview
from lines;
