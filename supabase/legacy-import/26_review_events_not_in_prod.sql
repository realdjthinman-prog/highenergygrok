-- READ-ONLY review list. One text column. Run AFTER 13b (and ideally after 15) of the production import.
-- Lists live events that came from the old DEVELOPMENT dump (legacy_id set) but are NOT in the production export: no production row with the
-- same id, and none with the same date + title start. They were probably test/duplicate rows that the original site never showed.
-- Nothing is changed. Decide per row later (hide or delete); until then they stay as they are.
with prod as (
  select r.data->>'id' as id, left(r.data->>'date', 10) as d, left(regexp_replace(lower(coalesce(r.data->>'title', '')), '[^a-z0-9]', '', 'g'), 12) as tk
    from legacy.raw r where r.tbl = 'events'
  union all
  select s.legacy_id, left(s.event_date, 10), left(regexp_replace(lower(coalesce(s.title, '')), '[^a-z0-9]', '', 'g'), 12) from legacy.skipped_events s
), gone as (
  select e.id, e.title, e.event_date, e.is_hidden, e.main_page_status, e.legacy_id
    from public.events e
   where e.legacy_id is not null and e.legacy_id !~ '^event_media:'
     and not exists (select 1 from prod p where p.id = e.legacy_id)
     and not exists (select 1 from prod p where p.d = left(e.event_date::text, 10) and p.tk = left(regexp_replace(lower(coalesce(e.title, '')), '[^a-z0-9]', '', 'g'), 12))
     and not exists (select 1 from public.removed_event_copies x where x.legacy_id = e.legacy_id)
)
select 'live events not in production: ' || count(*) || ' (visible in the feed: ' || count(*) filter (where not coalesce(is_hidden, false) and main_page_status::text = 'approved') || ')'
  || E'\n' || coalesce(string_agg(left(event_date::text, 10) || ' ' || left(coalesce(title, ''), 40) || case when is_hidden then ' [hidden]' else '' end || ' (' || left(legacy_id, 8) || ')', E'\n' order by event_date), '') as review_not_in_prod
from gone;
