-- Undo for event_ideas_seed.sql: drops the three new functions and restores the original admin_event_idea_options
-- (people with entertainer/host links only, no aliases / address). People / venues created from the editor are NOT removed.
drop function if exists public.admin_insert_event_idea(jsonb, text, text);
drop function if exists public.admin_create_idea_person(text, text, boolean);
drop function if exists public.admin_create_idea_venue(text, text, text, text, boolean);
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
