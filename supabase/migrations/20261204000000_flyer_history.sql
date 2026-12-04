-- Optional table for the old app's flyer_history (replaced flyers). Idempotent. Not applied live.
-- event_id is typed like events.id (uuid or bigint).
do $$
declare idtype text;
begin
  select format_type(a.atttypid, a.atttypmod) into idtype
    from pg_attribute a where a.attrelid = 'public.events'::regclass and a.attname = 'id' and not a.attisdropped;
  if idtype is null then raise exception 'public.events.id not found'; end if;
  execute format($f$
    create table if not exists public.flyer_history (
      id            uuid primary key default gen_random_uuid(),
      event_id      %1$s references public.events(id) on delete set null,
      legacy_id     text,
      url           text not null,          -- normalized (https://highenergy.app/...)
      original_url  text,                   -- as stored in the old system
      url_flags     text[] not null default '{}',
      archived_at   timestamptz,
      archived_by   text,                   -- legacy user id
      import_notes  text[] not null default '{}',
      created_at    timestamptz not null default now()
    )$f$, idtype);
end $$;
create unique index if not exists flyer_history_legacy_id_key on public.flyer_history (legacy_id);
create index if not exists flyer_history_event_idx on public.flyer_history (event_id);
alter table public.flyer_history enable row level security;
-- history is not shown on the public site; no anon/authenticated select policy
revoke all on public.flyer_history from anon, authenticated;
