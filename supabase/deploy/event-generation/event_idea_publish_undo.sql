-- Undo for event_idea_publish.sql: drops admin_publish_event_idea, restores admin_list_event_ideas from 20261231230000_event_idea_flyers.sql,
-- turns 'published' ideas back into 'saved', restores the status check and drops the three columns. Drafted events are NOT removed
-- (they stay hidden; delete or un-hide them in the app).
drop function if exists public.admin_publish_event_idea(uuid, text, boolean);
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
update public.event_ideas set status = 'saved' where status = 'published';

alter table public.event_ideas drop constraint if exists event_ideas_status_check;

alter table public.event_ideas add constraint event_ideas_status_check check (status in ('new', 'saved', 'dismissed'));

alter table public.event_ideas drop column if exists published_by;

alter table public.event_ideas drop column if exists published_at;

alter table public.event_ideas drop column if exists published_event_id;
