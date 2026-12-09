-- Event generation phase A (branch feat/event-generation): seeded ideas + inline new people / venues on /admin/ideas.
-- Additive only: three new admin functions and a wider admin_event_idea_options (same signature, more fields / rows). No table changes.
--   admin_insert_event_idea(p_idea, p_batch, p_model) -> uuid    one idea (the seed route opens it in the editor)
--   admin_event_idea_options()                                     + aliases, venue address, performers with no events yet
--   admin_create_idea_person(p_name, p_type, p_force)  -> jsonb    dedupes with match_person(); 'exists' | 'near' (candidates) | 'created'
--   admin_create_idea_venue(p_name, p_address, p_city, p_state, p_force) -> jsonb   dedupes with match_venue(); same statuses
-- New rows are created the way the app's own editors create them (people: lineup_add / publish_event columns; venues: publish_event
-- columns), unverified, with source 'admin_ideas', and are written to admin_audit_log. Admins only (he_require_admin). Safe to re-run.

create or replace function public.admin_insert_event_idea(p_idea jsonb, p_batch text default null, p_model text default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare i jsonb := p_idea; nid uuid;
begin
  perform public.he_require_admin();
  if jsonb_typeof(i) <> 'object' or nullif(btrim(coalesce(i->>'title', '')), '') is null then raise exception 'validation: an idea needs a title'; end if;
  insert into public.event_ideas (title, idea_date, day_of_week, venue_id, lineup, themes, vibe, style_refs, why, pattern_source, inputs, model, batch, created_by, updated_by)
  values (left(btrim(i->>'title'), 140), nullif(i->>'idea_date', '')::date,
          coalesce(nullif(i->>'day_of_week', '')::smallint, case when nullif(i->>'idea_date', '') is not null then extract(dow from (i->>'idea_date')::date)::smallint end),
          nullif(i->>'venue_id', '')::uuid,
          coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(i->'lineup', '[]')) x), '{}'),
          coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(coalesce(i->'themes', '[]')) x where btrim(x) <> ''), '{}'),
          coalesce((select array_agg(left(lower(btrim(x)), 40)) from jsonb_array_elements_text(coalesce(i->'vibe', '[]')) x where btrim(x) <> ''), '{}'),
          coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(i->'style_refs', '[]')) x), '{}'),
          left(coalesce(i->>'why', ''), 600), coalesce(nullif(i->>'pattern_source', ''), 'mixed'), coalesce(i->'inputs', '{}'::jsonb),
          left(p_model, 60), left(p_batch, 60), auth.uid(), auth.uid())
  returning id into nid;
  return nid;
end $$;

create or replace function public.admin_event_idea_options() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return jsonb_build_object(
    'venues', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city, 'address', v.address, 'aliases', v.aliases) order by v.name) from public.venues v), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type, 'aliases', p.aliases, 'events', coalesce(x.n, 0))
                                        order by coalesce(x.n, 0) desc, p.name)
                          from public.people p
                          left join (select ep.person_id, count(*) n from public.event_people ep where ep.role in ('entertainer', 'host') group by 1) x on x.person_id = p.id
                         where x.n is not null
                            or p.source = 'admin_ideas'
                            or (p.primary_type in ('dj', 'mc', 'singer', 'rapper', 'live_band', 'sound_system', 'artist', 'host')
                                and p.roles && array['entertainer', 'host'])), '[]'::jsonb));
end $$;

create or replace function public.admin_create_idea_person(p_name text, p_type text default 'dj', p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare nm text := left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 80); m jsonb; top jsonb; near jsonb; pid uuid;
begin
  perform public.he_require_admin();
  if length(nm) < 2 then raise exception 'validation: a name needs at least 2 characters'; end if;
  if p_type is null or p_type not in ('dj', 'mc', 'singer', 'rapper', 'live_band', 'sound_system', 'artist', 'host') then
    raise exception 'validation: type must be dj, mc, singer, rapper, live_band, sound_system, artist or host'; end if;
  m := public.match_person(nm, 'entertainer', null);
  top := m->'candidates'->0;
  if top is not null and (top->>'reason') in ('exact_name', 'exact_alias') then
    return jsonb_build_object('status', 'exists', 'person', (select jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type, 'aliases', p.aliases) from public.people p where p.id = (top->>'id')::uuid));
  end if;
  select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type, 'score', (c->>'score')::numeric))
    into near from jsonb_array_elements(coalesce(m->'candidates', '[]')) c join public.people p on p.id = (c->>'id')::uuid
   where (c->>'score')::numeric >= 0.5;
  -- extra fuzzy pass: catches spelling variants match_person scores low (e.g. Traxshun vs Traxtion)
  if near is null then
    select jsonb_agg(x.j) into near from (
      select jsonb_build_object('id', p.id, 'name', p.name, 'type', p.primary_type, 'score', round(q.sc::numeric, 2)) j
        from public.people p,
             lateral (select greatest(extensions.similarity(p.normalized_name, public.normalize_person_name(nm)),
                                      extensions.word_similarity(p.normalized_name, public.normalize_person_name(nm)),
                                      extensions.word_similarity(public.normalize_person_name(nm), p.normalized_name),
                                      coalesce(extensions.word_similarity(public.normalize_person_name(nm), p.alias_search), 0)) sc) q
       where q.sc >= 0.4 and length(p.normalized_name) >= 3 order by q.sc desc limit 5) x;
  end if;
  if near is not null and not coalesce(p_force, false) then return jsonb_build_object('status', 'near', 'candidates', near); end if;
  insert into public.people (name, roles, primary_type, name_source, type_source, verified, source, created_by)
  values (nm, array['entertainer'], p_type, 'admin_ideas', 'admin_ideas', false, 'admin_ideas', auth.uid())
  returning id into pid;
  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
  values (auth.uid(), case when auth.uid() is null then 'sql' else 'admin' end, 'create_person', null, null,
          jsonb_build_object('person_id', pid, 'name', nm, 'type', p_type, 'near', near), 'added from the event ideas editor');
  return jsonb_build_object('status', 'created', 'person', jsonb_build_object('id', pid, 'name', nm, 'type', p_type, 'aliases', '[]'::jsonb), 'near', coalesce(near, '[]'::jsonb));
