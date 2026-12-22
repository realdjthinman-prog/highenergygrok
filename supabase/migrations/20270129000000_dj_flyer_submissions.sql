-- DJ flyer submissions + bulk past-event upload: STAGED, NOT APPLIED (needs owner's OK before running on prod).
-- Additive and idempotent: safe to run more than once.
--
-- What this migration adds:
--   1. public.events columns for DJ booking submissions & promoter/venue claiming:
--        submitted_by_dj_user_id, submitted_by_dj_person_id, dj_name_on_flyer, claimed_at, claimed_by.
--      DJ-submitted events are stored with owner_id = null and moderation_status = 'pending' (unless submitted by an admin),
--      so the DJ is linked to the lineup (event_people) while promoters/venues keep control of tickets, prices and edits
--      and can claim the event later.
--   2. public.dj_flyer_batches & public.dj_flyer_batch_items tables for single & bulk (up to 20) flyer uploads with
--      background analysis, duplicate detection, DJ name-on-flyer check, and explicit review/confirm before publishing.
--   3. Access helpers & triggers:
--        - he_can_submit_dj_flyer(p_uid): admin / promoter / venue OR active, non-suspended verified DJ.
--        - he_may_analyse(p_event_id): updated to allow he_can_submit_dj_flyer() so analyse-flyer works for verified DJs
--          with no edge function redeploy.
--        - he_events_default_owner(): leaves owner_id = null for DJ submissions while keeping live behavior for all other inserts.
--        - he_events_require_creator(): allows verified DJs ONLY to insert unowned ('dj_submission') events, independent of trigger order.
--        - he_events_abuse_insert(): keeps non-admin DJ submissions pending (even if the DJ holds user_roles / is a trusted poster)
--          while still blocking banned/restricted accounts.
--        - he_flyers_insert storage policy: allows verified DJs to upload flyers to their own u/<uid>/ folder.
--        - he_events_read_auth RLS policy: preserves he_hidden_ok() and lets the submitting DJ read their own submissions.
--        - my_access(): adds can_submit_dj_flyer and dj_person ({ id, name, handle }).
--   4. RPCs:
--        - dj_find_duplicate_events(p_flyer_hash, p_event_date, p_title, p_venue)
--        - dj_confirm_flyer_item(p_item_id, p_action, p_fields)  -- 'create_event' | 'link_lineup' | 'skip'
--        - claim_dj_submitted_event(p_event_id)                  -- verified promoter / venue / admin claims an unclaimed DJ event
--        - admin_list_pending_events / admin_review_event        -- keeps live signature & 'all' status, adds DJ metadata, notifies DJ

begin;

-- ───────────── 1. events columns, indexes & column grants ─────────────
alter table public.events add column if not exists submitted_by_dj_user_id uuid references auth.users(id) on delete set null;
alter table public.events add column if not exists submitted_by_dj_person_id uuid references public.people(id) on delete set null;
alter table public.events add column if not exists dj_name_on_flyer boolean;
alter table public.events add column if not exists claimed_at timestamptz;
alter table public.events add column if not exists claimed_by uuid references auth.users(id) on delete set null;

create index if not exists events_submitted_by_dj_user_idx
  on public.events (submitted_by_dj_user_id)
  where submitted_by_dj_user_id is not null;

create index if not exists events_unclaimed_dj_idx
  on public.events (submitted_by_dj_person_id)
  where submitted_by_dj_user_id is not null and owner_id is null and removed_at is null;

grant select (submitted_by_dj_person_id, dj_name_on_flyer, claimed_at) on public.events to anon, authenticated;
grant select (submitted_by_dj_user_id, claimed_by) on public.events to authenticated;

-- ───────────── 2. bulk batch tables ─────────────
create table if not exists public.dj_flyer_batches (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references auth.users(id) on delete cascade,
  dj_person_id      uuid references public.people(id) on delete set null,
  dj_name           text,
  booked_confirmed  boolean not null default true,
  status            text not null default 'queued'
                    check (status in ('queued', 'analyzing', 'ready', 'completed', 'failed')),
  total_count       integer not null default 0 check (total_count >= 0 and total_count <= 20),
  analyzed_count    integer not null default 0 check (analyzed_count >= 0),
  failed_count      integer not null default 0 check (failed_count >= 0),
  confirmed_count   integer not null default 0 check (confirmed_count >= 0),
  notified_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists dj_flyer_batches_user_created_idx
  on public.dj_flyer_batches (user_id, created_at desc);

create table if not exists public.dj_flyer_batch_items (
  id                  uuid primary key default gen_random_uuid(),
  batch_id            uuid not null references public.dj_flyer_batches(id) on delete cascade,
  user_id             uuid not null references auth.users(id) on delete cascade,
  sort_order          integer not null default 0,
  file_name           text,
  storage_path        text,
  flyer_url           text not null,
  flyer_hash          text,
  status              text not null default 'pending'
                      check (status in ('pending', 'analyzing', 'ready', 'confirmed', 'skipped', 'failed')),
  error_message       text,
  title               text,
  event_date          text,
  start_time          text,
  end_time            text,
  venue               text,
  venue_address       text,
  performers          text,
  promoter            text,
  description         text,
  ticket_price_raw    text,
  is_past             boolean not null default false,
  dj_name_found       boolean,
  duplicate_event_id  uuid references public.events(id) on delete set null,
  duplicate_match     jsonb,
  extracted_json      jsonb,
  action_taken        text check (action_taken is null or action_taken in ('create_event', 'link_lineup', 'skip')),
  result_event_id     uuid references public.events(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists dj_flyer_batch_items_batch_order_idx
  on public.dj_flyer_batch_items (batch_id, sort_order);

create index if not exists dj_flyer_batch_items_user_idx
  on public.dj_flyer_batch_items (user_id);

alter table public.dj_flyer_batches enable row level security;
alter table public.dj_flyer_batch_items enable row level security;

revoke all on public.dj_flyer_batches from anon, authenticated;
revoke all on public.dj_flyer_batch_items from anon, authenticated;
grant select on public.dj_flyer_batches to authenticated;
grant select on public.dj_flyer_batch_items to authenticated;

drop policy if exists dj_flyer_batches_own_read on public.dj_flyer_batches;
create policy dj_flyer_batches_own_read on public.dj_flyer_batches
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.he_is_admin()));

drop policy if exists dj_flyer_batch_items_own_read on public.dj_flyer_batch_items;
create policy dj_flyer_batch_items_own_read on public.dj_flyer_batch_items
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.he_is_admin()));

