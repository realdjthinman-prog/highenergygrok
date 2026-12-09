-- Event generation, stage 2 (branch feat/event-generation): admin-only "concept event ideas".
-- Additive: ONE new table (public.event_ideas) and six new admin RPCs. It changes no existing table, function, policy or row. Safe to re-run.
-- Run AFTER 20261224000000_flyer_styles.sql. Undo: supabase/deploy/event-generation/event_ideas_undo.sql. Check: check_event_ideas.sql.
--
-- Access: RLS on, no policies and no table grants: nobody reads or writes the table directly. Everything goes through SECURITY DEFINER
-- RPCs that start with he_require_admin() (app_admins, or service_role / the SQL editor), the same check as the moderation RPCs.
-- Nothing here is visible on the public site.
--
--   admin_event_idea_source(p_style_years)   raw inputs for the pattern finder (events, lineups, people, venues, flyer styles); hidden,
--                                             removed, non-approved and memorial events are left out. Lineup / venue / date history is
--                                             NOT limited by age; flyer styles are limited to p_style_years (default 2).
--   admin_insert_event_ideas(p_ideas, p_batch, p_model)   store generated concepts (validated, see the trigger)
--   admin_list_event_ideas(p_status, p_limit)            concepts with names, venue and style-reference flyers resolved
--   admin_update_event_idea(p_id, p_status, p_patch)     save / dismiss / edit (title, idea_date, day_of_week, venue_id, lineup, themes, vibe)
--   admin_event_idea_options()                           venues + lineup people for the edit pickers
--   he_event_ideas_validate()                            trigger: every venue / person / style reference must exist and be allowed

create table if not exists public.event_ideas (
  id             uuid primary key default gen_random_uuid(),
  status         text not null default 'new' check (status in ('new', 'saved', 'dismissed')),
  title          text not null check (length(btrim(title)) between 1 and 140),
  idea_date      date,
  day_of_week    smallint check (day_of_week between 0 and 6),          -- 0 = Sunday
  venue_id       uuid references public.venues(id) on delete set null,
  lineup         uuid[] not null default '{}',                           -- people.id, in billing order
  themes         text[] not null default '{}',
  vibe           text[] not null default '{}',
  style_refs     uuid[] not null default '{}',                           -- events.id that have a flyer_styles row (2-year window)
  why            text not null default '',
  pattern_source text not null default 'mixed' check (pattern_source in ('lineup_pair', 'venue_fit', 'recurring', 'seasonal', 'mixed')),
  inputs         jsonb not null default '{}'::jsonb,                     -- the pattern facts the concept was built from (counts, ids)
  model          text,
  batch          text,
  edited         boolean not null default false,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  updated_by     uuid,
  updated_at     timestamptz not null default now()
);
comment on table public.event_ideas is 'Admin-only concept events (event generation stage 2). Read / written only through the admin_*event_idea* RPCs.';
create index if not exists event_ideas_status_created_idx on public.event_ideas (status, created_at desc);

alter table public.event_ideas enable row level security;
revoke all on public.event_ideas from public, anon, authenticated;

-- memorial / celebration-of-life events are never used (same rule as scripts/flyerStyle.mjs isMemorial)
create or replace function public.he_is_memorial_event(e public.events) returns boolean
language sql immutable set search_path = public, pg_temp as $$
  select e.memorial_group_id is not null
      or coalesce(e.category, '') ~* '(memor|funeral|obituar)'
      or coalesce(e.title, '') ~* '(celebrat\w*\s+((a|the)\s+)?life|celebration\s+of\s+life|in\s+loving\s+memory|in\s+memory\s+of|home\s?going|memorial|funeral|repast|sunset\s+service|rest\s+in\s+peace|\mr\.?i\.?p\M)'
$$;

