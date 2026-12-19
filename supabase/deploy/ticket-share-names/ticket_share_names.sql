-- Recipient name on a ticket / pass share link (optional). NOT APPLIED to production. Safe to re-run (idempotent).
-- One row per link key: a pass link token, a named pass link's slug, or a sent ticket's claim token.
-- Only the server (service role) reads or writes it; browsers go through /api/rsvp/*.
create table if not exists public.ticket_share_names (
  link_key       text primary key check (link_key ~ '^[A-Za-z0-9-]{2,80}$'),
  recipient_name text not null check (length(btrim(recipient_name)) between 1 and 60),
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.ticket_share_names enable row level security;
revoke all on public.ticket_share_names from public, anon, authenticated;
grant select, insert, update, delete on public.ticket_share_names to service_role;
