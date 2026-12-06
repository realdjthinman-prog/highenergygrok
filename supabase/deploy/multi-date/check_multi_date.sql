-- READ-ONLY. After running the migration: expect  ok | t | t | t | t   (both columns, the validation trigger, the publish allowlist, edit list)
select 'ok' as status,
  (select count(*) = 2 from information_schema.columns where table_schema = 'public' and table_name = 'events' and column_name in ('end_date', 'event_dates')) as columns,
  exists (select 1 from pg_trigger where tgname = 'he_event_dates_check' and tgrelid = 'public.events'::regclass) as validation_trigger,
  coalesce((select bool_or(pg_get_functiondef(p.oid) like '%"event_dates":20000%')
              from pg_proc p join pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname in ('publish_event', 'publish_event_gated')), false) as publish_allows,
  public.he_editable_columns() @> array['end_date', 'event_dates'] as editable;
