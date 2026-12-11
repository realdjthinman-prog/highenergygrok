-- Event ideas, stage 4: "Publish as draft" (branch feat/idea-publish). NOT APPLIED: run only with the user's own-words OK.
-- Run AFTER 20261231230000_event_idea_flyers.sql (applied 2026-12-11, version 20261211165715). Additive and safe to re-run.
-- Same file as supabase/migrations/20261231240000_event_idea_publish.sql. Check: check_event_idea_publish.sql. Undo: event_idea_publish_undo.sql.
--
--   event_ideas.published_event_id / published_at / published_by, and status 'published'
--   admin_publish_event_idea(p_id, p_flyer_url, p_force)   idea + its flyer -> a HIDDEN event through the normal create path
--   admin_list_event_ideas                                  re-created with the same signature plus published_event_id / published_at
--
-- How the draft is made (one transaction, so no one else can see the event before it is hidden):
--   1. Checks: admin; the flyer is the idea's current flyer or one of its saved flyers; the idea has a date that has not passed
--      (the Create page's missing-date block); not already drafted.
--   2. Event data mirrors the idea only: title, date, flyer, venue (name / city / state / time zone from the venue row), lineup as
--      entertainers. No prices, tiers, times, description or labels are invented. The idea's "why" stays internal.
--   3. Same-day duplicates: he_find_candidate (the matcher submit_flyer uses). A match returns action 'match' with the event and
--      writes nothing; p_force = true creates a separate draft anyway. Either way submit_flyer gets p_choice 'new_event', so it can
--      never attach this flyer to another event as a promo or notify that event's owner.
--   4. public.submit_flyer(...) as the signed-in admin: the same gates as Create (he_require_creator via the events trigger,
--      publish_event_gated's column allowlist, the abuse triggers; admins are exempt from the daily cap there, as in Create).
--   5. The new event is hidden at once (hidden_reason 'Draft from event idea') and the idea is marked published. Follow alerts re-check
--      that an event is live when they are processed, so a hidden draft sends none; un-hiding it later in Edit is the "published" moment.

alter table public.event_ideas add column if not exists published_event_id uuid references public.events(id) on delete set null;
alter table public.event_ideas add column if not exists published_at timestamptz;
alter table public.event_ideas add column if not exists published_by uuid;
alter table public.event_ideas drop constraint if exists event_ideas_status_check;
alter table public.event_ideas add constraint event_ideas_status_check check (status in ('new', 'saved', 'dismissed', 'published'));

create or replace function public.admin_publish_event_idea(p_id uuid, p_flyer_url text default null, p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare i public.event_ideas; v public.venues; fl text; fkey text; ev jsonb; pv jsonb; ppl jsonb; cand jsonb; res jsonb; eid uuid;
begin
  perform public.he_require_admin();
  select * into i from public.event_ideas where id = p_id for update;
  if not found then raise exception 'not_found: idea not found'; end if;
  if i.published_event_id is not null and exists (select 1 from public.events e where e.id = i.published_event_id and e.removed_at is null) then
    return jsonb_build_object('action', 'already', 'event_id', i.published_event_id, 'published', true, 'message', 'This idea is already drafted.');
  end if;
  fl := coalesce(nullif(btrim(p_flyer_url), ''), i.flyer_url);
  if fl is null then raise exception 'validation: Generate a flyer first'; end if;
  if fl is distinct from i.flyer_url and not exists (select 1 from jsonb_array_elements(coalesce(i.flyers, '[]'::jsonb)) x where x->>'url' = fl) then
    raise exception 'validation: That flyer is not one of this idea''s flyers';
  end if;
  if i.idea_date is null then raise exception 'validation: Add a date to the idea before publishing'; end if;
  if i.idea_date < (now() at time zone 'America/Detroit')::date then raise exception 'validation: The idea''s date has passed. Pick a new date first'; end if;
  select x->>'key' into fkey from jsonb_array_elements(coalesce(i.flyers, '[]'::jsonb)) x where x->>'url' = fl and coalesce(x->>'key', '') <> '' limit 1;
  if i.venue_id is not null then select * into v from public.venues where id = i.venue_id; end if;

  ev := jsonb_strip_nulls(jsonb_build_object('title', i.title, 'event_date', i.idea_date::text, 'flyer_url', fl,
          'venue', v.name, 'city', v.city, 'state', v.state, 'event_tz', v.timezone,
          'storage_paths', case when fkey is not null then jsonb_build_array(fkey) end));
  pv := case when v.id is not null then jsonb_build_object('venue_id', v.id, 'name', v.name) end;
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('name', p.name, 'role', 'entertainer', 'type', p.primary_type, 'person_id', p.id)) order by u.ord), '[]'::jsonb)
    into ppl from unnest(i.lineup) with ordinality u(pid, ord) join public.people p on p.id = u.pid;

  if not coalesce(p_force, false) then
    cand := public.he_find_candidate(ev, ppl, pv, null);
    if coalesce(cand->>'kind', 'none') <> 'none' and nullif(cand->>'event_id', '') is not null then
      return jsonb_build_object('action', 'match', 'event_id', cand->>'event_id', 'event', public.he_event_brief((cand->>'event_id')::uuid), 'published', false,
        'message', 'An event that looks the same is already posted. Open it, or create a separate draft anyway.');
    end if;
  end if;

  res := public.submit_flyer(ev, pv, ppl, '[]'::jsonb, null,
           jsonb_build_object('source', 'event_idea', 'idea_id', i.id, 'idea_model', i.model, 'flyer', fl), jsonb_build_object('action', 'new_event'));
  if res->>'action' is distinct from 'created' or nullif(res->>'event_id', '') is null then
    return res || jsonb_build_object('published', false);
  end if;
  eid := (res->>'event_id')::uuid;
  update public.events set is_hidden = true, hidden_reason = 'Draft from event idea', hidden_at = now() where id = eid;
  update public.event_ideas set status = 'published', published_event_id = eid, published_at = now(), published_by = auth.uid(),
         updated_by = auth.uid(), updated_at = now() where id = i.id;
  return jsonb_build_object('action', 'drafted', 'event_id', eid, 'published', true, 'hidden', true, 'message', 'Drafted as a hidden event.',
    'idea', (select r from jsonb_array_elements(public.admin_list_event_ideas('all', 200)) r where r->>'id' = i.id::text));
end $$;

-- Same as 20261231230000_event_idea_flyers.sql plus 'published_event_id' and 'published_at'.
create or replace function public.admin_list_event_ideas(p_status text default null, p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.he_require_admin();
  return coalesce((select jsonb_agg(row order by (row->>'status') = 'dismissed', (row->>'created_at') desc) from (
    select jsonb_build_object('id', i.id, 'status', i.status, 'title', i.title, 'idea_date', i.idea_date, 'day_of_week', i.day_of_week,
      'venue_id', i.venue_id, 'venue', v.name, 'venue_city', v.city, 'themes', i.themes, 'vibe', i.vibe, 'why', i.why, 'pattern_source', i.pattern_source,
      'inputs', i.inputs, 'model', i.model, 'batch', i.batch, 'edited', i.edited, 'created_at', i.created_at, 'updated_at', i.updated_at,
      'flyer_url', i.flyer_url, 'flyers', coalesce(i.flyers, '[]'::jsonb),
      'published_event_id', i.published_event_id, 'published_at', i.published_at,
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

revoke all on function public.admin_publish_event_idea(uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.admin_publish_event_idea(uuid, text, boolean) to authenticated, service_role;
