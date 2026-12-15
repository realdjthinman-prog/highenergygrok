-- Birthday packages: read-only check. Before applying it answers CHECK|f|...; after it must say ok|t|t|t|t|t|t|t|0
select case when c.cols = 27 and c.fns = 20 and c.trg = 2 and c.up and c.rls and c.anon = 1 and c.fee0 then 'ok' else 'CHECK' end as result,
       c.cols = 27 as columns_ok, c.fns = 20 as functions_ok, c.trg = 2 as trigger_ok, c.up as uploads_table, c.rls as uploads_rls,
       c.anon = 1 as one_anon_function, c.fee0 as fee_default_zero, c.pkg_rows
  from (select
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'party_requests'
        and column_name in ('kind','tier_id','reservation_id','stage','paid_at','due_by','honoree_name','honoree_birthday','party_names','amount_cents','fee_cents','livemode','consent_at',
                            'photo_key','photo_thumb_key','photo_name','photo_mime','photo_bytes','photo_w','photo_h','photo_deleted_at','flyer_draft_url','flyer_by','flyer_sent_at','host_note','flyer_media_id','flyer_url'))::int as cols,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and proname in ('tkt_party_book','tkt_party_json','tkt_party_mine','tkt_party_event_list','tkt_party_get','tkt_party_flyer_send',
        'tkt_party_host_decide','tkt_party_cancel','tkt_party_label','tkt_party_extend_offer','tkt_party_claim_info','package_invite_preview','tkt_party_upload_note','tkt_party_sweep',
        'tkt_party_sweep_done','he_party_seat_status','he_party_seat_guard','he_business_days_before','he_business_days_after','he_party_cutoff'))::int as fns,
    (select count(*) from pg_trigger where tgname in ('he_party_seat_status', 'he_party_seat_guard') and not tgisinternal)::int as trg,
    to_regclass('public.party_uploads') is not null as up,
    coalesce((select relrowsecurity from pg_class where oid = to_regclass('public.party_uploads')), false) as rls,
    (select count(*) from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'tkt\_party\_%' or proname in ('package_invite_preview', 'he_party_seat_status', 'he_party_cutoff')) and has_function_privilege('anon', oid, 'execute'))::int as anon,
    coalesce((select column_default = '0' from information_schema.columns where table_schema = 'public' and table_name = 'party_requests' and column_name = 'fee_cents'), false) as fee0,
    case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'party_requests' and column_name = 'kind')
         then (xpath('/row/n/text()', query_to_xml('select count(*) as n from public.party_requests where kind = ''package''', false, true, '')))[1]::text::int else 0 end as pkg_rows) c;