-- ───────────── 3. access helpers, triggers, storage policy & events RLS ─────────────
create or replace function public.he_can_submit_dj_flyer(p_uid uuid default auth.uid()) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select case
    when p_uid is null then false
    when p_uid is distinct from auth.uid() and not public.he_session_is_admin() then false
    else public.he_can_create(p_uid)
      or (
        public.he_user_status(p_uid) = 'active'
        and exists (select 1 from public.user_roles r where r.user_id = p_uid and r.role = 'dj')
        and not exists (select 1 from public.user_content_standing s where s.user_id = p_uid and s.suspended_at is not null)
      )
  end
$$;

create or replace function public.he_may_analyse(p_event_id uuid default null) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select auth.uid() is not null and (
    public.he_can_create(auth.uid())
    or public.he_can_submit_dj_flyer(auth.uid())
    or (p_event_id is not null and public.he_can_manage(p_event_id) and public.he_user_status(auth.uid()) = 'active')
  )
$$;

-- Keep DJ submissions unowned (owner_id = null) so promoters/venues can claim them later;
-- every other insert keeps the exact live default-owner behavior.
create or replace function public.he_events_default_owner() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.inserted_via = 'dj_submission' and new.submitted_by_dj_user_id is not null then
    new.owner_id := null;
    return new;
  end if;
  if new.owner_id is null and auth.uid() is not null then
    new.owner_id := auth.uid();
  end if;
  return new;
end $$;

-- Allow verified DJs ONLY to insert unowned ('dj_submission') events (independent of trigger order).
-- Ordinary DJs attempting a normal event insert still hit he_require_creator() and are rejected.
create or replace function public.he_events_require_creator() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.inserted_via = 'dj_submission'
     and new.submitted_by_dj_user_id is not null
     and (auth.uid() is null or new.submitted_by_dj_user_id = auth.uid() or public.he_session_is_admin())
     and (public.he_session_is_admin() or public.he_can_submit_dj_flyer(new.submitted_by_dj_user_id)) then
    new.owner_id := null;
    return new;
  end if;
  perform public.he_require_creator();
  return new;
end $$;

-- Keep live abuse/moderation rules for normal inserts, while ensuring non-admin DJ submissions
-- always stay pending (even when the DJ holds user_roles or is a trusted poster) and are still
-- blocked for banned/restricted accounts.
create or replace function public.he_events_abuse_insert() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid := auth.uid(); n integer;
begin
  if uid is null then return new; end if;                       -- SQL editor, service_role, importers: unchanged
  if public.he_is_admin() then return new; end if;              -- admins: no status, no cap, always approved (or explicit)
  perform pg_advisory_xact_lock(hashtext('he_post:' || uid::text));
  perform public.he_require_can_post(uid);
  if new.inserted_via = 'dj_submission' and new.submitted_by_dj_user_id is not null then
    select count(*) into n
      from public.events e
     where e.submitted_by_dj_user_id = uid
       and e.inserted_via = 'dj_submission'
       and e.created_at > now() - interval '24 hours';
    if n >= 50 then
      raise exception 'You can submit up to 50 DJ flyers every 24 hours, and you have reached that. Try again later.'
        using errcode = 'P0001', detail = 'he_post_cap';
    end if;
    new.moderation_status := 'pending';
    new.moderation_reason := null;
    new.moderated_by := null;
    new.moderated_at := null;
    return new;
  end if;
  select count(*) into n from public.events e where e.owner_id = uid and e.created_at > now() - interval '24 hours';
  if n >= public.he_daily_event_cap() then
    raise exception 'You can post up to % new events every 24 hours, and you have reached that. Try again later.', public.he_daily_event_cap()
      using errcode = 'P0001', detail = 'he_post_cap';
  end if;
  if public.he_is_trusted_poster(uid) then
    new.moderation_status := 'approved';
  else
    select count(*) into n from public.events e where e.owner_id = uid and e.moderation_status <> 'approved';
    if n >= public.he_new_account_pending_limit() then
      raise exception 'You already have % events waiting for an admin to approve them. You can post more once one is approved.', public.he_new_account_pending_limit()
        using errcode = 'P0001', detail = 'he_pending_limit';
    end if;
    new.moderation_status := 'pending';
  end if;
  new.moderation_reason := null; new.moderated_by := null; new.moderated_at := null;
  return new;
