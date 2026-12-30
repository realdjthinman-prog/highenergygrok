-- Real-count social proof RPCs:
-- 1) public_entity_follower_count(kind, target_key): returns real follower count from user_follows.
-- 2) public_event_social_proof(event_id): returns real confirmed seat count and selling_fast boolean
--    without ever exposing raw capacity or per-tier remaining inventory.

CREATE OR REPLACE FUNCTION public.public_entity_follower_count(p_kind text, p_target_key text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(COUNT(*)::integer, 0)
  FROM public.user_follows
  WHERE kind = p_kind
    AND target_key = lower(trim(COALESCE(p_target_key, '')));
$$;

GRANT EXECUTE ON FUNCTION public.public_entity_follower_count(text, text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.public_event_social_proof(p_event_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH confirmed AS (
    SELECT COUNT(*)::integer AS sold_count
    FROM public.ticket_seats
    WHERE event_id = p_event_id
      AND status IN ('paid', 'reserved', 'free', 'comp')
  ),
  cap AS (
    SELECT rsvp_capacity
    FROM public.events
    WHERE id = p_event_id
  )
  SELECT jsonb_build_object(
    'sold_count', COALESCE(confirmed.sold_count, 0),
    'selling_fast', (
      COALESCE(confirmed.sold_count, 0) >= 5
      AND cap.rsvp_capacity IS NOT NULL
      AND cap.rsvp_capacity > 0
      AND (confirmed.sold_count::numeric / cap.rsvp_capacity::numeric) >= 0.6
    )
  )
  FROM confirmed
  LEFT JOIN cap ON true;
$$;

GRANT EXECUTE ON FUNCTION public.public_event_social_proof(uuid) TO anon, authenticated;
