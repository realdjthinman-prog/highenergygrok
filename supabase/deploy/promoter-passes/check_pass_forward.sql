-- After pass_forward.sql: expect ok | t | t | t | t | t   (before it: ok | f | f | f | f | f)
select 'ok',
  to_regprocedure('public.he_pass_seat_forwarded()') is not null,
  exists (select 1 from pg_trigger where tgname = 'he_pass_seat_forwarded' and not tgisinternal),
  pg_get_functiondef('public.he_pass_no_transfer()'::regprocedure) like '%original_holder_id%',
  pg_get_functiondef('public.tkt_transfer_offer(uuid,uuid,text)'::regprocedure) like '%s.pass_id is null%',
  pg_get_functiondef('public.tkt_seat_json(uuid,uuid,boolean)'::regprocedure) like '%original_holder_id%';
