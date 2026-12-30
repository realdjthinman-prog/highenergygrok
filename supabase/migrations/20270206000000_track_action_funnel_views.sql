-- Funnel tracking: let track_action record landing_view and picker_view.
-- The checkout conversion migration allowed these actions on action_events, but track_action (the only writer)
-- still dropped them, so the funnel never recorded page or picker views.
CREATE OR REPLACE FUNCTION public.track_action(p_action text, p_event_id uuid DEFAULT NULL::uuid, p_channel text DEFAULT NULL::text, p_ref text DEFAULT NULL::text, p_session text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_channel text := lower(nullif(btrim(p_channel), ''));
  v_ref text := nullif(btrim(p_ref), '');
begin
  if p_action is null or p_action not in ('share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save', 'landing_view', 'picker_view') then return; end if;
  if p_session is null or p_session !~ '^[A-Za-z0-9_-]{8,64}$' then return; end if;
  if v_channel is not null and v_channel !~ '^[a-z0-9_.:-]{1,32}$' then v_channel := null; end if;
  if v_ref is not null then
    v_ref := left(regexp_replace(v_ref, '[^A-Za-z0-9_./:-]', '', 'g'), 80);
    if v_ref = '' then v_ref := null; end if;
  end if;
  if p_event_id is not null and not exists (select 1 from public.events e where e.id = p_event_id) then return; end if;
  -- duplicate tap (double click, re-render) and runaway sessions
  if exists (select 1 from public.action_events a
              where a.session_id = p_session and a.action = p_action and a.event_id is not distinct from p_event_id
                and a.channel is not distinct from v_channel and a.created_at > now() - interval '5 seconds') then return; end if;
  if (select count(*) from public.action_events a where a.session_id = p_session and a.created_at > now() - interval '1 minute') >= 60 then return; end if;
  insert into public.action_events (action, event_id, user_id, session_id, channel, ref)
  values (p_action, p_event_id, auth.uid(), p_session, v_channel, v_ref);
exception when others then
  return; -- analytics must never break the caller
end $function$;
