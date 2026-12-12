-- Flyer matching vs cancelled / postponed / hidden / archived events (branch feat/flyer-match-inactive-event).
-- NOT APPLIED: run only with the user's own-words OK. Apply this BEFORE or WITH the merge: the app works either way (see below).
-- Same file as supabase/deploy/flyer-inactive-match/flyer_inactive_match.sql. Check: check_flyer_inactive_match.sql. Undo: flyer_inactive_match_undo.sql.
--
-- Problem: he_find_candidate (the matcher submit_flyer uses) skipped only removed events. A cancelled / postponed event (events.status),
-- a hidden one (events.is_hidden, or status 'hidden') or an archived one (events.is_discontinued) still matched a new flyer, so the flyer
-- attached to an event that stayed cancelled / hidden and nothing ever brought it back.
--
-- What this does (based on the LIVE function definitions read 2026-12-11, not the repo copies):
--   1. he_event_inactive_reasons(event)   -> text[] of 'cancelled', 'postponed', 'hidden', 'archived' (empty = a normal live event).
--   2. he_find_candidate                  -> same matching, same answers, plus an 'inactive' array on the match when the event is not live.
--                                            Ties between two equally good matches now prefer the live event (it is only a tie-break).
--   3. he_can_reactivate_event(event)     -> admin: any inactive event. Owner: only cancelled / postponed. Hidden and archived are
--                                            admin-only because only admins can set them (admin_set_event_visibility) and a hide may be a
--                                            moderation hold ("Under review: content check", "suspended by admin").
--   4. submit_flyer_core                  -> when the best match is not live (and no explicit choice was made) it returns
--                                            {action:'ask', kind:'inactive', inactive:[..], can_reactivate, same_flyer, options:[..]}
--                                            instead of attaching, and handles the choice {action:'reactivate', event_id} (calls reactivate_event,
--                                            then carries on with the normal matching against the now-live event, in the same transaction). Options: reactivate (only if allowed), new_event (not when it is the same
--                                            file on the same day: events_flyer_hash_day_uniq forbids a second event), cancel.
--   5. reactivate_event(event, reason)    -> status back to 'active' (cancelled / postponed / hidden), is_hidden false, is_discontinued false,
--                                            hidden_* cleared, and an admin_audit_log row 'reactivate_event' (actor_kind owner or admin).
--                                            Internal (service_role only): the app reaches it only through submit_flyer's 'reactivate' choice.
-- Not touched: removed events (removed_at; restore_event handles those), draft events, moderation_status, checkout, tickets.
-- The live submit_flyer_core also carries "(owner_id is null or owner_id = uid)" in the new-event owner update; kept as live has it.
-- Additive and safe to re-run (create or replace). Rows are never changed by this file; only reactivate_event changes an event, when called.
-- Order: the merge can go first. The new app on the OLD SQL never sees the new question (it behaves exactly as today). The SQL can also go
-- first: an OLD app shows the question with a plain "Choose what to do" card and the raw option names; picking "reactivate" there still works
-- (the SQL handles it), it is only less polished. Best: apply the SQL right after the merge deploys.

create or replace function public.he_event_inactive_reasons(p_event_id uuid) returns text[]
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select array_remove(array[
            case when e.status = 'cancelled' then 'cancelled' end,
            case when e.status = 'postponed' then 'postponed' end,
            case when coalesce(e.is_hidden, false) or e.status = 'hidden' then 'hidden' end,
            case when coalesce(e.is_discontinued, false) then 'archived' end], null)
          from public.events e where e.id = p_event_id and e.removed_at is null), '{}'::text[])
$$;

-- adds "inactive": [reasons] to a match when its event is not live
create or replace function public.he_cand_flag(p_cand jsonb) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when cardinality(r) > 0 then p_cand || jsonb_build_object('inactive', to_jsonb(r)) else p_cand end
    from (select public.he_event_inactive_reasons(nullif(p_cand->>'event_id', '')::uuid) r) s
$$;

