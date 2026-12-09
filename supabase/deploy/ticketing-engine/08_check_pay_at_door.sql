-- Ticketing engine 8/8 check: one row. Expect: status ok, and t in every column. Run after 08_pay_at_door.sql (07_check_engine stays as it is).
--   pay_start     tkt_pay_start refuses an event seat whose event is not selling ("Pay at the door")
--   seat_json     tkt_seat_json has pay_at_door
--   seats_lookup  tkt_seats_lookup has pay_at_door
--   locked        none of the three is executable by anon / authenticated (same as 07)
with t as (
  select
    coalesce((select prosrc like '%not_payable: Pay at the door%' from pg_proc where oid = to_regprocedure('public.tkt_pay_start(uuid,uuid[],text)')), false) as pay_start,
    coalesce((select prosrc like '%''pay_at_door'', at_door%' from pg_proc where oid = to_regprocedure('public.tkt_seat_json(uuid,uuid,boolean)')), false) as seat_json,
    coalesce((select prosrc like '%''pay_at_door''%' from pg_proc where oid = to_regprocedure('public.tkt_seats_lookup(text,text,uuid[])')), false) as seats_lookup,
    not exists (select 1 from pg_proc p where p.oid in (to_regprocedure('public.tkt_pay_start(uuid,uuid[],text)'), to_regprocedure('public.tkt_seat_json(uuid,uuid,boolean)'),
                  to_regprocedure('public.tkt_seats_lookup(text,text,uuid[])')) and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) as locked
)
select case when pay_start and seat_json and seats_lookup and locked then 'ok' else 'CHECK' end as status, t.* from t;
