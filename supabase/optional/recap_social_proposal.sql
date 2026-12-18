-- OPTIONAL / UNAPPLIED PROPOSAL — NOT a migration. Do not apply without explicit approval.
--
-- Backend support that the approved recap/reviews mockup shows but the current schema does not have:
--   1. Heart reactions on recap media and on reviews
--   2. Open comments + replies on a recap (today only verified-attendee reviews exist)
--   3. Photo / clip attachment on a review
--
-- The UI in ui/recap-reviews-layout deliberately does NOT show these controls until this
-- (or an equivalent) backend exists, so nothing pretends to save.
-- This file lives in supabase/optional so it is never auto-applied.

begin;

-- 1. Reactions ------------------------------------------------------------------
create table if not exists public.recap_reactions (
  id          uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('media', 'review')),
  target_id   uuid not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (target_type, target_id, user_id)
);
alter table public.recap_reactions enable row level security;
revoke all on public.recap_reactions from public, anon, authenticated;

-- 2. Recap comments + replies ---------------------------------------------------
create table if not exists public.recap_comments (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.events(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  parent_id   uuid references public.recap_comments(id) on delete cascade,
  body        text not null check (length(btrim(body)) between 1 and 600),
  media_id    uuid references public.event_media(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists recap_comments_event_idx on public.recap_comments (event_id, created_at desc);
alter table public.recap_comments enable row level security;
revoke all on public.recap_comments from public, anon, authenticated;

-- 3. Review attachment ----------------------------------------------------------
alter table public.event_reviews
  add column if not exists media_id uuid references public.event_media(id) on delete set null;

-- RPCs still needed (not written here): toggle_recap_reaction, list counts + my reaction in
-- list_event_recap_media / list_event_reviews, add/delete/list_recap_comments (signed-in users,
-- past events, moderation/report), and an optional p_media_id on upsert_event_review.

rollback; -- safety: this proposal never commits as written. Replace with COMMIT only after review.
