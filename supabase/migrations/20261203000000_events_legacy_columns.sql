-- Extra columns on public.events + a new event_media table so legacy events, flyers and media can be loaded.
-- DRAFT: NOT applied anywhere. Idempotent. Independent of the people/venues migrations (works with either design).
-- Run BEFORE legacy-import/15_load_legacy_events.sql. Adds only; changes no existing data.

-- the date/timezone columns from 20261202220000_event_date_tz.sql (repeated here so this file is self-contained; no-ops if already applied)
alter table public.events
  add column if not exists raw_date_text text,
  add column if not exists event_tz      text,
  add column if not exists starts_at     timestamptz,
  add column if not exists ends_at       timestamptz,
  add column if not exists needs_review  boolean not null default false;

alter table public.events
  add column if not exists legacy_id            text,          -- old events.id (uuid as text): makes the import re-runnable
  add column if not exists legacy_created_by    text,
  add column if not exists legacy_created_at    timestamptz,
  add column if not exists slug                 text,
  add column if not exists flyer_original_url   text,          -- flyer path exactly as stored in the old system
  add column if not exists video_url            text,
  add column if not exists flyer_designer       text,
  add column if not exists special_details      text,
  add column if not exists table_reservation_info text,
  add column if not exists ticket_price         numeric(10,2),
  add column if not exists ticket_price_raw     text,
  add column if not exists is_hidden            boolean not null default false,
  add column if not exists is_recurring         boolean not null default false,
  add column if not exists recurring_frequency  text,          -- weekly | monthly
  add column if not exists recurring_day_of_week integer,
  add column if not exists recurring_monthly_ordinal integer,
  add column if not exists recurrence_end_date  date,
  add column if not exists parent_legacy_id     text,          -- old parent_event_id (recurring series)
  add column if not exists recurring_group_id   text,
  add column if not exists is_discontinued      boolean not null default false,
  add column if not exists dominant_colors      jsonb,
  add column if not exists blur_data_url        text,
  add column if not exists visual_style         text,
  add column if not exists layout_style         text,
  add column if not exists import_notes         text[] not null default '{}',   -- why a legacy row needs a human look
  add column if not exists legacy_extra         jsonb;                           -- other old fields kept for reference (labels, social post links ...)
create unique index if not exists events_legacy_id_key on public.events (legacy_id);
create index if not exists events_slug_idx on public.events (slug);
create index if not exists events_recurring_group_idx on public.events (recurring_group_id) where recurring_group_id is not null;

-- event_media: extra media of an event (live videos, audio, promo). The main flyer stays in events.flyer_url.
do $$
declare idtype text;
begin
  select format_type(a.atttypid, a.atttypmod) into idtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'id' and not a.attisdropped;
  if idtype is null then raise exception 'public.events.id not found'; end if;
  execute format($f$
    create table if not exists public.event_media (
      id            uuid primary key default gen_random_uuid(),
      event_id      %1$s not null references public.events(id) on delete cascade,
      legacy_id     text,
      media_type    text not null check (media_type in ('image','video','audio')),
      url           text not null,                -- normalized (https) URL used by the app
      original_url  text,                         -- as stored in the old system
      thumbnail_url text,
      caption       text,
      title         text,
      category      text,                         -- live | promo | ...
      status        text not null default 'pending',   -- pending | approved (only approved is public)
      sort_order    integer not null default 0,
      duration      integer,
      url_flags     text[] not null default '{}',
      created_at    timestamptz not null default now()
    )$f$, idtype);
end $$;
-- If an older event_media table already existed, make sure it has every column this import uses.
alter table public.event_media
  add column if not exists legacy_id     text,
  add column if not exists media_type    text,
  add column if not exists url           text,
  add column if not exists original_url  text,
  add column if not exists thumbnail_url text,
  add column if not exists caption       text,
  add column if not exists title         text,
  add column if not exists category      text,
  add column if not exists status        text not null default 'pending',
  add column if not exists sort_order    integer not null default 0,
  add column if not exists duration      integer,
  add column if not exists url_flags     text[] not null default '{}',
  add column if not exists created_at    timestamptz not null default now();
create unique index if not exists event_media_legacy_id_key on public.event_media (legacy_id);
create index if not exists event_media_event_idx on public.event_media (event_id, sort_order);
alter table public.event_media enable row level security;
drop policy if exists event_media_read on public.event_media;
create policy event_media_read on public.event_media for select to anon, authenticated using (status = 'approved');
