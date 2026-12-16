-- After pass_slug_guard.sql: expect ok | t | t | t | t
select 'ok', to_regprocedure('public.he_pass_slug_guard()') is not null, public.he_pass_slug_reserved('calendar'), public.he_pass_slug_official('highenergy-vip'),
       public.he_pass_slug_skeleton('Afr0-Jan7') = public.he_pass_slug_skeleton('afro-jan7');
