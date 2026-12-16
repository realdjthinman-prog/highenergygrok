-- Oversell check: one row. Expect status ok and t in every column after oversell.sql (CHECK with f after the undo; rest_public stays t).
--   total_private    anon and authenticated can't read events.rsvp_capacity
--   rest_public      anon can still read the other public columns (id, title)
--   book_oversell    tkt_book accepts an order when at least one is left (taken >= capacity / used >= lim), no "Pick fewer" any more
--   rsvp_oversell    rsvp_book the same
--   trigger_flag     the seat trigger knows the he.tkt_oversell flag and keeps the strict rule for every other writer
with t as (
  select
    not has_column_privilege('anon', 'public.events', 'rsvp_capacity', 'select') and not has_column_privilege('authenticated', 'public.events', 'rsvp_capacity', 'select') as total_private,
    has_column_privilege('anon', 'public.events', 'id', 'select') and has_column_privilege('anon', 'public.events', 'title', 'select') as rest_public,
    coalesce((select position('taken >= e.rsvp_capacity' in prosrc) > 0 and position('used >= lim' in prosrc) > 0 and position('Pick fewer' in prosrc) = 0 and position('he.tkt_oversell' in prosrc) > 0
       from pg_proc where oid = to_regprocedure('public.tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)')), false) as book_oversell,
    coalesce((select position('taken >= e.rsvp_capacity' in prosrc) > 0 and position('Pick fewer' in prosrc) = 0 and position('he.tkt_oversell' in prosrc) > 0
       from pg_proc where oid = to_regprocedure('public.rsvp_book(uuid,text,text,integer,uuid,text,boolean)')), false) as rsvp_oversell,
    coalesce((select position('he.tkt_oversell' in prosrc) > 0 and position('used + 1 > lim' in prosrc) > 0 from pg_proc where oid = to_regprocedure('public.tkt_seats_tier_quantity()')), false) as trigger_flag
)
select case when total_private and rest_public and book_oversell and rsvp_oversell and trigger_flag then 'ok' else 'CHECK' end as status, t.* from t;
