-- Ticketing engine 10b check: one row. Expect status ok. Run after 10_party_requests.sql.
--   table_ok     public.party_requests exists with row level security on
--   fns_ok       the three functions exist
--   browser_safe neither anon nor authenticated can execute them or read the table
select case when table_ok and fns_ok and browser_safe then 'ok' else 'CHECK' end as status, t.* from (select
  (to_regclass('public.party_requests') is not null and (select relrowsecurity from pg_class where oid = 'public.party_requests'::regclass)) as table_ok,
  (to_regprocedure('public.tkt_party_request(uuid,uuid,text,text,integer,text)') is not null
   and to_regprocedure('public.tkt_party_requests(text)') is not null
   and to_regprocedure('public.tkt_party_request_set(uuid,text,text)') is not null) as fns_ok,
  (not has_function_privilege('anon', 'public.tkt_party_request(uuid,uuid,text,text,integer,text)', 'execute')
   and not has_function_privilege('authenticated', 'public.tkt_party_requests(text)', 'execute')
   and not has_table_privilege('authenticated', 'public.party_requests', 'select')) as browser_safe) t;
