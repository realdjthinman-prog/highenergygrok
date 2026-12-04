-- Feed parity with the original site (High-Energy-Sound getScopedEvents). The feed (src/lib/feed.js) filters on
--   is_hidden, is_discontinued, main_page_status = 'approved', status (+ status_changed_at), and collapses recurring_group_id.
-- Idempotent. Deletes nothing, changes no existing row, un-hides nothing (the 14 hidden legacy events stay hidden).
--
-- 1) The columns the feed reads must exist. On the live project they already do and already hold the original values
--    (checked against the backup: recurring_group_id, is_discontinued, is_hidden, main_page_status all identical), so on
--    live every ADD below is a no-op. They are only here so a fresh/staging database works too.
alter table public.events
  add column if not exists is_hidden          boolean not null default false,
  add column if not exists is_discontinued    boolean not null default false,
  add column if not exists recurring_group_id text,
  add column if not exists status             text    default 'active',
  add column if not exists status_changed_at  timestamptz,
  add column if not exists main_page_status   text    not null default 'approved';

-- 2) The original gave every NEW event main_page_status 'private' until an admin approved it. This rebuild has no approval
--    step, so an event published through the app must be public straight away (as it was before this change).
--    Only brand-new rows without a legacy_id are touched, and only on INSERT; legacy rows keep their original value.
create or replace function public.events_default_main_page_status()
returns trigger language plpgsql as $$
begin
  if new.legacy_id is null and (new.main_page_status is null or new.main_page_status::text = 'private') then
    new.main_page_status := 'approved';
  end if;
  return new;
end $$;

drop trigger if exists events_default_main_page_status on public.events;
create trigger events_default_main_page_status
  before insert on public.events
  for each row execute function public.events_default_main_page_status();
