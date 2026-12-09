-- Event generation, stage 1 (branch feat/event-generation): public.flyer_styles.
-- Additive and admin-only. Creates ONE new table; it changes no existing table, function, policy or row. Safe to re-run.
-- Holds Grok's structured description of each flyer's look (palette, layout, typography, theme ...), used later by the
-- admin "ideas" tool to suggest events and to generate flyers in the house style. Nothing in the public site reads it.
-- Access: RLS is on; there is no public/anon policy. Signed-in admins may read (he_is_admin()). Writes happen only through
-- the service role (scripts/describe_flyer_styles.mjs) or the SQL editor, both of which bypass RLS.
-- Undo: supabase/deploy/event-generation/flyer_styles_undo.sql (drops only this table).

create table if not exists public.flyer_styles (
  event_id      uuid primary key references public.events(id) on delete cascade,
  style         jsonb not null,                       -- compact schema, documented in docs/event-generation/flyer-style-schema.md
  schema_version smallint not null default 1,
  model         text not null,                        -- e.g. grok-4.3
  flyer_url     text not null,                        -- the exact image that was described
  described_at  timestamptz not null default now()
);

comment on table public.flyer_styles is 'Admin-only. Grok vision description of each event flyer''s look (stage 1 of event generation). Never read by the public site.';

alter table public.flyer_styles enable row level security;
revoke all on public.flyer_styles from public, anon, authenticated;
grant select on public.flyer_styles to authenticated;

drop policy if exists flyer_styles_admin_read on public.flyer_styles;
create policy flyer_styles_admin_read on public.flyer_styles
  for select to authenticated using (public.he_is_admin());

create index if not exists flyer_styles_described_at_idx on public.flyer_styles (described_at desc);
