-- Public read of lineups and people, with the anon key still locked down. Idempotent; safe to run any number of times.
--
-- Why: the rebuild shows entertainers and promoters on every event card from public.event_people (joined to people.name), as the signed-out
-- visitor. The earlier migrations enabled RLS with read policies, but never granted SELECT explicitly (they relied on Supabase's default
-- privileges) and left every column of people readable by the anon key, including auth_user_id (the link to the person's sign-in account).
-- This makes the read path explicit, so it cannot break silently, and narrows it to what the site shows:
--   people        : anon + signed-in may read the PUBLIC columns only (name, roles, type, image, bio, city, socials, ...), all rows
--   venues        : anon + signed-in may read all columns, all rows
--   event_people  : anon + signed-in may read CONFIRMED rows (a pending / rejected suggestion is not a published lineup)
--   nobody but the service role (and the security-definer functions such as publish_event / submit_flyer) can write to any of the three.
-- Reads that the site makes (src/lib/events.js): event_people?select=event_id,role,person_id,billing_order,raw_name,people(name)
-- Anything that needs the private people columns (auth_user_id, created_by, legacy_user_id(s), needs_review, name_source, type_source, source,
-- legacy_created_at) must use the service role or a security-definer function.

do $$
declare t text; pub text;
begin
  foreach t in array array['people', 'venues', 'event_people'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated', t);
  end loop;

  drop policy if exists people_read on public.people;
  create policy people_read on public.people for select to anon, authenticated using (true);
  drop policy if exists venues_read on public.venues;
  create policy venues_read on public.venues for select to anon, authenticated using (true);
  drop policy if exists event_people_read on public.event_people;
  create policy event_people_read on public.event_people for select to anon, authenticated using (coalesce(status, 'confirmed') = 'confirmed');

  revoke select on public.people from anon, authenticated;
  select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position) into pub
    from information_schema.columns c
   where c.table_schema = 'public' and c.table_name = 'people'
     and c.column_name <> all (array['auth_user_id', 'created_by', 'legacy_user_id', 'legacy_user_ids', 'needs_review', 'name_source', 'type_source', 'source', 'legacy_created_at']);
  execute format('grant select (%s) on public.people to anon, authenticated', pub);

  grant select on public.venues to anon, authenticated;
  grant select on public.event_people to anon, authenticated;
end $$;

-- read-only self-check: expected  people_public_read | t | t | t | f | f
select 'people_public_read' as status,
       has_column_privilege('anon', 'public.people', 'name', 'select') as anon_reads_people_name,
       has_table_privilege('anon', 'public.event_people', 'select') as anon_reads_lineups,
       has_table_privilege('anon', 'public.venues', 'select') as anon_reads_venues,
       has_column_privilege('anon', 'public.people', 'auth_user_id', 'select') as anon_reads_private_people_column,
       has_table_privilege('anon', 'public.event_people', 'insert') as anon_can_write_lineups;
