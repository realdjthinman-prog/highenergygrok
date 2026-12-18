# Recap comments + "N going" count (hidden feature)

STAGED ONLY. Nothing here has been applied to production. Apply only with the user's explicit OK.

- `recap_social.sql`: adds `public.recap_comments` and the RPCs `list_recap_comments`, `add_recap_comment`,
  `delete_recap_comment`, `list_event_going_counts`. Idempotent. Mirror: `supabase/migrations/20270123000000_recap_social.sql`.
  Needs `event_recaps.sql` (he_private.is_past_event), content flags (he_cf_suspended), user profiles and rsvp.
- `recap_social_check.sql`: read-only check, safe before and after.
- `recap_social_undo.sql`: removes the comments table and the four functions. Leaves recap media, reviews, highlights and reports alone.

## Flag
Both features are hidden by `RECAP_SOCIAL_ENABLED = false` in `src/lib/recapSocial.js`. While off, nothing new renders
and the new RPCs are never called. To show them to everyone: set it to `true` (or build with `VITE_RECAP_SOCIAL=1`) and deploy.
Local preview only: on localhost / the dev server, open a page with `?recapsocial=1` (`?recapsocial=0` turns it off).
The preview is ignored on highenergy.app.

Until the SQL is applied, even with the flag on, comments and the going count stay hidden (missing-function errors are swallowed).

## Rules
- Comments: any signed-in, non-suspended user, past events only, 1..600 chars, max 10 per minute per user. Shown with the
  writer's display name and approved picture. Delete: author, event owner, or app admin. Separate from reviews (no stars).
- Going: ticket seats in reserved / paid / free / comp, plus reservations without seats (party_size), excluding pending,
  expired, refunded and void. Only the number is returned. Shown on upcoming events only, and only when above 0.
