-- pass_link_preview v2: the link preview also knows when a named link is NOT open, so a full / expired / closed link previews honestly
-- ("Afro Plus Dancehall · This link is full", no claim words) instead of falling through to a 404. Also: an open link on an event with no spots left
-- reports 'full' (matching the pass page). Still anon-callable, still no counts, names or tokens: label, price, the event's public facts and a state.
-- The app (src/lib/passPreview.js, PR "Pass link previews read as a claim") already handles the extra 'state' field; until this is applied, only open
-- links get a card. Paste into the Supabase SQL editor. Undo: pass_link_preview_state_undo.sql.
create or replace function public.pass_link_preview(p_slug text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('label', i->'pass'->>'label', 'pct_off', i->'pass'->'pct_off', 'due_cents', i->'pass'->'due_cents', 'face_cents', i->'pass'->'face_cents',
           'state', case when i->>'state' = 'open' and (public.tkt_quote((i->'event'->>'id')::uuid)->>'spots_left') = '0' then 'full' else i->>'state' end,
           'event_id', i->'event'->>'id', 'event', jsonb_build_object('title', i->'event'->>'title', 'event_date', i->'event'->>'event_date', 'start_time', i->'event'->>'start_time', 'venue', i->'event'->>'venue'))
    from (select public.tkt_pass_info(p_slug, null, false) i) q
   where i is not null and i->>'kind' = 'multi' and i->>'state' in ('open', 'sold_out', 'expired', 'closed', 'paused')
$$;
revoke all on function public.pass_link_preview(text) from public;
grant execute on function public.pass_link_preview(text) to anon, authenticated, service_role;