-- every reference must exist: venue (FK), people, style refs (a flyer_styles row on a visible event)
create or replace function public.he_event_ideas_validate() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare bad uuid;
begin
  new.lineup := coalesce(new.lineup, '{}'); new.style_refs := coalesce(new.style_refs, '{}');
  new.themes := coalesce(new.themes, '{}'); new.vibe := coalesce(new.vibe, '{}');
  if cardinality(new.lineup) > 12 then raise exception 'validation: at most 12 people in a lineup'; end if;
  if cardinality(new.style_refs) > 6 then raise exception 'validation: at most 6 style references'; end if;
  select x into bad from unnest(new.lineup) x where not exists (select 1 from public.people p where p.id = x) limit 1;
  if bad is not null then raise exception 'validation: unknown person %', bad; end if;
  select x into bad from unnest(new.style_refs) x
   where not exists (select 1 from public.flyer_styles f join public.events e on e.id = f.event_id
                      where f.event_id = x and not coalesce(e.is_hidden, false) and e.removed_at is null) limit 1;
  if bad is not null then raise exception 'validation: style reference % is not a described, visible flyer', bad; end if;
  if new.venue_id is not null and not exists (select 1 from public.venues v where v.id = new.venue_id) then
    raise exception 'validation: unknown venue %', new.venue_id; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists event_ideas_validate on public.event_ideas;
create trigger event_ideas_validate before insert or update on public.event_ideas for each row execute function public.he_event_ideas_validate();

create or replace function public.admin_event_idea_source(p_style_years integer default 2) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare yrs int := least(greatest(coalesce(p_style_years, 2), 1), 10);
begin
  perform public.he_require_admin();
  return (with ev as (
    select e.* from public.events e
     where not coalesce(e.is_hidden, false) and e.removed_at is null and coalesce(e.moderation_status, 'approved') = 'approved'
       and coalesce(e.status, 'active') not in ('removed', 'cancelled') and not public.he_is_memorial_event(e)
  )
  select jsonb_build_object(
    'generated_at', now(), 'style_years', yrs,
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'venue_id', venue_id, 'venue', venue, 'category', category,
                 'when', coalesce(starts_at, event_date), 'tz', event_tz, 'series', recurring_group_id, 'is_recurring', coalesce(is_recurring, false),
                 'frequency', recurring_frequency, 'dow', recurring_day_of_week) order by coalesce(starts_at, event_date)) from ev), '[]'::jsonb),
    'lineups', coalesce((select jsonb_agg(jsonb_build_object('event_id', ep.event_id, 'person_id', ep.person_id, 'role', ep.role, 'order', ep.billing_order))
                 from public.event_people ep join ev on ev.id = ep.event_id
                where ep.role in ('entertainer', 'host') and coalesce(ep.status, 'confirmed') = 'confirmed'), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type))
                 from public.people p where exists (select 1 from public.event_people ep join ev on ev.id = ep.event_id
                                                    where ep.person_id = p.id and ep.role in ('entertainer', 'host'))), '[]'::jsonb),
    'venues', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city))
                 from public.venues v where exists (select 1 from ev where ev.venue_id = v.id)), '[]'::jsonb),
    'styles', coalesce((select jsonb_agg(jsonb_build_object('event_id', f.event_id, 'themes', f.style->'themes', 'designer', f.style->>'designer',
                 'layout', f.style->>'layout', 'palette', f.style->'palette', 'mood', f.style->>'mood', 'dj_photos', f.style->'dj_photos'))
                 from public.flyer_styles f join ev on ev.id = f.event_id
                where coalesce(ev.starts_at, ev.event_date) >= now() - make_interval(years => yrs)), '[]'::jsonb)));
end $$;

