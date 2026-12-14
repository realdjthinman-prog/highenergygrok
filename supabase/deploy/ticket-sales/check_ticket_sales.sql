-- Read-only check after ticket_sales_summary.sql. Expect: fns_2 2, anon_cannot_execute t, authenticated_can_execute t, both_security_definer t.
select
  (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('admin_ticket_sales_summary', 'admin_ticket_sales_top_events')) as fns_2,
  not has_function_privilege('anon', 'public.admin_ticket_sales_summary(int)', 'execute')
    and not has_function_privilege('anon', 'public.admin_ticket_sales_top_events(int,int)', 'execute') as anon_cannot_execute,
  has_function_privilege('authenticated', 'public.admin_ticket_sales_summary(int)', 'execute')
    and has_function_privilege('authenticated', 'public.admin_ticket_sales_top_events(int,int)', 'execute') as authenticated_can_execute,
  (select bool_and(prosecdef) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('admin_ticket_sales_summary', 'admin_ticket_sales_top_events')) as both_security_definer;
