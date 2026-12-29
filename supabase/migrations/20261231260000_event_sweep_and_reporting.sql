-- Auto-growing event sweep pipeline, source list, review queue, and public event reporting.
-- DO NOT APPLY WITHOUT OWNER APPROVAL.

-- 1. Events columns for sweep provenance and report auto-hiding
alter table public.events
  add column if not exists hidden_by_reports boolean not null default false,
  add column if not exists source text,
  add column if not exists source_url text;

-- Allow public/signed-in readers to inspect hidden_by_reports (source/source_url stay admin/service-only).
grant select (hidden_by_reports) on public.events to anon, authenticated;

create index if not exists idx_events_source_url
  on public.events (source_url)
  where source_url is not null;

create index if not exists idx_events_source_created
  on public.events (source, created_at desc)
  where source is not null;

create index if not exists idx_events_hidden_by_reports
  on public.events (id)
  where hidden_by_reports = true;

-- Keep public.events_feed in sync with hidden_by_reports
create or replace view public.events_feed with (security_invoker = true) as
 WITH tz AS (
         SELECT pg_timezone_names.name
           FROM pg_timezone_names
        ), vis AS (
         SELECT e.id,
            e.title,
            e.description,
            e.flyer_url,
            e.venue,
            e.venue_address,
            e.event_date,
            e.start_time,
            e.end_time,
            e.ticket_price,
            e.ticket_url,
            e.category,
            e.promoter,
            e.performers,
            e.special_details,
            e.slug,
            e.status,
            e.is_featured,
            e.created_by,
            e.created_at,
            e.updated_at,
            e.facebook_post_url,
            e.instagram_post_url,
            e.x_post_url,
            e.share_count,
            e.ticket_pricing_tiers,
            e.ticketing_mode,
            e.raw_date_text,
            e.event_tz,
            e.starts_at,
            e.ends_at,
            e.needs_review,
            e.legacy_id,
            e.legacy_created_by,
            e.legacy_created_at,
            e.flyer_original_url,
            e.video_url,
            e.flyer_designer,
            e.table_reservation_info,
            e.ticket_price_raw,
            e.is_hidden,
            e.is_recurring,
            e.recurring_frequency,
            e.recurring_day_of_week,
            e.recurring_monthly_ordinal,
            e.recurrence_end_date,
            e.parent_legacy_id,
            e.recurring_group_id,
            e.is_discontinued,
            e.dominant_colors,
            e.blur_data_url,
            e.visual_style,
            e.layout_style,
            e.import_notes,
            e.legacy_extra,
            e.venue_id,
            e.main_page_status,
            e.status_changed_at,
            COALESCE(NULLIF(btrim(e.recurring_group_id), ''::text), e.id::text) AS series_key,
            (e.event_date AT TIME ZONE 'UTC'::text)::date AS event_day,
            COALESCE(tz.name, 'America/Detroit'::text) AS zone,
            he_parse_time(e.start_time) AS st,
            he_parse_time(e.end_time) AS et
           FROM events e
             LEFT JOIN tz ON tz.name = e.event_tz
          WHERE COALESCE(e.is_hidden, false) = false AND COALESCE(e.hidden_by_reports, false) = false AND COALESCE(e.is_discontinued, false) = false AND COALESCE(e.main_page_status, 'approved'::text) = 'approved'::text AND (e.status IS NULL OR e.status = 'active'::text OR (e.status = ANY (ARRAY['postponed'::text, 'cancelled'::text])) AND e.status_changed_at > (now() - '48:00:00'::interval))
        ), timed AS (
         SELECT v.id,
            v.title,
            v.description,
            v.flyer_url,
            v.venue,
            v.venue_address,
            v.event_date,
            v.start_time,
            v.end_time,
            v.ticket_price,
            v.ticket_url,
            v.category,
            v.promoter,
            v.performers,
            v.special_details,
            v.slug,
            v.status,
            v.is_featured,
            v.created_by,
            v.created_at,
            v.updated_at,
            v.facebook_post_url,
            v.instagram_post_url,
            v.x_post_url,
            v.share_count,
            v.ticket_pricing_tiers,
            v.ticketing_mode,
            v.raw_date_text,
            v.event_tz,
            v.starts_at,
            v.ends_at,
            v.needs_review,
            v.legacy_id,
            v.legacy_created_by,
            v.legacy_created_at,
            v.flyer_original_url,
            v.video_url,
            v.flyer_designer,
            v.table_reservation_info,
            v.ticket_price_raw,
            v.is_hidden,
            v.is_recurring,
            v.recurring_frequency,
            v.recurring_day_of_week,
            v.recurring_monthly_ordinal,
            v.recurrence_end_date,
            v.parent_legacy_id,
            v.recurring_group_id,
            v.is_discontinued,
            v.dominant_colors,
            v.blur_data_url,
            v.visual_style,
            v.layout_style,
            v.import_notes,
            v.legacy_extra,
            v.venue_id,
            v.main_page_status,
            v.status_changed_at,
            v.series_key,
            v.event_day,
            v.zone,
            v.st,
            v.et,
                CASE
                    WHEN v.ends_at IS NOT NULL THEN v.ends_at
                    WHEN v.starts_at IS NOT NULL THEN v.starts_at + '05:00:00'::interval
                    WHEN v.st IS NOT NULL THEN ((v.event_day + v.st) AT TIME ZONE v.zone) +
                    CASE
                        WHEN v.et IS NULL THEN '05:00:00'::interval
                        WHEN v.et <= v.st THEN v.et - v.st + '24:00:00'::interval
                        ELSE v.et - v.st
                    END
                    ELSE ((v.event_day + 1)::timestamp without time zone AT TIME ZONE v.zone)
                END AS ends_estimate
           FROM vis v
        ), flagged AS (
         SELECT t.id,
            t.title,
            t.description,
            t.flyer_url,
            t.venue,
            t.venue_address,
            t.event_date,
            t.start_time,
            t.end_time,
            t.ticket_price,
            t.ticket_url,
            t.category,
            t.promoter,
            t.performers,
            t.special_details,
            t.slug,
            t.status,
            t.is_featured,
            t.created_by,
            t.created_at,
            t.updated_at,
            t.facebook_post_url,
            t.instagram_post_url,
            t.x_post_url,
            t.share_count,
            t.ticket_pricing_tiers,
            t.ticketing_mode,
            t.raw_date_text,
            t.event_tz,
            t.starts_at,
            t.ends_at,
            t.needs_review,
            t.legacy_id,
            t.legacy_created_by,
            t.legacy_created_at,
            t.flyer_original_url,
            t.video_url,
            t.flyer_designer,
            t.table_reservation_info,
            t.ticket_price_raw,
            t.is_hidden,
            t.is_recurring,
            t.recurring_frequency,
            t.recurring_day_of_week,
            t.recurring_monthly_ordinal,
            t.recurrence_end_date,
            t.parent_legacy_id,
            t.recurring_group_id,
            t.is_discontinued,
            t.dominant_colors,
            t.blur_data_url,
            t.visual_style,
            t.layout_style,
            t.import_notes,
            t.legacy_extra,
            t.venue_id,
            t.main_page_status,
            t.status_changed_at,
            t.series_key,
            t.event_day,
            t.zone,
            t.st,
            t.et,
            t.ends_estimate,
            t.ends_estimate > now() AS is_upcoming,
            row_number() OVER w AS occurrence_index,
            count(*) OVER (PARTITION BY t.series_key) AS series_count,
            count(*) FILTER (WHERE t.ends_estimate > now()) OVER (PARTITION BY t.series_key) AS series_upcoming_count,
            min(t.event_day) OVER (PARTITION BY t.series_key) AS series_first_date,
            max(t.event_day) OVER (PARTITION BY t.series_key) AS series_last_date,
            lag(t.id) OVER w AS prev_occurrence_id,
            lag(t.event_day) OVER w AS prev_occurrence_date,
            lead(t.id) OVER w AS next_occurrence_id,
            lead(t.event_day) OVER w AS next_occurrence_date
           FROM timed t
          WINDOW w AS (PARTITION BY t.series_key ORDER BY t.event_day, t.st, t.id)
        )
 SELECT DISTINCT ON (series_key) id,
    title,
    description,
    flyer_url,
    venue,
    venue_address,
    event_date,
    start_time,
    end_time,
    ticket_price,
    ticket_url,
    category,
    promoter,
    performers,
    special_details,
    slug,
    status,
    is_featured,
    created_by,
    created_at,
    updated_at,
    facebook_post_url,
    instagram_post_url,
    x_post_url,
    share_count,
    ticket_pricing_tiers,
    ticketing_mode,
    raw_date_text,
    event_tz,
    starts_at,
    ends_at,
    needs_review,
    legacy_id,
    legacy_created_by,
    legacy_created_at,
    flyer_original_url,
    video_url,
    flyer_designer,
    table_reservation_info,
    ticket_price_raw,
    is_hidden,
    is_recurring,
    recurring_frequency,
    recurring_day_of_week,
    recurring_monthly_ordinal,
    recurrence_end_date,
    parent_legacy_id,
    recurring_group_id,
    is_discontinued,
    dominant_colors,
    blur_data_url,
    visual_style,
    layout_style,
    import_notes,
    legacy_extra,
    venue_id,
    main_page_status,
    status_changed_at,
    series_key,
    event_day,
    zone,
    st,
    et,
    ends_estimate,
    is_upcoming,
    occurrence_index,
    series_count,
    series_upcoming_count,
    series_first_date,
    series_last_date,
    prev_occurrence_id,
    prev_occurrence_date,
    next_occurrence_id,
    next_occurrence_date
   FROM flagged f
  ORDER BY series_key, is_upcoming DESC, (
        CASE
            WHEN is_upcoming THEN event_day
            ELSE NULL::date
        END), event_day DESC, st, id;;