end $$;

-- Storage bucket 'flyers': let verified DJs upload flyers into their own u/<uid>/ folder too,
-- preserving the live storage.foldername(name) path check.
do $$
begin
  if to_regclass('storage.objects') is not null then
    drop policy if exists he_flyers_insert on storage.objects;
    create policy he_flyers_insert on storage.objects for insert to authenticated
      with check (
        bucket_id = 'flyers'
        and (storage.foldername(name))[1] = 'u'
        and (storage.foldername(name))[2] = ((select auth.uid())::text)
        and (public.he_can_create((select auth.uid())) or public.he_can_submit_dj_flyer((select auth.uid())))
      );
  end if;
end $$;

-- Let the submitting DJ view their own pending/rejected submissions while keeping live he_hidden_ok() semantics.
drop policy if exists he_events_read_auth on public.events;
create policy he_events_read_auth on public.events for select to authenticated
  using (
    (moderation_status = 'approved'
     or owner_id = (select auth.uid())
     or submitted_by_dj_user_id = (select auth.uid())
     or (select public.he_is_admin()))
    and (public.he_hidden_ok(is_hidden, owner_id)
         or submitted_by_dj_user_id = (select auth.uid()))
  );

-- Extend my_access() with can_submit_dj_flyer + dj_person while keeping all existing keys intact.
create or replace function public.my_access() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  pend jsonb;
  latest jsonb;
  dj_p jsonb;
begin
  if uid is null then raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in'; end if;
  select coalesce(jsonb_agg(public.he_role_request_json(r) order by r.created_at desc), '[]') into pend
    from public.role_requests r where r.user_id = uid and r.status = 'pending';
  select public.he_role_request_json(r) into latest from public.role_requests r where r.user_id = uid order by r.created_at desc limit 1;
  select jsonb_build_object('id', p.id, 'name', p.name, 'handle', p.handle) into dj_p
    from public.people p where p.auth_user_id = uid order by p.created_at asc limit 1;
  return jsonb_build_object(
    'can_create', public.he_can_create(uid),
    'can_submit_dj_flyer', public.he_can_submit_dj_flyer(uid),
    'is_admin', public.he_is_admin(),
    'roles', coalesce((select jsonb_agg(role order by role) from public.user_roles where user_id = uid), '[]'),
    'dj_person', dj_p,
    'pending_request', case when jsonb_array_length(pend) > 0 then pend->0 end,
    'pending_requests', pend,
    'latest_request', latest
  );
end $$;

-- ───────────── 4. duplicate lookup RPC ─────────────
create or replace function public.dj_find_duplicate_events(
  p_flyer_hash text default null,
  p_event_date text default null,
  p_title text default null,
  p_venue text default null
) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_hash text := nullif(btrim(coalesce(p_flyer_hash, '')), '');
  v_day date := null;
  v_title text := btrim(lower(regexp_replace(btrim(coalesce(p_title, '')), '[^a-z0-9]+', ' ', 'gi')));
  v_venue text := btrim(lower(regexp_replace(btrim(coalesce(p_venue, '')), '[^a-z0-9]+', ' ', 'gi')));
  out_rows jsonb;
