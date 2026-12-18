-- UNAPPLIED PROPOSAL: Clean event-name slugs on public.events for highenergy.app/<event-name> share links.
--
-- DO NOT APPLY AUTOMATICALLY. The app (src/lib/eventSlug.js, RootSlug.jsx) and Vercel middleware (middleware.js)
-- already resolve missing slugs and duplicate event names at runtime without requiring this migration.
-- Applying this SQL later persists stable event-name slugs in events.slug (including the 18 events currently
-- missing a slug, such as Afroxmas Party -> 'afroxmas-party'), speeds up root-slug lookups to a single indexed
-- query, and assigns a unique event-name slug automatically on INSERT for new events.
--
-- Rules:
--   1. Unique non-removed event title -> clean name slug (e.g. 'afroxmas-party').
--   2. Duplicate title or reserved site path / active promoter pass slug -> '<name>-YYYY-MM-DD',
--      and if still taken (same title on same date), '<name>-YYYY-MM-DD-<first6hex>'.
--   3. Never overwrites an already-clean unique slug; keeps existing /e/<id> links working.

create or replace function public.he_event_name_slug(p_title text)
returns text
language sql
immutable
as $$
  select case
    when length(s) >= 2 then s
    else ''
  end
  from (
    select rtrim(
      left(
        trim(both '-' from regexp_replace(
          lower(regexp_replace(coalesce(p_title, ''), '[''’`]', '', 'g')),
          '[^a-z0-9]+', '-', 'g'
        )),
        80
      ),
      '-'
    ) as s
  ) t;
$$;

-- Backfill NULL / empty slugs on non-removed events without colliding with reserved site routes,
-- active promoter pass links (ticket_passes.slug), or other events' slugs.
do $$
declare
  r record;
  base text;
  cand text;
  day_txt text;
  sid text;
  dup_count int;
begin
  for r in
    select id, title, event_date
    from public.events
    where removed_at is null
      and (slug is null or btrim(slug) = '')
    order by event_date asc nulls last, created_at asc nulls last, id asc
  loop
    base := public.he_event_name_slug(r.title);
    if base = '' then
      continue;
    end if;

    day_txt := case when r.event_date is not null then to_char(r.event_date at time zone 'UTC', 'YYYY-MM-DD') else '' end;
    sid := left(replace(lower(r.id::text), '-', ''), 6);

    select count(*) into dup_count
    from public.events e2
    where e2.removed_at is null
      and e2.id <> r.id
      and public.he_event_name_slug(e2.title) = base;

    cand := base;
    if dup_count > 0
       or public.he_pass_slug_reserved(cand)
       or exists (select 1 from public.events e3 where e3.removed_at is null and lower(e3.slug) = cand and e3.id <> r.id)
       or exists (select 1 from public.ticket_passes p where lower(p.slug) = cand and p.status <> 'closed')
    then
      if day_txt <> '' then
        cand := base || '-' || day_txt;
      end if;
    end if;

    if cand = ''
       or public.he_pass_slug_reserved(cand)
       or exists (select 1 from public.events e3 where e3.removed_at is null and lower(e3.slug) = cand and e3.id <> r.id)
       or exists (select 1 from public.ticket_passes p where lower(p.slug) = cand and p.status <> 'closed')
    then
      cand := case when day_txt <> '' then base || '-' || day_txt || '-' || sid else base || '-' || sid end;
    end if;

    update public.events set slug = cand where id = r.id;
  end loop;
end $$;

-- Partial index for fast exact-slug lookups on non-removed events.
create index if not exists events_slug_active_idx
  on public.events (lower(slug))
  where removed_at is null and slug is not null;
