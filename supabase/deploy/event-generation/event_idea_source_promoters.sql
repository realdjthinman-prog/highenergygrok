-- Event generation stage 2b (branch feat/event-generation): admin_event_idea_source also returns each event's promoters
-- (event_people role 'promoter' + events.promoter text), so the idea generator can spot recurring brands run by other promoters.
-- Only this one function is redefined (same signature, same admin check, same result plus "promoters"); no table or row changes. Safe to re-run.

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
                 'frequency', recurring_frequency, 'dow', recurring_day_of_week,
                 'promoters', (select coalesce(jsonb_agg(distinct n), '[]'::jsonb) from (
                     select p.name n from public.event_people ep join public.people p on p.id = ep.person_id where ep.event_id = ev.id and ep.role = 'promoter'
                     union all select nullif(btrim(ev.promoter), '')) q where n is not null))
                 order by coalesce(starts_at, event_date)) from ev), '[]'::jsonb),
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