begin
  if auth.uid() is not null and not public.he_session_is_admin() and not public.he_can_submit_dj_flyer(auth.uid()) then
    raise exception 'Verified DJs or creators only' using errcode = '42501', detail = 'he_cannot_create';
  end if;

  if btrim(coalesce(p_event_date, '')) ~ '^\d{4}-\d{2}-\d{2}' then
    begin
      v_day := left(btrim(p_event_date), 10)::date;
    exception when others then
      v_day := null;
    end;
  end if;

  with candidates as (
    select
      e.id,
      e.title,
      to_char(public.he_event_day(e.event_date), 'YYYY-MM-DD') as event_date,
      e.venue,
      e.flyer_url,
      e.moderation_status,
      case
        when v_hash is not null and e.flyer_hash = v_hash then 100
        when v_day is not null and public.he_event_day(e.event_date) = v_day
             and v_venue <> '' and btrim(lower(regexp_replace(coalesce(e.venue, ''), '[^a-z0-9]+', ' ', 'gi'))) = v_venue then 90
        when v_day is not null and public.he_event_day(e.event_date) = v_day
             and v_title <> '' and btrim(lower(regexp_replace(coalesce(e.title, ''), '[^a-z0-9]+', ' ', 'gi'))) = v_title then 88
        when v_day is not null and public.he_event_day(e.event_date) = v_day
             and v_venue <> '' and length(v_venue) >= 4
             and (lower(coalesce(e.venue, '')) like '%' || v_venue || '%' or v_venue like '%' || lower(coalesce(e.venue, '')) || '%')
             and coalesce(e.venue, '') <> '' then 75
        when v_day is not null and public.he_event_day(e.event_date) = v_day
             and v_title <> '' and length(v_title) >= 4
             and (lower(coalesce(e.title, '')) like '%' || v_title || '%' or v_title like '%' || lower(coalesce(e.title, '')) || '%')
             and coalesce(e.title, '') <> '' then 70
        else 0
      end as score,
      case
        when v_hash is not null and e.flyer_hash = v_hash then 'same_flyer'
        when v_day is not null and public.he_event_day(e.event_date) = v_day
             and v_venue <> '' and btrim(lower(regexp_replace(coalesce(e.venue, ''), '[^a-z0-9]+', ' ', 'gi'))) = v_venue then 'same_date_venue'
        else 'same_date_similar'
      end as reason
    from public.events e
    where e.removed_at is null
      and coalesce(e.moderation_status, 'approved') in ('approved', 'pending')
      and (
        (v_hash is not null and e.flyer_hash = v_hash)
        or (v_day is not null and public.he_event_day(e.event_date) = v_day)
      )
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id,
    'title', title,
    'event_date', event_date,
    'venue', venue,
    'flyer_url', flyer_url,
    'moderation_status', moderation_status,
    'score', score,
    'reason', reason
  ) order by score desc), '[]'::jsonb)
  into out_rows
  from (select * from candidates where score >= 70 order by score desc limit 3) top3;

  return out_rows;
end $$;