end $$;

create or replace function public.admin_create_idea_venue(p_name text, p_address text default null, p_city text default null, p_state text default null,
                                                         p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare nm text := left(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'), 120);
        v_addr text := nullif(left(btrim(coalesce(p_address, '')), 200), ''); v_city text := nullif(left(btrim(coalesce(p_city, '')), 80), '');
        v_st text := nullif(upper(left(btrim(coalesce(p_state, '')), 2)), '');
        pa record; v_street text; v_zip text; full_addr text; m jsonb; top jsonb; near jsonb; vid uuid;
begin
  perform public.he_require_admin();
  if length(nm) < 2 then raise exception 'validation: a venue name needs at least 2 characters'; end if;
  select * into pa from public.parse_address(v_addr);
  v_street := coalesce(pa.street, v_addr); v_city := coalesce(v_city, pa.city); v_st := coalesce(v_st, pa.state); v_zip := pa.postal_code;
  if v_city is null then raise exception 'validation: add the city'; end if;
  v_st := coalesce(v_st, 'MI');
  m := public.match_venue(jsonb_build_object('name', nm, 'address', v_addr, 'city', v_city));
  top := m->'candidates'->0;
  if top is not null and ((top->>'reason') = 'address_exact'
       or exists (select 1 from public.venues v where v.id = (top->>'id')::uuid and (v.normalized_name = public.normalize_name(nm) or v.normalized_aliases @> array[public.normalize_name(nm)])
                    and (v.city_normalized is null or v.city_normalized = public.normalize_name(v_city)))) then
    return jsonb_build_object('status', 'exists', 'venue', (select jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city, 'address', v.address, 'aliases', v.aliases) from public.venues v where v.id = (top->>'id')::uuid));
  end if;
  select jsonb_agg(jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city, 'address', v.address, 'score', (c->>'score')::numeric, 'reason', c->>'reason'))
    into near from jsonb_array_elements(coalesce(m->'candidates', '[]')) c join public.venues v on v.id = (c->>'id')::uuid
   where (c->>'score')::numeric >= 0.5 or (c->>'reason') <> 'name_only';
  if near is null then
    select jsonb_agg(x.j) into near from (
      select jsonb_build_object('id', v.id, 'name', v.name, 'city', v.city, 'address', v.address, 'score', round(q.sc::numeric, 2), 'reason', 'similar_name') j
        from public.venues v,
             lateral (select greatest(extensions.similarity(v.normalized_name, public.normalize_name(nm)),
                                      extensions.word_similarity(v.normalized_name, public.normalize_name(nm)),
                                      extensions.word_similarity(public.normalize_name(nm), v.normalized_name)) sc) q
       where q.sc >= 0.45 and length(v.normalized_name) >= 3 and (v.city_normalized is null or v.city_normalized = public.normalize_name(v_city))
       order by q.sc desc limit 5) x;
  end if;
  if near is not null and not coalesce(p_force, false) then return jsonb_build_object('status', 'near', 'candidates', near); end if;
  full_addr := nullif(concat_ws(', ', v_street, v_city, nullif(btrim(concat_ws(' ', v_st, v_zip)), '')), '');
  insert into public.venues (name, address, address_raw, city, state, zip, timezone, verified, address_missing, source)
  values (nm, full_addr, v_addr, v_city, v_st, v_zip, case when v_st = 'MI' then 'America/Detroit' end, false, (v_street is null), 'admin_ideas')
  returning id into vid;
  insert into public.admin_audit_log (actor, actor_kind, action, event_id, before, after, reason)
  values (auth.uid(), case when auth.uid() is null then 'sql' else 'admin' end, 'create_venue', null, null,
          jsonb_build_object('venue_id', vid, 'name', nm, 'address', full_addr, 'near', near), 'added from the event ideas editor');
  return jsonb_build_object('status', 'created', 'venue', jsonb_build_object('id', vid, 'name', nm, 'city', v_city, 'address', full_addr, 'aliases', '[]'::jsonb), 'near', coalesce(near, '[]'::jsonb));
end $$;

revoke all on function public.admin_insert_event_idea(jsonb, text, text), public.admin_event_idea_options(),
  public.admin_create_idea_person(text, text, boolean), public.admin_create_idea_venue(text, text, text, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_insert_event_idea(jsonb, text, text), public.admin_event_idea_options(),
  public.admin_create_idea_person(text, text, boolean), public.admin_create_idea_venue(text, text, text, text, boolean) to authenticated, service_role;