-- 2. Discovery sources (growing list of DJ/promoter/venue/sound/listing accounts)
create table if not exists public.discovery_sources (
  id uuid primary key default gen_random_uuid(),
  handle text not null,
  platform text not null default 'instagram'
    check (platform in ('instagram', 'facebook', 'web', 'eventbrite', 'other')),
  kind text not null default 'promoter'
    check (kind in ('dj', 'promoter', 'venue', 'sound', 'listing')),
  city text,
  status text not null default 'active'
    check (status in ('active', 'dormant', 'disabled')),
  last_event_at timestamptz,
  last_checked_at timestamptz,
  added_by text not null default 'seed',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_discovery_sources_platform_handle unique (platform, handle)
);

create index if not exists idx_discovery_sources_status_checked
  on public.discovery_sources (status, last_checked_at asc nulls first);

create index if not exists idx_discovery_sources_city
  on public.discovery_sources (city)
  where city is not null;

alter table public.discovery_sources enable row level security;

drop policy if exists discovery_sources_admin_all on public.discovery_sources;
create policy discovery_sources_admin_all on public.discovery_sources
  for all to authenticated
  using (public.he_is_admin())
  with check (public.he_is_admin());

-- Mark active sources dormant when they have produced no events in 60 days.
create or replace function public.refresh_dormant_discovery_sources()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer := 0;
begin
  update public.discovery_sources
     set status = 'dormant',
         updated_at = now()
   where status = 'active'
     and coalesce(last_event_at, created_at) < now() - interval '60 days';
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