create or replace function public.he_can_reactivate_event(p_event_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
           when not exists (select 1 from public.events e where e.id = p_event_id and e.removed_at is null) then false
           when public.he_session_is_admin() then true
           else public.he_can_manage(p_event_id) and not (public.he_event_inactive_reasons(p_event_id) && array['hidden', 'archived'])
         end
$$;

create or replace function public.he_find_candidate(p_event jsonb, p_people jsonb, p_venue jsonb, p_fp jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $function$
declare day date := public.he_json_day(p_event); win int := public.he_dedup_value('date_window_days', 1)::int;
        thr int := public.he_dedup_value('dhash_threshold', 10)::int; r record;
        sha text := p_fp->>'sha256'; ph text := p_fp->>'phash';
        vname text := public.normalize_name(p_event->>'venue'); vid text := nullif(p_venue->>'venue_id', '');
        tnorm text := public.norm_text(p_event->>'title');
        names text[];
begin
  if day is null then return jsonb_build_object('kind', 'none'); end if;
  -- 1. the exact file (any of the event's flyers), same day or within the window
  if sha is not null then
    select e.id, abs(public.he_event_day(e.event_date) - day) gap, f.kind fk, f.media_id into r
      from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and public.he_event_day(e.event_date) between day - win and day + win and f.sha256 = sha
     order by abs(public.he_event_day(e.event_date) - day), (cardinality(public.he_event_inactive_reasons(e.id)) > 0), (f.kind = 'primary') desc limit 1;
    if found then return public.he_cand_flag(jsonb_build_object('kind', 'exact', 'event_id', r.id, 'day_gap', r.gap, 'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', 0))); end if;
  end if;
  -- 2. the same picture (dHash within the threshold) of any of the event's flyers
  if ph is not null then
    select e.id, abs(public.he_event_day(e.event_date) - day) gap, f.kind fk, f.media_id, public.he_hamming(f.phash, ph) d, f.width, f.height, f.bytes into r
      from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and public.he_event_day(e.event_date) between day - win and day + win
       and public.he_hamming(f.phash, ph) <= thr
     order by public.he_hamming(f.phash, ph), abs(public.he_event_day(e.event_date) - day), (cardinality(public.he_event_inactive_reasons(e.id)) > 0) limit 1;
    if found then return public.he_cand_flag(jsonb_build_object('kind', 'picture', 'event_id', r.id, 'day_gap', r.gap,
      'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', r.d, 'width', r.width, 'height', r.height, 'bytes', r.bytes))); end if;
  end if;
  -- 3. the same event on a different flyer: same day, same venue, and the same title or a shared name
  select coalesce(array_agg(public.normalize_person_name(x->>'name')), '{}') into names
    from jsonb_array_elements(case when jsonb_typeof(p_people) = 'array' then p_people else '[]' end) x where nullif(btrim(x->>'name'), '') is not null;
  select e.id into r
    from public.events e
   where e.removed_at is null and public.he_event_day(e.event_date) = day
     and ((vid is not null and e.venue_id::text = vid) or (vname is not null and public.normalize_name(e.venue) = vname))
     and ((tnorm is not null and public.norm_text(e.title) = tnorm)
          or exists (select 1 from public.event_people ep join public.people p on p.id = ep.person_id
                      where ep.event_id = e.id and public.normalize_person_name(p.name) = any (names))
          or exists (select 1 from unnest(public.he_names(to_jsonb(e) -> 'performers') || public.he_names(to_jsonb(e) -> 'hosts')) n where public.normalize_person_name(n) = any (names)))
   order by (public.norm_text(e.title) = tnorm) desc nulls last, (cardinality(public.he_event_inactive_reasons(e.id)) > 0), e.created_at limit 1;
  if found then return public.he_cand_flag(jsonb_build_object('kind', 'content', 'event_id', r.id, 'day_gap', 0)); end if;
  return jsonb_build_object('kind', 'none');
end $function$
;

create or replace function he_private.submit_flyer_core(p_event jsonb, p_venue jsonb default null, p_people jsonb default '[]'::jsonb, p_corrections jsonb default '[]'::jsonb,
                                                       p_fp jsonb default null, p_extracted jsonb default null, p_choice jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $function$
declare uid uuid; fp jsonb; cand jsonb; eid uuid; diff jsonb; manage boolean; trusted boolean; mid uuid; v jsonb; act text;
        has_mat boolean; has_add boolean; fl jsonb; bigger boolean; brief jsonb; day date; inact jsonb; can_re boolean; same_day boolean; hide_it boolean;
begin
  uid := public.he_require_user();
  if p_event is null or jsonb_typeof(p_event) <> 'object' then raise exception 'submit_flyer: p_event must be an object'; end if;
  -- trust only a server-signed fingerprint of the file being posted
  fp := case when public.he_fp_verified(p_fp) and (p_fp->>'url') is not distinct from coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url')
             then public.he_fp_clean(p_fp) end;
  day := public.he_json_day(p_event);
  -- serialise uploads of the same file and of the same day (stops two people creating the same event at once)
  if fp is not null then perform pg_advisory_xact_lock(hashtext('he_flyer_sha:' || (fp->>'sha256'))); end if;
  if day is not null then perform pg_advisory_xact_lock(hashtext('he_flyer_day:' || day::text)); end if;

  begin
    act := coalesce(p_choice->>'action', '');
    if act <> '' and act <> 'new_event' then
      eid := nullif(p_choice->>'event_id', '')::uuid;
      if eid is null or not exists (select 1 from public.events where id = eid and removed_at is null) then raise exception 'That event no longer exists'; end if;
    end if;
    -- "reactivate": the submitter chose to bring the matched (cancelled / postponed / hidden / archived) event back. reactivate_event checks
    -- the caller (owner for cancelled / postponed, admin for anything) and writes the audit log. The flyer then goes through the normal
    -- matching below, now that the event is live: already posted / add to promo flyers / ask about changes.
    if act = 'reactivate' then
      perform public.reactivate_event(eid, 'Reactivated from a flyer upload');
      act := ''; eid := null;
    end if;
    manage := eid is not null and public.he_can_manage(eid);
    trusted := eid is not null and public.he_is_trusted(eid);

    if act in ('replace_primary', 'replace_flyer') then
      if not manage then raise exception 'Only the event''s owner can replace its flyer' using errcode = '42501'; end if;
      diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
      mid := nullif(p_choice->>'media_id', '')::uuid;
      if act = 'replace_flyer' and mid is not null then
        -- a promo flyer gets the new file (quality upgrade / updated version); its details merge into the event
        perform public.he_queue_cleanup((select storage_paths from public.event_media where id = mid and event_id = eid), 'promo flyer replaced', eid);
        update public.event_media m set url = coalesce(nullif(p_fp->>'flyer_media_url', ''), p_event->>'flyer_url'),
               poster_url = case when coalesce(p_fp->>'flyer_media_type', 'image') in ('video', 'gif') then p_event->>'flyer_url' end,
               sha256 = fp->>'sha256', phash = fp->>'phash', width = (fp->>'width')::int, height = (fp->>'height')::int, bytes = (fp->>'bytes')::bigint,
               mime = fp->>'mime', fp_verified = fp is not null, extracted = coalesce(p_extracted, m.extracted),
               storage_paths = coalesce((select array_agg(x) from jsonb_array_elements_text(case when jsonb_typeof(p_fp->'storage_paths') = 'array' then p_fp->'storage_paths' else '[]' end) x
                                          where x ~ ('^u/' || uid::text || '/')), '{}')
         where m.id = mid and m.event_id = eid;
        perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
        perform public.he_apply_material(eid, diff, p_event, p_venue, mid::text);
        perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'replaced_flyer');
        return jsonb_build_object('action', 'replaced_flyer', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Flyer replaced.');
      end if;
      perform public.he_replace_primary_file(eid, p_event, p_fp, p_extracted);
      perform public.he_apply_material(eid, diff, p_event, p_venue, 'primary');
      perform public.he_apply_additive(eid, diff, p_event, p_people, 'primary');
      perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'replaced');
      return jsonb_build_object('action', 'replaced', 'event_id', eid, 'diff', diff, 'message', 'Main flyer replaced and details updated.');
    end if;

    if act = 'add_promo' then
      diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
      if trusted then
        mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'approved');
        perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
        perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'added_promo');
        return jsonb_build_object('action', 'added_promo', 'event_id', eid, 'media_id', mid, 'diff', diff, 'undo', true, 'message', 'Added to the promo flyers.');
      end if;
      mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
      perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'New flyer waiting for your OK', p_event->>'title');
      perform public.he_log_match(fp, eid, jsonb_build_object('event_id', eid), 'pending');
      return jsonb_build_object('action', 'pending', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
    end if;

    if act = '' then
      cand := public.he_find_candidate(p_event, p_people, p_venue, fp);
      if cand->>'kind' <> 'none' then
        eid := (cand->>'event_id')::uuid;
        manage := public.he_can_manage(eid); trusted := public.he_is_trusted(eid);
        brief := public.he_event_brief(eid);
        diff := public.he_diff_event(eid, p_event, p_people, p_venue, p_extracted);
        has_mat := jsonb_array_length(diff->'material') > 0; has_add := jsonb_array_length(diff->'additive') > 0;
        fl := cand->'flyer';

        -- the matched event is cancelled, postponed, hidden or archived: never attach to it silently. Ask: bring it back, or post a new event.
        -- (An explicit choice, new_event or add_promo, never gets here.) Only someone who may reactivate it is offered that.
        inact := coalesce(cand->'inactive', '[]'::jsonb);
        if jsonb_array_length(inact) > 0 then
          can_re := public.he_can_reactivate_event(eid);
          -- the same file on the same day cannot be posted as a second event (events_flyer_hash_day_uniq): no "new event" then
          same_day := cand->>'kind' = 'exact' and (cand->>'day_gap')::int = 0;
          perform public.he_log_match(fp, eid, cand, 'ask_inactive', jsonb_build_object('inactive', inact, 'can_reactivate', can_re));
          -- a hidden event is invisible to the public (moderation holds, drafts): its title, flyer and details are only shown to
          -- someone who may manage it. Anyone else just learns that a matching event exists and is not showing.
          hide_it := inact ? 'hidden' and not manage;
          return jsonb_build_object('action', 'ask', 'kind', 'inactive', 'event_id', eid,
            'event', case when hide_it then jsonb_build_object('event_id', eid, 'mine', false, 'can_manage', false) else brief end,
            'flyer', case when hide_it then null else fl end, 'diff', case when hide_it then null else diff end,
            'inactive', inact, 'can_reactivate', can_re, 'same_flyer', same_day,
            'options', (case when can_re then '["reactivate"]'::jsonb else '[]'::jsonb end)
                       || (case when same_day then '[]'::jsonb else '["new_event"]'::jsonb end) || '["cancel"]'::jsonb,
            'message', 'This looks like an event that is already on the site, but it is not showing right now.');
        end if;

        if cand->>'kind' = 'exact' and (cand->>'day_gap')::int = 0 then
          perform public.he_log_match(fp, eid, cand, 'duplicate');
          return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
            'options', case when manage then '["open","reread","replace_primary"]'::jsonb else '["open"]'::jsonb end,
            'message', 'Already posted. Nothing was added.');
        end if;
        if (cand->>'day_gap')::int > 0 then
          -- same file / picture a day off: probably a date fix or the next night. Ask; a new event is a click away.
          perform public.he_log_match(fp, eid, cand, 'ask_near_date');
          return jsonb_build_object('action', 'ask', 'kind', 'near_date', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
            'options', case when manage then '["replace_primary","add_promo","new_event","cancel"]'::jsonb else '["add_promo","new_event","cancel"]'::jsonb end,
            'preselect', 'new_event', 'message', 'This looks like the flyer of an event the day before or after.');
        end if;
        if cand->>'kind' = 'picture' then
          -- a version of one of the event's flyers
          -- more pixels (by 10%+), or the same pixels in a much bigger (less compressed) file
          bigger := coalesce((fp->>'width')::bigint * (fp->>'height')::bigint > coalesce((fl->>'width')::bigint * (fl->>'height')::bigint, 0) * 1.1, false)
                    or (coalesce((fp->>'width')::bigint * (fp->>'height')::bigint, 0) = coalesce((fl->>'width')::bigint * (fl->>'height')::bigint, -1)
                        and coalesce((fp->>'bytes')::bigint > coalesce((fl->>'bytes')::bigint, 0) * 1.25, false));
          if has_mat or has_add then
            if not manage then
              mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff || jsonb_build_object('replaces', fl), 'pending');
              perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'Updated flyer waiting for your OK', p_event->>'title');
              perform public.he_log_match(fp, eid, cand, 'pending_version');
              return jsonb_build_object('action', 'pending', 'event_id', eid, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
            end if;
            perform public.he_log_match(fp, eid, cand, 'ask_version');
            return jsonb_build_object('action', 'ask', 'kind', 'updated_version', 'event_id', eid, 'event', brief, 'flyer', fl, 'diff', diff,
              'options', '["replace_flyer","add_promo","cancel"]'::jsonb, 'preselect', 'replace_flyer',
              'message', 'An updated version of a flyer on this event.');
          end if;
          if bigger then
            if not manage then
              perform public.he_log_match(fp, eid, cand, 'duplicate_quality_non_owner');
              return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'higher', 'options', '["open"]'::jsonb,
                'message', 'Already posted (your copy is sharper; the owner can swap it in).');
            end if;
            perform public.he_log_match(fp, eid, cand, 'ask_quality');
            return jsonb_build_object('action', 'ask', 'kind', 'higher_quality', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'higher',
              'options', '["replace_flyer","cancel"]'::jsonb, 'preselect', 'replace_flyer', 'message', 'This looks like a higher-quality version. Replace?');
          end if;
          perform public.he_log_match(fp, eid, cand, 'duplicate_picture');
          return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', brief, 'flyer', fl, 'quality', 'same_or_lower',
            'options', case when manage then '["open","replace_flyer"]'::jsonb else '["open"]'::jsonb end, 'message', 'Already posted. Nothing was added.');
        end if;
        -- content match: a different flyer of the same event
        if not has_mat and not has_add then
          perform public.he_log_match(fp, eid, cand, 'nothing_new');
          return jsonb_build_object('action', 'nothing_new', 'event_id', eid, 'event', brief, 'diff', diff,
            'options', '["open","add_promo"]'::jsonb, 'message', 'This event already has everything on this flyer. Nothing was added.');
        end if;
        if not has_mat then
          if trusted then
            mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'approved');
            perform public.he_apply_additive(eid, diff, p_event, p_people, mid::text);
            if not manage then perform public.he_notify((select owner_id from public.events where id = eid), 'media_added', eid, mid, 'A flyer was added to your event', p_event->>'title'); end if;
            perform public.he_log_match(fp, eid, cand, 'added_promo');
            return jsonb_build_object('action', 'added_promo', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'undo', true,
              'message', 'Added to the promo flyers and merged the new details.');
          end if;
          mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
          perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'New flyer waiting for your OK', p_event->>'title');
          perform public.he_log_match(fp, eid, cand, 'pending');
          return jsonb_build_object('action', 'pending', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
        end if;
        -- material change
        if manage then
          perform public.he_log_match(fp, eid, cand, 'ask_material');
          return jsonb_build_object('action', 'ask', 'kind', 'material', 'event_id', eid, 'event', brief, 'diff', diff,
            'options', '["replace_primary","add_promo","cancel"]'::jsonb, 'preselect', 'replace_primary',
            'message', 'This flyer changes details of an event that''s already posted.');
        end if;
        mid := public.he_insert_promo(eid, p_event, p_fp, p_extracted, diff, 'pending');
        perform public.he_notify((select owner_id from public.events where id = eid), 'pending_media', eid, mid, 'A flyer with changed details is waiting for your OK', p_event->>'title');
        perform public.he_log_match(fp, eid, cand, 'pending_material');
        return jsonb_build_object('action', 'pending', 'event_id', eid, 'event', brief, 'media_id', mid, 'diff', diff, 'message', 'Sent to the event''s owner for approval.');
      end if;
    end if;

    -- new event
    v := public.publish_event(p_event, p_venue, p_people, p_corrections);
    eid := (v->>'event_id')::uuid;
    update public.events set owner_id = uid, primary_extracted = p_extracted where id = eid and (owner_id is null or owner_id = uid);
    perform public.he_apply_flyer_media(eid, p_fp);
    perform public.he_store_primary_fp(eid, p_fp);
    perform public.he_log_match(fp, eid, coalesce(cand, '{}'::jsonb), 'created');
    return v || jsonb_build_object('action', 'created', 'event_id', eid, 'message', 'Posted.');
  exception when unique_violation then
    -- lost a race (or the same file is already on that day / that event): report the existing one, post nothing
    select e.id into eid from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and f.sha256 = fp->>'sha256' and (day is null or public.he_event_day(e.event_date) = day) limit 1;
    return jsonb_build_object('action', 'duplicate', 'event_id', eid, 'event', case when eid is not null then public.he_event_brief(eid) end,
                              'options', '["open"]'::jsonb, 'message', 'Already posted. Nothing was added.');
  end;
end $function$
;

create or replace function public.reactivate_event(p_event_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e public.events; reasons text[]; b jsonb; a jsonb;
begin
  perform public.he_require_user();
  select * into e from public.events where id = p_event_id for update;
  if not found or e.removed_at is not null then raise exception 'That event no longer exists' using errcode = 'P0002'; end if;
  reasons := public.he_event_inactive_reasons(p_event_id);
  if cardinality(reasons) = 0 then
    return jsonb_build_object('event_id', p_event_id, 'reactivated', false, 'reasons', '[]'::jsonb);   -- already live: nothing to do
  end if;
  if not public.he_can_reactivate_event(p_event_id) then
    raise exception '%', case when reasons && array['hidden', 'archived'] then 'Only an admin can bring back a hidden or archived event'
                              else 'Only the event''s owner can reactivate it' end using errcode = '42501';
  end if;
  b := jsonb_build_object('status', e.status, 'status_reason', e.status_reason, 'is_hidden', coalesce(e.is_hidden, false),
                          'is_discontinued', coalesce(e.is_discontinued, false), 'hidden_reason', e.hidden_reason);
  update public.events
     set status = case when status in ('cancelled', 'postponed', 'hidden') then 'active' else status end,   -- a draft stays a draft
         is_hidden = false, is_discontinued = false, hidden_reason = null, hidden_at = null, hidden_batch = null
   where id = p_event_id;
  select jsonb_build_object('status', status, 'status_reason', status_reason, 'is_hidden', coalesce(is_hidden, false),
                            'is_discontinued', coalesce(is_discontinued, false), 'hidden_reason', hidden_reason)
    into a from public.events where id = p_event_id;
  perform public.he_audit('reactivate_event', p_event_id, b || jsonb_build_object('reasons', to_jsonb(reasons)), a,
                          coalesce(nullif(btrim(coalesce(p_reason, '')), ''), 'Reactivated from a flyer upload'));
  return jsonb_build_object('event_id', p_event_id, 'reactivated', true, 'reasons', to_jsonb(reasons), 'status', a->>'status');
end $$;

-- all internal: the app's only way in is submit_flyer (choice 'reactivate'), which calls reactivate_event; that checks the caller itself.
revoke all on function public.he_event_inactive_reasons(uuid), public.he_cand_flag(jsonb), public.he_can_reactivate_event(uuid) from public, anon, authenticated;
grant execute on function public.he_event_inactive_reasons(uuid), public.he_cand_flag(jsonb), public.he_can_reactivate_event(uuid) to service_role;
revoke all on function public.reactivate_event(uuid, text) from public, anon, authenticated;
grant execute on function public.reactivate_event(uuid, text) to service_role;
