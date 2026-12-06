-- Memorial groups: a funeral program, celebration of life, nine night, repass ... grouped under one honoree.
-- Grouped events leave the regular feed; the main screen shows a memorial banner instead while a part is upcoming or under way.
-- Additive and idempotent: safe to run any number of times. Run in Supabase > SQL Editor.
--
--   public.memorial_groups  (id, name, life_dates, details, photo_url, is_active, created_at)
--       name / life_dates / details are text EXACTLY as printed on the program (nothing reworded).
--   public.events.memorial_group_id  -> memorial_groups.id  (null = a normal event)
--   Read: anon + signed-in (same as events). Write: admins only (app_admins, the SQL editor, service role).
--
-- Expected result (last statement): one row  memorial_groups_ready | t | t | t | f | f
--   (anon reads groups, events has memorial_group_id, RLS on, anon cannot insert, anon cannot update)

create table if not exists public.memorial_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  life_dates  text,
  details     text,
  photo_url   text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
comment on table public.memorial_groups is 'Funeral program / memorial: honoree text as printed. Events link via events.memorial_group_id.';

alter table public.events add column if not exists memorial_group_id uuid references public.memorial_groups (id) on delete set null;
create index if not exists events_memorial_group_idx on public.events (memorial_group_id) where memorial_group_id is not null;

alter table public.memorial_groups enable row level security;
revoke all on public.memorial_groups from public, anon, authenticated;
grant select on public.memorial_groups to anon, authenticated;
grant insert, update, delete on public.memorial_groups to authenticated;

drop policy if exists memorial_groups_read on public.memorial_groups;
create policy memorial_groups_read on public.memorial_groups for select to anon, authenticated using (true);
drop policy if exists memorial_groups_admin_write on public.memorial_groups;
create policy memorial_groups_admin_write on public.memorial_groups for all to authenticated
  using (public.he_is_admin()) with check (public.he_is_admin());

select 'memorial_groups_ready' as status,
       has_table_privilege('anon', 'public.memorial_groups', 'select') as anon_reads_groups,
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'events' and column_name = 'memorial_group_id') as events_has_group_column,
       (select relrowsecurity from pg_class where oid = 'public.memorial_groups'::regclass) as rls_on,
       has_table_privilege('anon', 'public.memorial_groups', 'insert') as anon_can_insert,
       has_table_privilege('anon', 'public.memorial_groups', 'update') as anon_can_update;
