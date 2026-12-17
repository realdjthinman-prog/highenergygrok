-- Read-only check for supabase/deploy/ai-flyer/ai_flyer.sql. Every row should say ok = true.
select 'columns' as item, count(*) = 2 as ok, string_agg(column_name || ' ' || data_type || ' default ' || coalesce(column_default, 'null') || ' nullable ' || is_nullable, '; ') as detail
  from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name in ('flyer_is_ai', 'flyer_ai_source')
union all
select 'flyer_is_ai not null default false', bool_and(is_nullable = 'NO' and column_default = 'false'), null
  from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name = 'flyer_is_ai'
union all
select 'source check constraint', count(*) = 1, null from pg_constraint where conrelid = 'public.events'::regclass and conname = 'events_flyer_ai_source_check'
union all
select 'trigger', count(*) = 1, max(pg_get_triggerdef(t.oid)) from pg_trigger t where t.tgrelid = 'public.events'::regclass and t.tgname = 'he_events_flyer_ai' and not t.tgisinternal
union all
select 'browser can read (anon)', has_column_privilege('anon', 'public.events', 'flyer_is_ai', 'select') and has_column_privilege('anon', 'public.events', 'flyer_ai_source', 'select'), null
union all
select 'browser can read (authenticated)', has_column_privilege('authenticated', 'public.events', 'flyer_is_ai', 'select') and has_column_privilege('authenticated', 'public.events', 'flyer_ai_source', 'select'), null
union all
select 'browser cannot write', not has_column_privilege('authenticated', 'public.events', 'flyer_is_ai', 'update'), null
union all
select 'columns agree with primary_extracted', count(*) = 0, count(*) || ' rows differ'
  from public.events e where e.flyer_is_ai is distinct from coalesce(e.primary_extracted -> 'ai_flyer' ->> 'is_ai' = 'true', false)
union all
select 'tagged events', true, count(*) filter (where flyer_ai_source = 'generated') || ' generated, ' || count(*) filter (where flyer_ai_source = 'detected') || ' detected, of ' || count(*)
  from public.events;
