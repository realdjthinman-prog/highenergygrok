-- Read-only check for cancel-and-remove passes. Before: CHECK|f|f|f|f|f|f|f. After apply: ok|t|t|t|t|t|t|t.
select case when cols = 2 and idx and j and g and l and i and c and m then 'ok' else 'CHECK' end
       || '|' || (cols = 2) || '|' || idx || '|' || j || '|' || g || '|' || l || '|' || i || '|' || c || '|' || m as check
  from (select
    (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'ticket_passes' and column_name in ('cancelled_at', 'cancelled_by')) as cols,
    to_regclass('public.ticket_passes_cancelled_idx') is not null as idx,
    coalesce(pg_get_functiondef(to_regprocedure('public.he_pass_json(public.ticket_passes, boolean)')) like '%cancelled_at%', false) as j,
    coalesce(pg_get_functiondef(to_regprocedure('public.tkt_pass_giveaway(uuid)')) like '%cancelled_at%', false) as g,
    coalesce(pg_get_functiondef(to_regprocedure('public.he_pass_link_for(text)')) like '%cancelled_at%', false) as l,
    coalesce(pg_get_functiondef(to_regprocedure('public.tkt_pass_info(text, uuid, boolean)')) like '%''cancelled''%', false) as i,
    coalesce(pg_get_functiondef(to_regprocedure('public.tkt_pass_claim(uuid, text, text, text, boolean)')) like '%This pass has been canceled%', false) as c,
    coalesce(pg_get_functiondef(to_regprocedure('public.tkt_pass_manage(uuid, uuid, text, uuid)')) like '%''cancel''%', false) as m
  ) q;