create or replace function public.admin_insert_event_ideas(p_ideas jsonb, p_batch text default null, p_model text default null) returns integer
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int;
begin
  perform public.he_require_admin();
  if jsonb_typeof(p_ideas) <> 'array' or jsonb_array_length(p_ideas) = 0 or jsonb_array_length(p_ideas) > 40 then
    raise exception 'validation: p_ideas must be an array of 1-40 ideas'; end if;
  insert into public.event_ideas (title, idea_date, day_of_week, venue_id, lineup, themes, vibe, style_refs, why, pattern_source, inputs, model, batch, created_by, updated_by)
  select left(btrim(i->>'title'), 140), nullif(i->>'idea_date', '')::date, nullif(i->>'day_of_week', '')::smallint, nullif(i->>'venue_id', '')::uuid,
         coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(i->'lineup') x), '{}'),
         coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(i->'themes') x), '{}'),
         coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(i->'vibe') x), '{}'),
         coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(i->'style_refs') x), '{}'),
         left(coalesce(i->>'why', ''), 600), coalesce(nullif(i->>'pattern_source', ''), 'mixed'), coalesce(i->'inputs', '{}'::jsonb),
         left(p_model, 60), left(p_batch, 60), auth.uid(), auth.uid()
    from jsonb_array_elements(p_ideas) i;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_list_event_ideas(p_status text default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return coalesce((select jsonb_agg(row order by (row->>'status') = 'dismissed', (row->>'created_at') desc) from (
    select jsonb_build_object('id', i.id, 'status', i.status, 'title', i.title, 'idea_date', i.idea_date, 'day_of_week', i.day_of_week,
      'venue_id', i.venue_id, 'venue', v.name, 'venue_city', v.city, 'themes', i.themes, 'vibe', i.vibe, 'why', i.why, 'pattern_source', i.pattern_source,
      'inputs', i.inputs, 'model', i.model, 'batch', i.batch, 'edited', i.edited, 'created_at', i.created_at, 'updated_at', i.updated_at,
      'lineup', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type) order by u.ord)
                            from unnest(i.lineup) with ordinality u(pid, ord) join public.people p on p.id = u.pid), '[]'::jsonb),
      'style_refs', coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'flyer_url', e.flyer_url,
                                  'date', coalesce(e.starts_at, e.event_date)::date, 'designer', f.style->>'designer') order by u.ord)
                            from unnest(i.style_refs) with ordinality u(eid, ord) join public.events e on e.id = u.eid
                            join public.flyer_styles f on f.event_id = e.id where not coalesce(e.is_hidden, false) and e.removed_at is null), '[]'::jsonb)) as row
      from public.event_ideas i left join public.venues v on v.id = i.venue_id
     where (p_status is null and i.status <> 'dismissed') or i.status = p_status or p_status = 'all'
     order by i.created_at desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) s), '[]'::jsonb);
end $$;

create or replace function public.admin_update_event_idea(p_id uuid, p_status text default null, p_patch jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare p jsonb := coalesce(p_patch, '{}'::jsonb); n int;
begin
  perform public.he_require_admin();
  if p_status is not null and p_status not in ('new', 'saved', 'dismissed') then raise exception 'validation: unknown status %', p_status; end if;
  update public.event_ideas i set
    status      = coalesce(p_status, i.status),
    title       = case when p ? 'title' then left(btrim(p->>'title'), 140) else i.title end,
    idea_date   = case when p ? 'idea_date' then nullif(p->>'idea_date', '')::date else i.idea_date end,
    day_of_week = case when p ? 'day_of_week' then nullif(p->>'day_of_week', '')::smallint
                       when p ? 'idea_date' and nullif(p->>'idea_date', '') is not null then extract(dow from (p->>'idea_date')::date)::smallint else i.day_of_week end,
    venue_id    = case when p ? 'venue_id' then nullif(p->>'venue_id', '')::uuid else i.venue_id end,
    lineup      = case when p ? 'lineup' then coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(p->'lineup') x), '{}') else i.lineup end,
    themes      = case when p ? 'themes' then coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(p->'themes') x where btrim(x) <> ''), '{}') else i.themes end,
    vibe        = case when p ? 'vibe' then coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(p->'vibe') x where btrim(x) <> ''), '{}') else i.vibe end,
    edited      = i.edited or p <> '{}'::jsonb,
    updated_by  = auth.uid()
   where i.id = p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'not_found: idea not found'; end if;
  return (select r from jsonb_array_elements(public.admin_list_event_ideas('all', 200)) r where r->>'id' = p_id::text);
end $$;

create or replace function public.admin_event_idea_options() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'venues', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city) order by v.name) from public.venues v), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type, 'events', x.n) order by x.n desc, p.name)
                          from public.people p join (select ep.person_id, count(*) n from public.event_people ep
                                                      where ep.role in ('entertainer', 'host') group by 1) x on x.person_id = p.id), '[]'::jsonb));
end $$;

revoke all on function public.he_is_memorial_event(public.events), public.he_event_ideas_validate(), public.admin_event_idea_source(integer),
  public.admin_insert_event_ideas(jsonb, text, text), public.admin_list_event_ideas(text, integer), public.admin_update_event_idea(uuid, text, jsonb),
  public.admin_event_idea_options() from public, anon, authenticated;
grant execute on function public.admin_event_idea_source(integer), public.admin_insert_event_ideas(jsonb, text, text),
  public.admin_list_event_ideas(text, integer), public.admin_update_event_idea(uuid, text, jsonb), public.admin_event_idea_options()
  to authenticated, service_role;
grant execute on function public.he_is_memorial_event(public.events) to service_role;