grant execute on function public.refresh_dormant_discovery_sources() to authenticated, service_role;

-- 3. Event review queue (shaky / unconfirmed / ambiguous discovered events)
create table if not exists public.event_review_queue (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'pending'
    check (status in ('pending', 'published', 'discarded')),
  reason text not null,
  title text,
  event_date date,
  start_time text,
  end_time text,
  venue_name text,
  venue_address text,
  city text,
  price_text text,
  age_restriction text,
  flyer_url text,
  source_permalink text,
  source_handle text,
  payload jsonb not null default '{}'::jsonb,
  published_event_id uuid references public.events(id) on delete set null,
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_event_review_queue_status_created
  on public.event_review_queue (status, created_at desc);

create index if not exists idx_event_review_queue_permalink
  on public.event_review_queue (source_permalink)
  where source_permalink is not null;

create index if not exists idx_event_review_queue_published_event
  on public.event_review_queue (published_event_id)
  where published_event_id is not null;

alter table public.event_review_queue enable row level security;

drop policy if exists event_review_queue_admin_all on public.event_review_queue;
create policy event_review_queue_admin_all on public.event_review_queue
  for all to authenticated
  using (public.he_is_admin())
  with check (public.he_is_admin());

-- 4. Public event reports (works signed in or signed out via security-definer RPC only)
create table if not exists public.event_reports (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  reason text not null
    check (reason in ('wrong_date', 'cancelled', 'not_afro_caribbean', 'duplicate', 'other')),
  note text check (note is null or char_length(note) <= 500),
  reporter_user_id uuid,
  reporter_key text not null,
  status text not null default 'open'
    check (status in ('open', 'cleared', 'actioned')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_event_reports_event_status
  on public.event_reports (event_id, status, created_at desc);

create index if not exists idx_event_reports_reporter_recent
  on public.event_reports (reporter_key, created_at desc);

create unique index if not exists uq_event_reports_open_per_reporter
  on public.event_reports (event_id, reporter_key)
  where status = 'open';

alter table public.event_reports enable row level security;

-- Public cannot insert/select directly; admins can read and update.
drop policy if exists event_reports_admin_read on public.event_reports;
create policy event_reports_admin_read on public.event_reports
  for select to authenticated
  using (public.he_is_admin());

drop policy if exists event_reports_admin_update on public.event_reports;
create policy event_reports_admin_update on public.event_reports
  for update to authenticated
  using (public.he_is_admin())
  with check (public.he_is_admin());

-- Public submission RPC: rate-limited, deduplicated per distinct reporter, auto-hides at 2 distinct open reports.
create or replace function public.submit_event_report(
  p_event_id uuid,
  p_reason text,
  p_note text default null,
  p_reporter_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_reason text := lower(btrim(coalesce(p_reason, '')));
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_key text;
  v_recent integer := 0;
  v_inserted uuid;
  v_open_count integer := 0;
  v_hidden boolean := false;
begin
  if p_event_id is null or not exists (
    select 1 from public.events where id = p_event_id and removed_at is null
  ) then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  if v_reason not in ('wrong_date', 'cancelled', 'not_afro_caribbean', 'duplicate', 'other') then
    raise exception 'invalid_reason' using errcode = '22023';
  end if;

  if v_uid is not null then
    v_key := 'u:' || v_uid::text;
  elsif nullif(btrim(coalesce(p_reporter_hash, '')), '') is not null then
    v_key := 'ip:' || left(btrim(p_reporter_hash), 64);
  else
    raise exception 'invalid_reporter' using errcode = '22023';
  end if;

  -- Rate limit: max 5 reports per reporter in 24 hours
  select count(*) into v_recent
    from public.event_reports
   where reporter_key = v_key
     and created_at > now() - interval '24 hours';
  if v_recent >= 5 then
    raise exception 'too_many_reports' using errcode = 'P0001';
  end if;

  insert into public.event_reports (event_id, reason, note, reporter_user_id, reporter_key)
  values (p_event_id, v_reason, v_note, v_uid, v_key)
  on conflict (event_id, reporter_key) where status = 'open' do nothing
  returning id into v_inserted;

  select count(distinct reporter_key) into v_open_count
    from public.event_reports
   where event_id = p_event_id
     and status = 'open';

  if v_open_count >= 2 then
    update public.events
       set hidden_by_reports = true,
           is_hidden = true,
           hidden_reason = coalesce(nullif(hidden_reason, ''), 'Under review: reported'),
           hidden_at = coalesce(hidden_at, now())
     where id = p_event_id;
    v_hidden := true;
  end if;

  return jsonb_build_object(
    'ok', true,
    'already_reported', (v_inserted is null),
    'report_count', v_open_count,
    'hidden', v_hidden
  );
end;
$$;

grant execute on function public.submit_event_report(uuid, text, text, text) to anon, authenticated, service_role;

-- Admin RPC: clear reports (unhide event) or unpublish event
create or replace function public.admin_resolve_event_reports(
  p_event_id uuid,
  p_action text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_action text := lower(btrim(coalesce(p_action, '')));
  v_role text := coalesce(nullif(current_setting('role', true), 'none'), '');
begin
  if v_role not in ('service_role', 'postgres', 'supabase_admin') and not public.he_is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  if v_action not in ('clear', 'unpublish') then
    raise exception 'invalid_action' using errcode = '22023';
  end if;

  if v_action = 'clear' then
    update public.event_reports
       set status = 'cleared',
           reviewed_by = auth.uid(),
           reviewed_at = now()
     where event_id = p_event_id
       and status = 'open';

    update public.events
       set hidden_by_reports = false,
           is_hidden = false,
           hidden_reason = null,
           hidden_at = null
     where id = p_event_id;
  else
    update public.event_reports
       set status = 'actioned',
           reviewed_by = auth.uid(),
           reviewed_at = now()
     where event_id = p_event_id
       and status = 'open';

    update public.events
       set hidden_by_reports = true,
           is_hidden = true,
           hidden_reason = 'Unpublished by admin',
           hidden_at = now()
     where id = p_event_id;
  end if;

  return jsonb_build_object('ok', true, 'event_id', p_event_id, 'action', v_action);
end;
$$;

grant execute on function public.admin_resolve_event_reports(uuid, text) to authenticated, service_role;

-- Admin RPC: one-tap unpublish for auto-published events
create or replace function public.admin_unpublish_event(
  p_event_id uuid,
  p_reason text default 'Unpublished by admin'
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), 'none'), '');
begin
  if v_role not in ('service_role', 'postgres', 'supabase_admin') and not public.he_is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  update public.events
     set is_hidden = true,
         hidden_reason = coalesce(nullif(btrim(p_reason), ''), 'Unpublished by admin'),
         hidden_at = now()
   where id = p_event_id;

  return jsonb_build_object('ok', true, 'event_id', p_event_id);
end;
$$;

grant execute on function public.admin_unpublish_event(uuid, text) to authenticated, service_role;

-- Privilege hygiene, matching the data lockdown (20261231000000): default privileges would otherwise give
-- anon / authenticated full rights (including TRUNCATE, which ignores RLS) on the new tables, and EXECUTE on the new functions.
revoke all on table public.discovery_sources, public.event_review_queue, public.event_reports from anon, authenticated;
revoke all on function public.refresh_dormant_discovery_sources() from public, anon, authenticated;
grant execute on function public.refresh_dormant_discovery_sources() to service_role;
revoke all on function public.admin_resolve_event_reports(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_resolve_event_reports(uuid, text) to service_role;
revoke all on function public.admin_unpublish_event(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_unpublish_event(uuid, text) to service_role;
revoke all on function public.submit_event_report(uuid, text, text, text) from public;
grant execute on function public.submit_event_report(uuid, text, text, text) to anon, authenticated, service_role;
