-- Verification checks for creator_flyer_flow.sql (read-only)
select column_name, is_nullable, data_type
from information_schema.columns
where table_schema = 'public' and table_name = 'events'
  and column_name in ('title', 'event_date', 'venue', 'motion_plan')
order by column_name;

select tgname, tgenabled
from pg_trigger
where tgrelid = 'public.events'::regclass and tgname = 'he_events_creator_flow';

select main_page_status, count(*)
from public.events
group by 1
order by 1;
