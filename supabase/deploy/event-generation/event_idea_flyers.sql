-- Event ideas, stage 3: proposed flyers (branch feat/idea-flyer). NOT APPLIED: run only with the user's own-words OK.
-- Additive and safe to re-run. Two new columns on public.event_ideas, two new admin RPCs, and admin_list_event_ideas re-created with
-- the same signature plus two keys (flyer_url, flyers). No other table, policy or row changes. Same file as
-- supabase/migrations/20261231230000_event_idea_flyers.sql. Check: check_event_idea_flyers.sql. Undo: event_idea_flyers_undo.sql.
--
-- Before this runs, /api/admin/ideas?action=flyer still works: it generates and stores the image in R2 and returns the URL
-- (saved: false), and the page keeps it in local state; it is not remembered after a reload. After it runs, the latest flyer is saved
-- on the idea (flyer_url), the last 12 are kept in flyers, and the reference look uses the full flyer_styles row.
--
--   event_ideas.flyer_url   text   the current proposed flyer (an R2 public URL under u/<admin id>/); a later publish uses it
--   event_ideas.flyers      jsonb  newest first, max 12: { url, key, style, text, format, model, width, height, created_at, created_by }
--   admin_set_idea_flyer(p_id, p_url, p_meta)   store a generated flyer as the current one -> the idea row (admin_list_event_ideas shape)
--   admin_idea_flyer_styles(p_id)               the idea's style references with their full flyer_styles.style

alter table public.event_ideas add column if not exists flyer_url text;
alter table public.event_ideas add column if not exists flyers jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'event_ideas_flyers_array') then
    alter table public.event_ideas add constraint event_ideas_flyers_array check (jsonb_typeof(flyers) = 'array');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'event_ideas_flyer_url_https') then
    alter table public.event_ideas add constraint event_ideas_flyer_url_https check (flyer_url is null or (flyer_url ~ '^https://' and length(flyer_url) <= 600));
  end if;
end $$;

create or replace function public.admin_set_idea_flyer(p_id uuid, p_url text, p_meta jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare m jsonb := coalesce(p_meta, '{}'::jsonb); entry jsonb; n int;
begin
  perform public.he_require_admin();
  if p_url is null or p_url !~ '^https://[A-Za-z0-9.-]+/' or length(p_url) > 600 then raise exception 'validation: flyer url must be an https URL'; end if;
  if jsonb_typeof(m) <> 'object' then raise exception 'validation: meta must be an object'; end if;
  entry := jsonb_strip_nulls(jsonb_build_object('url', p_url, 'key', left(m->>'key', 400), 'style', left(m->>'style', 60), 'text', left(m->>'text', 20),
             'format', left(m->>'format', 20), 'model', left(m->>'model', 60),
             'width', case when (m->>'width') ~ '^\d{1,5}$' then (m->>'width')::int end,
             'height', case when (m->>'height') ~ '^\d{1,5}$' then (m->>'height')::int end,
             'created_at', now(), 'created_by', auth.uid()));
  update public.event_ideas i set
    flyer_url = p_url,
    flyers = (select coalesce(jsonb_agg(x order by o), '[]'::jsonb) from (
                select x, o from jsonb_array_elements(jsonb_build_array(entry) || coalesce(i.flyers, '[]'::jsonb)) with ordinality t(x, o)
                 order by o limit 12) s),
    updated_by = auth.uid(), updated_at = now()
   where i.id = p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'not_found: idea not found'; end if;
  return (select r from jsonb_array_elements(public.admin_list_event_ideas('all', 200)) r where r->>'id' = p_id::text);
end $$;

create or replace function public.admin_idea_flyer_styles(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'title', e.title, 'style', f.style) order by u.ord)
                     from public.event_ideas i, unnest(i.style_refs) with ordinality u(eid, ord)
                     join public.events e on e.id = u.eid join public.flyer_styles f on f.event_id = e.id
                    where i.id = p_id and not coalesce(e.is_hidden, false) and e.removed_at is null), '[]'::jsonb);
end $$;

-- Same as 20261225000000_event_ideas.sql plus 'flyer_url' and 'flyers'.
create or replace function public.admin_list_event_ideas(p_status text default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return coalesce((select jsonb_agg(row order by (row->>'status') = 'dismissed', (row->>'created_at') desc) from (
    select jsonb_build_object('id', i.id, 'status', i.status, 'title', i.title, 'idea_date', i.idea_date, 'day_of_week', i.day_of_week,
      'venue_id', i.venue_id, 'venue', v.name, 'venue_city', v.city, 'themes', i.themes, 'vibe', i.vibe, 'why', i.why, 'pattern_source', i.pattern_source,
      'inputs', i.inputs, 'model', i.model, 'batch', i.batch, 'edited', i.edited, 'created_at', i.created_at, 'updated_at', i.updated_at,
      'flyer_url', i.flyer_url, 'flyers', coalesce(i.flyers, '[]'::jsonb),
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

revoke all on function public.admin_set_idea_flyer(uuid, text, jsonb), public.admin_idea_flyer_styles(uuid) from public, anon, authenticated;
grant execute on function public.admin_set_idea_flyer(uuid, text, jsonb), public.admin_idea_flyer_styles(uuid) to authenticated, service_role;