-- ───────────── 5. confirm batch item RPC (create_event | link_lineup | skip) ─────────────
create or replace function public.dj_confirm_flyer_item(
  p_item_id uuid,
  p_action text,
  p_fields jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  v_action text := lower(btrim(coalesce(p_action, '')));
  item public.dj_flyer_batch_items;
  batch public.dj_flyer_batches;
  v_dj_person_id uuid;
  v_dj_name text;
  v_title text;
  v_date text;
  v_event_ts timestamptz;
  v_flyer_hash text;
  v_start text;
  v_end text;
  v_venue text;
  v_venue_addr text;
  v_performers text;
  v_promoter text;
  v_desc text;
  v_price_raw text;
  v_requested_event_id uuid;
  v_target_event_id uuid;
  v_target_event public.events;
  v_new_event_id uuid;
  v_mod_status text;
  v_is_admin boolean;
  v_linked_existing boolean := false;
  v_remaining integer;
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in';
  end if;
  v_is_admin := public.he_is_admin();
  if not public.he_can_submit_dj_flyer(uid) then
    raise exception 'Only verified DJs, promoters, venues or admins can submit flyers'
      using errcode = '42501', detail = 'he_cannot_create';
  end if;
  if v_action not in ('create_event', 'link_lineup', 'skip') then
    raise exception 'Invalid action' using errcode = '22023', detail = 'bad_action';
  end if;

  select * into item from public.dj_flyer_batch_items where id = p_item_id for update;
  if not found then
    raise exception 'Batch item not found' using errcode = '22023', detail = 'not_found';
  end if;
  if item.user_id <> uid and not v_is_admin then
    raise exception 'Not your batch item' using errcode = '42501', detail = 'forbidden';
  end if;
  if item.status in ('confirmed', 'skipped') then
    return jsonb_build_object(
      'item_id', item.id,
      'status', item.status,
      'action_taken', item.action_taken,
      'result_event_id', item.result_event_id,
      'already_done', true
    );
  end if;

  select * into batch from public.dj_flyer_batches where id = item.batch_id for update;

  -- Resolve the DJ's verified person record (if they have claimed a /dj page).
  v_dj_person_id := batch.dj_person_id;
  v_dj_name := nullif(btrim(coalesce(batch.dj_name, '')), '');
  if v_dj_person_id is null then
    select p.id, p.name into v_dj_person_id, v_dj_name
      from public.people p where p.auth_user_id = item.user_id order by p.created_at asc limit 1;
  end if;

  if v_action = 'skip' then
    update public.dj_flyer_batch_items
       set status = 'skipped', action_taken = 'skip', updated_at = now()
     where id = item.id;
  elsif v_action = 'link_lineup' then
    v_requested_event_id := case
      when coalesce(p_fields->>'event_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
      then (p_fields->>'event_id')::uuid
      else null
    end;

    -- Restrict non-admins to the server-detected duplicate for this flyer item so a DJ cannot
    -- add themselves as confirmed to an arbitrary existing event by passing any event_id.
    if v_is_admin then
      v_target_event_id := coalesce(v_requested_event_id, item.duplicate_event_id);
      if v_target_event_id is null then
        raise exception 'Pick an existing event to join its lineup' using errcode = '22023', detail = 'missing_event_id';
      end if;
    else
      if item.duplicate_event_id is null then
        raise exception 'No matching existing event was detected for this flyer'
          using errcode = '42501', detail = 'no_detected_duplicate';
      end if;
      if v_requested_event_id is not null and v_requested_event_id <> item.duplicate_event_id then
        raise exception 'You can only link to the detected duplicate event for this flyer'
          using errcode = '42501', detail = 'duplicate_mismatch';
      end if;
      v_target_event_id := item.duplicate_event_id;
    end if;

    select * into v_target_event
      from public.events
     where id = v_target_event_id
       and removed_at is null
       and (v_is_admin or coalesce(moderation_status, 'approved') in ('approved', 'pending'));
    if not found then
      raise exception 'Existing event not found' using errcode = '22023', detail = 'event_not_found';
    end if;

    if v_dj_person_id is not null then
      insert into public.event_people (event_id, person_id, role, status, raw_name)
      values (v_target_event.id, v_dj_person_id, 'entertainer', 'confirmed', v_dj_name)
      on conflict (event_id, person_id, role) where event_id is not null do nothing;
    end if;

    -- Notify the event owner (if owned) or admins when a DJ links themselves to an existing event's lineup.
    if to_regclass('public.notifications') is not null then
      begin
        if v_target_event.owner_id is not null and v_target_event.owner_id <> uid then
          insert into public.notifications (user_id, kind, event_id, title, body)
          values (
            v_target_event.owner_id,
            'dj_lineup_claim',
            v_target_event.id,
            coalesce(v_dj_name, 'A verified DJ') || ' joined your event lineup',
            left(coalesce(v_target_event.title, 'Event'), 120)
              || case when coalesce(item.dj_name_found, false) = false then ' (name not detected on flyer)' else '' end
          );
        else
          insert into public.notifications (user_id, kind, event_id, title, body)
          select a.user_id, 'dj_lineup_claim', v_target_event.id,
                 coalesce(v_dj_name, 'A verified DJ') || ' added themselves to a lineup',
                 left(coalesce(v_target_event.title, 'Event'), 120)
                   || case when coalesce(item.dj_name_found, false) = false then ' (name not detected on flyer)' else '' end
            from public.app_admins a where a.user_id <> uid;
        end if;
      exception when others then null;
      end;
    end if;

    update public.dj_flyer_batch_items
       set status = 'confirmed', action_taken = 'link_lineup', result_event_id = v_target_event.id, updated_at = now()
     where id = item.id;
    v_new_event_id := v_target_event.id;
    v_mod_status := v_target_event.moderation_status;

  else
    -- v_action = 'create_event'
    v_title := nullif(btrim(coalesce(p_fields->>'title', item.title, '')), '');
    v_date := nullif(btrim(coalesce(p_fields->>'event_date', item.event_date, '')), '');
    v_start := nullif(btrim(coalesce(p_fields->>'start_time', item.start_time, '')), '');
    v_end := nullif(btrim(coalesce(p_fields->>'end_time', item.end_time, '')), '');
    v_venue := nullif(btrim(coalesce(p_fields->>'venue', item.venue, '')), '');
    v_venue_addr := nullif(btrim(coalesce(p_fields->>'venue_address', item.venue_address, '')), '');
    v_performers := nullif(btrim(coalesce(p_fields->>'performers', item.performers, '')), '');
    v_promoter := nullif(btrim(coalesce(p_fields->>'promoter', item.promoter, '')), '');
    v_desc := nullif(btrim(coalesce(p_fields->>'description', item.description, '')), '');
    v_price_raw := nullif(btrim(coalesce(p_fields->>'ticket_price_raw', item.ticket_price_raw, '')), '');

    -- Parse YYYY-MM-DD text into UTC-midnight timestamptz to match public.events.event_date.
    v_event_ts := null;
    if v_date is not null then
      if v_date ~ '^\d{4}-\d{2}-\d{2}' then
        begin
          v_date := left(v_date, 10);
          v_event_ts := (v_date::date::timestamp at time zone 'UTC');
        exception when others then
          raise exception 'Invalid event_date: expected YYYY-MM-DD' using errcode = '22007', detail = 'bad_event_date';
        end;
      else
        raise exception 'Invalid event_date: expected YYYY-MM-DD' using errcode = '22007', detail = 'bad_event_date';
      end if;
    end if;

    v_flyer_hash := case
      when lower(btrim(coalesce(item.flyer_hash, ''))) ~ '^[0-9a-f]{64}$' then lower(btrim(item.flyer_hash))
      else null
    end;

    -- Ensure the DJ's verified stage name is included in performers text if not already present.
    if v_dj_name is not null then
      if v_performers is null then
        v_performers := v_dj_name;
      elsif position(lower(v_dj_name) in lower(v_performers)) = 0 then
        v_performers := v_performers || ', ' || v_dj_name;
      end if;
    end if;

    -- All non-admin DJ submissions go to the moderation queue first (admins may auto-approve).
    v_mod_status := case when v_is_admin then 'approved' else 'pending' end;

    -- Never label a missing price as Free: ticket_price stays null; only ticket_price_raw keeps printed price text.
    -- If the exact flyer hash + event day already exists (events_flyer_hash_day_uniq), link to that event instead of failing.
    begin
      insert into public.events (
        title, description, flyer_url, venue, venue_address,
        event_date, start_time, end_time,
        ticket_price, ticket_price_raw,
        promoter, performers,
        owner_id, submitted_by_dj_user_id, submitted_by_dj_person_id, dj_name_on_flyer,
        moderation_status, inserted_via,
        flyer_hash, primary_extracted,
        rsvp_enabled, sell_tickets
      ) values (
        v_title, v_desc, item.flyer_url, v_venue, v_venue_addr,
        v_event_ts, v_start, v_end,
        null, v_price_raw,
        v_promoter, v_performers,
        null, item.user_id, v_dj_person_id, item.dj_name_found,
        v_mod_status, 'dj_submission',
        v_flyer_hash, item.extracted_json,
        false, false
      ) returning id, moderation_status into v_new_event_id, v_mod_status;
    exception when unique_violation then
      if v_flyer_hash is not null then
        select * into v_target_event
          from public.events
         where flyer_hash = v_flyer_hash
           and public.he_event_day(event_date) is not distinct from public.he_event_day(v_event_ts)
           and removed_at is null
         limit 1;
      end if;
      if v_target_event.id is null then
        raise;
      end if;
      v_linked_existing := true;
      v_action := 'link_lineup';
      v_new_event_id := v_target_event.id;
      v_mod_status := v_target_event.moderation_status;
    end;

    if v_dj_person_id is not null then
      insert into public.event_people (event_id, person_id, role, status, raw_name)
      values (v_new_event_id, v_dj_person_id, 'entertainer', 'confirmed', v_dj_name)
      on conflict (event_id, person_id, role) where event_id is not null do nothing;
    end if;

    if v_linked_existing then
      if to_regclass('public.notifications') is not null then
        begin
          if v_target_event.owner_id is not null and v_target_event.owner_id <> uid then
            insert into public.notifications (user_id, kind, event_id, title, body)
            values (
              v_target_event.owner_id,
              'dj_lineup_claim',
              v_target_event.id,
              coalesce(v_dj_name, 'A verified DJ') || ' joined your event lineup',
              left(coalesce(v_target_event.title, 'Event'), 120)
                || case when coalesce(item.dj_name_found, false) = false then ' (name not detected on flyer)' else '' end
            );
          else
            insert into public.notifications (user_id, kind, event_id, title, body)
            select a.user_id, 'dj_lineup_claim', v_target_event.id,
                   coalesce(v_dj_name, 'A verified DJ') || ' added themselves to a lineup',
                   left(coalesce(v_target_event.title, 'Event'), 120)
                     || case when coalesce(item.dj_name_found, false) = false then ' (name not detected on flyer)' else '' end
              from public.app_admins a where a.user_id <> uid;
          end if;
        exception when others then null;
        end;
      end if;

      update public.dj_flyer_batch_items
         set status = 'confirmed',
             action_taken = 'link_lineup',
             duplicate_event_id = coalesce(item.duplicate_event_id, v_target_event.id),
             result_event_id = v_target_event.id,
             updated_at = now()
       where id = item.id;
    else
      -- Notify admins about pending DJ submission (with clear warning if DJ name wasn't found on flyer).
      if v_mod_status = 'pending' and to_regclass('public.notifications') is not null then
        begin
          insert into public.notifications (user_id, kind, event_id, title, body)
          select a.user_id, 'dj_submission_pending', v_new_event_id,
                 'DJ flyer waiting for approval',
                 coalesce(v_dj_name, 'DJ') || ' submitted ' || left(coalesce(v_title, 'Untitled event'), 90)
                   || case when coalesce(item.dj_name_found, false) = false then ' · DJ name not detected on flyer' else '' end
            from public.app_admins a;
        exception when others then null;
        end;
      end if;

      update public.dj_flyer_batch_items
         set status = 'confirmed',
             action_taken = 'create_event',
             result_event_id = v_new_event_id,
             title = v_title,
             event_date = v_date,
             start_time = v_start,
             end_time = v_end,
             venue = v_venue,
             venue_address = v_venue_addr,
             performers = v_performers,
             promoter = v_promoter,
             description = v_desc,
             ticket_price_raw = v_price_raw,
             updated_at = now()
       where id = item.id;
    end if;
  end if;

  -- Recompute batch progress
  select count(*) into v_remaining
    from public.dj_flyer_batch_items
   where batch_id = item.batch_id and status in ('pending', 'analyzing', 'ready');

  update public.dj_flyer_batches
     set confirmed_count = (
           select count(*) from public.dj_flyer_batch_items
            where batch_id = item.batch_id and status = 'confirmed'
         ),
         status = case when v_remaining = 0 then 'completed' else status end,
         updated_at = now()
   where id = item.batch_id;

  return jsonb_build_object(
    'item_id', item.id,
    'status', case when v_action = 'skip' then 'skipped' else 'confirmed' end,
    'action_taken', v_action,
    'result_event_id', v_new_event_id,
    'moderation_status', v_mod_status,
    'linked_existing', v_linked_existing
  );
end $$;

-- ───────────── 6. promoter / venue claim RPC ─────────────
create or replace function public.claim_dj_submitted_event(p_event_id uuid) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  uid uuid := auth.uid();
  ev public.events;
  claimer_name text;
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '42501', detail = 'sign_in';
  end if;
  if not public.he_can_create(uid) then
    raise exception 'Only verified promoters, venues, or admins can claim an event'
      using errcode = '42501', detail = 'he_cannot_create';
  end if;

  select * into ev from public.events where id = p_event_id for update;
  if not found or ev.removed_at is not null then
    raise exception 'Event not found' using errcode = '22023', detail = 'not_found';
  end if;
  if ev.submitted_by_dj_user_id is null then
    raise exception 'This event is not a DJ submission' using errcode = '22023', detail = 'not_claimable';
  end if;
  if ev.owner_id is not null then
    raise exception 'This event has already been claimed' using errcode = '22023', detail = 'already_claimed';
  end if;

  update public.events
     set owner_id = uid,
         claimed_at = now(),
         claimed_by = uid,
         updated_at = now()
   where id = ev.id;

  perform public.he_audit(
    'claim_dj_event',
    ev.id,
    jsonb_build_object('owner_id', null, 'submitted_by_dj_user_id', ev.submitted_by_dj_user_id),
    jsonb_build_object('owner_id', uid),
    'Promoter/venue claimed DJ-submitted event'
  );

  select public.he_user_display_name(uid) into claimer_name;

  if to_regclass('public.notifications') is not null then
    begin
      if ev.submitted_by_dj_user_id <> uid then
        insert into public.notifications (user_id, kind, event_id, title, body)
        values (
          ev.submitted_by_dj_user_id,
          'dj_event_claimed',
          ev.id,
          'Your shared flyer was claimed',
          coalesce(claimer_name, 'A verified promoter or venue') || ' claimed ' || left(coalesce(ev.title, 'your event'), 100) || '. You are still on the lineup.'
        );
      end if;
      insert into public.notifications (user_id, kind, event_id, title, body)
      select a.user_id, 'dj_event_claimed', ev.id,
             'DJ-submitted event claimed',
             coalesce(claimer_name, 'Promoter/venue') || ' claimed ' || left(coalesce(ev.title, 'event'), 100)
        from public.app_admins a where a.user_id <> uid;
    exception when others then null;
    end;
  end if;

  return jsonb_build_object('event_id', ev.id, 'owner_id', uid, 'claimed_at', now());
end $$;

-- ───────────── 7. admin moderation queue updates ─────────────
-- Drop and recreate admin_list_pending_events keeping the EXACT live return signature,
-- column order, types, and 'all' status behavior, only appending DJ submission metadata columns.
drop function if exists public.admin_list_pending_events(text, integer, integer);
create or replace function public.admin_list_pending_events(
  p_status text default 'pending',
  p_limit integer default 50,
  p_offset integer default 0
) returns table (
  event_id uuid,
  title text,
  event_day date,
  venue text,
  description text,
  flyer_url text,
  flyer_media_type text,
  moderation_status text,
  moderation_reason text,
  created_at timestamptz,
  owner_id uuid,
  owner_email text,
  owner_name text,
  owner_status text,
  owner_events_total integer,
  owner_events_approved integer,
  submitted_by_dj_user_id uuid,
  submitted_by_dj_person_id uuid,
  submitted_by_dj_name text,
  dj_name_on_flyer boolean,
  inserted_via text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  s text := lower(coalesce(nullif(btrim(p_status), ''), 'pending'));
begin
  perform public.he_require_admin();
  if s not in ('pending', 'rejected', 'all') then
    raise exception 'status must be pending, rejected or all' using errcode = '22023', detail = 'bad_status';
  end if;
  return query
    select
      e.id,
      e.title::text,
      public.he_event_day(e.event_date),
      e.venue::text,
      e.description::text,
      e.flyer_url::text,
      e.flyer_media_type::text,
      e.moderation_status,
      e.moderation_reason,
      e.created_at,
      e.owner_id,
      public.he_user_contact(coalesce(e.owner_id, e.submitted_by_dj_user_id)),
      public.he_user_display_name(coalesce(e.owner_id, e.submitted_by_dj_user_id)),
      public.he_user_status(coalesce(e.owner_id, e.submitted_by_dj_user_id)),
      (select count(*)::integer from public.events x
        where (x.owner_id = coalesce(e.owner_id, e.submitted_by_dj_user_id)
               or x.submitted_by_dj_user_id = coalesce(e.owner_id, e.submitted_by_dj_user_id))
          and x.removed_at is null),
      (select count(*)::integer from public.events x
        where (x.owner_id = coalesce(e.owner_id, e.submitted_by_dj_user_id)
               or x.submitted_by_dj_user_id = coalesce(e.owner_id, e.submitted_by_dj_user_id))
          and x.moderation_status = 'approved'
          and x.removed_at is null),
      e.submitted_by_dj_user_id,
      e.submitted_by_dj_person_id,
      (select p.name::text from public.people p where p.id = e.submitted_by_dj_person_id),
      e.dj_name_on_flyer,
      e.inserted_via::text
    from public.events e
    where e.removed_at is null
      and (case s when 'all' then e.moderation_status <> 'approved' else e.moderation_status = s end)
    order by e.created_at, e.id
    limit least(greatest(coalesce(p_limit, 50), 1), 200)
    offset greatest(coalesce(p_offset, 0), 0);
end $$;

-- Update admin_review_event so approving/rejecting a DJ submission notifies submitted_by_dj_user_id when owner_id is null.
create or replace function public.admin_review_event(
  p_event_id uuid,
  p_decision text,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  d text := lower(btrim(coalesce(p_decision, '')));
  n text := nullif(btrim(coalesce(p_note, '')), '');
  ev public.events;
  was_trusted boolean;
  notify_uid uuid;
begin
  perform public.he_require_admin();
  if d not in ('approved', 'rejected') then raise exception 'Decision must be approved or rejected' using errcode = '22023', detail = 'bad_decision'; end if;
  if n is not null and length(n) > 500 then raise exception 'The note can be up to 500 characters' using errcode = '22023', detail = 'note_too_long'; end if;
  select * into ev from public.events where id = p_event_id for update;
  if not found then raise exception 'Event not found' using errcode = '22023', detail = 'not_found'; end if;
  if ev.moderation_status = d then return jsonb_build_object('event_id', ev.id, 'moderation_status', d, 'changed', false); end if;
  if d = 'rejected' and ev.moderation_status <> 'pending' then
    raise exception 'Only an event that is waiting can be rejected' using errcode = '22023', detail = 'not_pending';
  end if;
  was_trusted := case when ev.owner_id is not null then public.he_is_trusted_poster(ev.owner_id) else false end;
  update public.events set moderation_status = d, moderation_reason = n, moderated_by = auth.uid(), moderated_at = now() where id = ev.id;
  perform public.he_audit('review_event', ev.id,
    jsonb_build_object('moderation_status', ev.moderation_status),
    jsonb_build_object('moderation_status', d, 'owner_id', ev.owner_id, 'submitted_by_dj_user_id', ev.submitted_by_dj_user_id), n);
  notify_uid := coalesce(ev.owner_id, ev.submitted_by_dj_user_id);
  if to_regclass('public.notifications') is not null and notify_uid is not null then
    begin
      insert into public.notifications (user_id, kind, event_id, title, body)
      values (
        notify_uid,
        'event_review',
        ev.id,
        case d when 'approved' then 'Your event is live' else 'Your event was not approved' end,
        left(coalesce(ev.title, ''), 120) || case when n is not null then ' — ' || n else '' end
      );
    exception when others then null;
    end;
  end if;
  return jsonb_build_object(
    'event_id', ev.id,
    'moderation_status', d,
    'changed', true,
    'owner_id', ev.owner_id,
    'submitted_by_dj_user_id', ev.submitted_by_dj_user_id,
    'owner_now_trusted', d = 'approved' and ev.owner_id is not null and not was_trusted
  );
end $$;

-- ───────────── 8. function privileges ─────────────
revoke all on function
  public.he_events_default_owner(),
  public.he_events_require_creator(),
  public.he_events_abuse_insert(),
  public.he_can_submit_dj_flyer(uuid),
  public.he_may_analyse(uuid),
  public.my_access(),
  public.dj_find_duplicate_events(text, text, text, text),
  public.dj_confirm_flyer_item(uuid, text, jsonb),
  public.claim_dj_submitted_event(uuid),
  public.admin_list_pending_events(text, integer, integer),
  public.admin_review_event(uuid, text, text)
from public, anon, authenticated;

grant execute on function
  public.he_events_default_owner(),
  public.he_events_require_creator(),
  public.he_events_abuse_insert()
to service_role;

grant execute on function
  public.he_can_submit_dj_flyer(uuid),
  public.he_may_analyse(uuid),
  public.my_access(),
  public.dj_find_duplicate_events(text, text, text, text),
  public.dj_confirm_flyer_item(uuid, text, jsonb),
  public.claim_dj_submitted_event(uuid),
  public.admin_list_pending_events(text, integer, integer),
  public.admin_review_event(uuid, text, text)
to authenticated, service_role;

commit;
