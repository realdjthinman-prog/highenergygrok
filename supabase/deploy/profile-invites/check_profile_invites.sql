-- Read-only. Before: CHECK|f|f|f|f|f|f|f   After: ok|t|t|t|t|t|t|t   After undo: CHECK|f|f|f|f|f|f|f
select case when to_regclass('public.profile_invites') is not null then 'ok' else 'CHECK' end || '|' ||
  concat_ws('|',
    to_regclass('public.profile_invites') is not null,
    exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'vip_badge'),
    to_regprocedure('public.get_profile_invite_preview(text)') is not null,
    to_regprocedure('public.get_my_pending_invite()') is not null,
    to_regprocedure('public.claim_my_profile_invite(text,text)') is not null,
    to_regprocedure('public.admin_upsert_profile_invites(jsonb)') is not null,
    to_regprocedure('public.admin_list_profile_invites()') is not null);
-- Privacy: both must be f (anon and signed-in users cannot read the invite table directly).
select case when to_regclass('public.profile_invites') is null then 'n/a' else
  has_table_privilege('anon', 'public.profile_invites', 'select')::text || '|' || has_table_privilege('authenticated', 'public.profile_invites', 'select')::text end as table_readable_anon_authenticated;
