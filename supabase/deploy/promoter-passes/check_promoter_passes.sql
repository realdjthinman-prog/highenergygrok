-- Promoter passes: read-only check. Before applying it answers CHECK|f|...; after it must say ok|t|t|t|t|t|t|t|t|0 (the last column counts passes made).
select case when c.tables = 4 and c.cols = 4 and c.fns = 34 and c.trg = 3 and c.issued and c.anon = 1 and c.rls and c.settings then 'ok' else 'CHECK' end as result,
       c.tables = 4 as tables_ok, c.cols = 4 as columns_ok, c.fns = 34 as functions_ok, c.trg = 3 as triggers_ok, c.issued as issued_status_allowed,
       c.anon = 1 as one_anon_function, c.rls as rls_on, c.settings as settings_row, c.pass_rows
  from (select
    (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relname in ('ticket_pass_settings', 'ticket_passes', 'ticket_pass_links', 'ticket_pass_events'))::int as tables,
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'ticket_seats' and column_name in ('pass_id', 'pass_link_id', 'pass_holder_id', 'pass_from'))::int as cols,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'tkt\_pass\_%' or proname like 'he\_pass\_%' or proname = 'pass_link_preview'))::int as fns,
    (select count(*) from pg_trigger where tgname in ('he_pass_seat_guard', 'he_pass_seat_events', 'he_pass_no_transfer') and not tgisinternal)::int as trg,
    coalesce((select pg_get_constraintdef(oid) like '%''issued''%' from pg_constraint where conname = 'ticket_seats_status_check' and conrelid = 'public.ticket_seats'::regclass), false) as issued,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'tkt\_pass\_%' or proname like 'he\_pass\_%' or proname = 'pass_link_preview') and has_function_privilege('anon', oid, 'execute'))::int as anon,
    (select count(*) = 4 and bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relname in ('ticket_pass_settings', 'ticket_passes', 'ticket_pass_links', 'ticket_pass_events')) as rls,
    case when to_regclass('public.ticket_pass_settings') is not null then (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.ticket_pass_settings', false, true, '')))[1]::text::int = 1 else false end as settings,
    case when to_regclass('public.ticket_passes') is not null then (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.ticket_passes', false, true, '')))[1]::text::int else 0 end as pass_rows) c;
