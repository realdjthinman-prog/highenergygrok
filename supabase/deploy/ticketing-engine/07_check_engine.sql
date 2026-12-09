-- Ticketing engine 7/7: one row. Expect: status ok, and t in every column.
--   seats_table / transfers / scans / pay_links   the tables exist with RLS on and nothing granted to anon / authenticated
--   backfilled    every event order has exactly party_size seats
--   functions     the engine and pay-link functions exist
--   locked        none of them is executable by anon / authenticated
--   legacy        the old functions still exist, the sync triggers are on, 'reserved' counts as live
--   editable      owners may edit reserve_pay_later; sell_tickets is still admin-only
with t as (
  select
    (select relrowsecurity from pg_class where oid = 'public.ticket_seats'::regclass)
      and not has_table_privilege('anon', 'public.ticket_seats', 'select') and not has_table_privilege('authenticated', 'public.ticket_seats', 'select') as seats_table,
    (select relrowsecurity from pg_class where oid = 'public.ticket_transfers'::regclass) and not has_table_privilege('authenticated', 'public.ticket_transfers', 'select') as transfers,
    (select relrowsecurity from pg_class where oid = 'public.ticket_scans'::regclass) and not has_table_privilege('authenticated', 'public.ticket_scans', 'select') as scans,
    (select relrowsecurity from pg_class where oid = 'public.pay_links'::regclass) and not has_table_privilege('anon', 'public.pay_links', 'select') as pay_links,
    not exists (select 1 from public.reservations r where r.kind = 'event' and r.party_size <> (select count(*) from public.ticket_seats s where s.order_id = r.id)) as backfilled,
    (select count(*) from unnest(array['tkt_book(uuid,uuid,text,jsonb,text,text,text,boolean)', 'tkt_pay_start(uuid,uuid[],text)', 'tkt_stripe_apply(text,text,text,text,uuid[],boolean,text,text)',
        'tkt_refund_apply(text,jsonb,text,integer,boolean)', 'tkt_scan_apply(uuid,text,uuid,uuid,text,bigint,text)', 'tkt_admit(uuid,uuid,uuid)', 'tkt_collect(uuid,uuid,uuid)',
        'tkt_transfer_offer(uuid,uuid,text)', 'tkt_claim(uuid,text,text,boolean)', 'tkt_view(text,uuid,text,boolean)', 'tkt_code_key(uuid,text,uuid[])', 'tkt_mine(uuid,text)',
        'tkt_guests(text,uuid,text)', 'link_create(uuid,text,text,integer,integer,integer,date,timestamp with time zone,boolean,text)', 'link_book(text,integer,text,text,text,uuid,text)',
        'link_payments(uuid)']) f where to_regprocedure('public.' || f) is not null) = 16 as functions,
    not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'tkt\_%' or p.proname in ('link_create', 'link_update', 'link_close', 'link_public', 'link_book', 'link_mine', 'link_payments', 'tkt_slugify'))
                 and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) as locked,
    to_regprocedure('public.rsvp_checkin(text,boolean)') is not null and to_regprocedure('public.rsvp_stripe_apply(text,text,uuid,text,text,integer,text,boolean,integer,boolean)') is not null
      and (select count(*) from pg_trigger where tgname in ('tkt_legacy_order_insert', 'tkt_legacy_order_update') and not tgisinternal) = 2
      and public.rsvp_live('reserved', null) as legacy,
    'reserve_pay_later' = any(public.he_editable_columns()) and not ('sell_tickets' = any(public.he_editable_columns())) as editable
)
select case when seats_table and transfers and scans and pay_links and backfilled and functions and locked and legacy and editable then 'ok' else 'CHECK' end as status, t.* from t;
