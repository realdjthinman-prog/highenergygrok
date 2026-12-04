-- WHY: the old site's hourly "recurring events" worker kept topping each series up with 8 future copies (and for monthly
-- series with no weekday/ordinal it repeats the same day-of-month, so the copies land on random weekdays). The user's rule:
-- an auto-generated series is never kept. These 6 groups were verified from the backup: every copy has parent_event_id set,
-- was created by the worker (created_at climbing from 2026-05-05) and reuses its parent's single flyer.
-- REMOVED: every copy (past and future), and the 5 hidden seed parents (file-name / duplicate titles).
-- KEPT: all standalone events (the real Afro Plus Dancehall nights, Tracey's birthday ...), and the 2022-09-01 'AFRO + DANCE HALL'
--       row (Thursday, parent_event_id empty, the original first night): it becomes a normal standalone event (not hidden, not recurring).
-- GUARD: a copy whose flyer file differs from its parent's flyer is treated as a real night: it is KEPT and listed as 'flagged'.
-- Read-only. One text column. Shows exactly what remove_generated_copies.sql WOULD do. Changes nothing.
with s(parent_legacy_id, group_id, label, remove_parent) as (values
  ('a602b4f7-c275-4c26-8c12-006d32450e98', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'Afro Plus Dancehall (monthly copies on the 2nd)', true),
  ('4ec69ff4-7100-4d8a-adce-7971017cb6d6', 'bb895ec6-23a6-40ae-b360-843b722dea41', '"9d2d78e0 6564 ..." file-name title (monthly)', true),
  ('12c5d699-a4c7-4ea6-ac30-19697ead7188', '513469fe-f30c-4909-8ad6-8c34dbec91ce', '"img 1845" (monthly)', true),
  ('4f20196d-f1f8-4a41-95c8-edca770190a2', '869e0697-e2c4-4eb7-acb8-743508a242a3', '"2e9ab6c4 f768 ..." file-name title (weekly)', true),
  ('47fa2bb6-b2d0-4939-a02f-1e0405d017b1', '223622b5-e911-4c06-bc26-e1825af8b00c', 'Tropical Friday (weekly)', true),
  ('219bba3c-6bb3-4c2f-b829-477fec4ad1bc', '214afb54-0350-4960-a343-c330cb402a84', 'AFRO + DANCE HALL (weekly) - the 2022-09-01 row is KEPT as a standalone event', false)
), par as (
  select s.*, p.id as pid, (p.event_date at time zone 'UTC')::date as pd, p.is_hidden, p.is_recurring,
         regexp_replace(lower(regexp_replace(coalesce(p.flyer_url, ''), '^.*/', '')), '^[0-9]{10,}-', '') as pflyer
  from s left join public.events p on p.legacy_id = s.parent_legacy_id
), kids as (
  select par.label, e.id, (e.event_date at time zone 'UTC')::date as d,
         (regexp_replace(lower(regexp_replace(coalesce(e.flyer_url, ''), '^.*/', '')), '^[0-9]{10,}-', '') is distinct from par.pflyer and par.pflyer <> '') as flagged
  from par join public.events e on e.parent_legacy_id = par.parent_legacy_id and e.recurring_group_id = par.group_id
   and e.legacy_id is distinct from par.parent_legacy_id
), agg as (
  select label, count(*) filter (where not flagged) n, count(*) filter (where flagged) nflag,
         min(d) filter (where not flagged) first_d, max(d) filter (where not flagged) last_d,
         count(*) filter (where not flagged and d >= (timezone('America/Detroit', now()))::date) fut,
         (select count(*) from public.event_people ep where ep.event_id::text in (select id::text from kids k2 where k2.label = kids.label and not k2.flagged)) people,
         (select count(*) from public.event_media em where em.event_id::text in (select id::text from kids k2 where k2.label = kids.label and not k2.flagged)) media,
         (select count(*) from public.flyer_history fh where fh.event_id::text in (select id::text from kids k2 where k2.label = kids.label and not k2.flagged)) fh
  from kids group by label
), lines as (
  select par.label,
    par.label || ': ' ||
    case when par.pid is null then 'seed parent NOT FOUND (a re-run, or already removed)'
         when par.remove_parent then 'REMOVE seed parent (' || par.pd || ' ' || to_char(par.pd, 'Dy') || case when par.is_hidden then ', hidden' else '' end || ')'
         else 'KEEP seed parent ' || par.pd || ' (' || to_char(par.pd, 'Dy') || ') as a standalone event (not recurring, not hidden)' end
    || '; REMOVE ' || coalesce(a.n, 0) || ' copies'
    || case when a.n > 0 then ' (' || a.first_d || ' ' || to_char(a.first_d, 'Dy') || ' to ' || a.last_d || ' ' || to_char(a.last_d, 'Dy') || ', ' || a.fut || ' still in the future)' else '' end
    || case when a.nflag > 0 then '; FLAGGED, kept because the flyer differs from the parent: ' || a.nflag else '' end
    || '; rows hanging off the copies: ' || coalesce(a.people, 0) || ' event_people, ' || coalesce(a.media, 0) || ' event_media, ' || coalesce(a.fh, 0) || ' flyer_history' as line
  from par left join agg a on a.label = par.label
)
select (select string_agg(line, E'\n' order by label) from lines)
  || E'\nTOTAL to remove: ' || ((select count(*) from kids where not flagged) + (select count(*) from par where pid is not null and remove_parent))
  || ' rows = ' || (select count(*) from kids where not flagged) || ' copies + ' || (select count(*) from par where pid is not null and remove_parent)
  || ' seed parents (copied to public.removed_event_copies first; undo with restore_generated_copies.sql)'
  || E'\nStandalone events untouched (no recurring_group_id): ' || (select count(*) from public.events where recurring_group_id is null) as preview;
