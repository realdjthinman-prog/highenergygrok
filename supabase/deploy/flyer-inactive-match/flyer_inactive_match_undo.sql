-- Undo flyer_inactive_match.sql: puts he_find_candidate and he_private.submit_flyer_core back to the LIVE definitions read on 2026-12-11
-- (before this change), then drops what the migration added. Events that were reactivated stay reactivated (their audit rows stay too).
CREATE OR REPLACE FUNCTION public.he_find_candidate(p_event jsonb, p_people jsonb, p_venue jsonb, p_fp jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
     order by abs(public.he_event_day(e.event_date) - day), (f.kind = 'primary') desc limit 1;
    if found then return jsonb_build_object('kind', 'exact', 'event_id', r.id, 'day_gap', r.gap, 'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', 0)); end if;
  end if;
  -- 2. the same picture (dHash within the threshold) of any of the event's flyers
  if ph is not null then
    select e.id, abs(public.he_event_day(e.event_date) - day) gap, f.kind fk, f.media_id, public.he_hamming(f.phash, ph) d, f.width, f.height, f.bytes into r
      from public.events e cross join lateral public.he_event_flyers(e.id) f
     where e.removed_at is null and public.he_event_day(e.event_date) between day - win and day + win
       and public.he_hamming(f.phash, ph) <= thr
     order by public.he_hamming(f.phash, ph), abs(public.he_event_day(e.event_date) - day) limit 1;
    if found then return jsonb_build_object('kind', 'picture', 'event_id', r.id, 'day_gap', r.gap,
      'flyer', jsonb_build_object('kind', r.fk, 'media_id', r.media_id, 'distance', r.d, 'width', r.width, 'height', r.height, 'bytes', r.bytes)); end if;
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
   order by (public.norm_text(e.title) = tnorm) desc nulls last, e.created_at limit 1;
  if found then return jsonb_build_object('kind', 'content', 'event_id', r.id, 'day_gap', 0); end if;
  return jsonb_build_object('kind', 'none');
end $function$
;

CREATE OR REPLACE FUNCTION he_private.submit_flyer_core(p_event jsonb, p_venue jsonb DEFAULT NULL::jsonb, p_people jsonb DEFAULT '[]'::jsonb, p_corrections jsonb DEFAULT '[]'::jsonb, p_fp jsonb DEFAULT NULL::jsonb, p_extracted jsonb DEFAULT NULL::jsonb, p_choice jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare uid uuid; fp jsonb; cand jsonb; eid uuid; diff jsonb; manage boolean; trusted boolean; mid uuid; v jsonb; act text;
        has_mat boolean; has_add boolean; fl jsonb; bigger boolean; brief jsonb; day date;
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

drop function if exists public.reactivate_event(uuid, text);
drop function if exists public.he_can_reactivate_event(uuid);
drop function if exists public.he_cand_flag(jsonb);
drop function if exists public.he_event_inactive_reasons(uuid);
