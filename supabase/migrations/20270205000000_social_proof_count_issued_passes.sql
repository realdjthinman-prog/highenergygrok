-- Social proof count: issued pass-link tickets are claimed seats too.
-- public_event_social_proof counted only paid / reserved / free / comp, so unclaimed-by-holder pass tickets
-- (status 'issued', e.g. the NYE Ball pass links) were left out. Expired, void and held seats stay excluded.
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
      AND status IN ('paid', 'reserved', 'free', 'comp', 'issued')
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
