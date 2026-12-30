-- Checkout conversion funnel tracking (landing_view, picker_view) + SQL view & admin RPC.
-- Awaiting owner prod OK before applying.

ALTER TABLE public.action_events
  DROP CONSTRAINT IF EXISTS action_events_action_chk;

ALTER TABLE public.action_events
  ADD CONSTRAINT action_events_action_chk
  CHECK (action IN ('share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save', 'landing_view', 'picker_view'));

CREATE OR REPLACE VIEW public.checkout_conversion_by_event AS
WITH act AS (
  SELECT
    event_id,
    COUNT(*) FILTER (WHERE action IN ('landing_view', 'share_open'))::integer AS landing_views,
    COUNT(*) FILTER (WHERE action IN ('picker_view', 'reserve_tap', 'ticket_tap'))::integer AS picker_views
  FROM public.action_events
  WHERE event_id IS NOT NULL
  GROUP BY event_id
),
paid AS (
  SELECT
    event_id,
    COUNT(DISTINCT order_id)::integer AS paid_orders,
    COUNT(*)::integer AS paid_tickets,
    COALESCE(SUM(paid_cents), 0)::bigint AS paid_cents
  FROM public.ticket_seats
  WHERE status = 'paid'
  GROUP BY event_id
)
SELECT
  e.id AS event_id,
  e.title,
  e.event_date,
  COALESCE(act.landing_views, 0) AS landing_views,
  COALESCE(act.picker_views, 0) AS picker_views,
  COALESCE(paid.paid_orders, 0) AS paid_orders,
  COALESCE(paid.paid_tickets, 0) AS paid_tickets,
  COALESCE(paid.paid_cents, 0) AS paid_cents,
  CASE WHEN COALESCE(act.picker_views, 0) > 0
    THEN ROUND((COALESCE(paid.paid_orders, 0)::numeric / act.picker_views::numeric) * 100, 1)
    ELSE NULL END AS picker_to_paid_pct,
  CASE WHEN COALESCE(act.landing_views, 0) > 0
    THEN ROUND((COALESCE(paid.paid_orders, 0)::numeric / act.landing_views::numeric) * 100, 1)
    ELSE NULL END AS landing_to_paid_pct
FROM public.events e
LEFT JOIN act ON act.event_id = e.id
LEFT JOIN paid ON paid.event_id = e.id
WHERE COALESCE(act.landing_views, 0) > 0
   OR COALESCE(act.picker_views, 0) > 0
   OR COALESCE(paid.paid_orders, 0) > 0;

REVOKE ALL ON public.checkout_conversion_by_event FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_checkout_conversion(
  p_days integer DEFAULT 30,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  event_id uuid,
  title text,
  event_date timestamptz,
  landing_views integer,
  picker_views integer,
  paid_orders integer,
  paid_tickets integer,
  paid_cents bigint,
  picker_to_paid_pct numeric,
  landing_to_paid_pct numeric
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_days integer := GREATEST(1, LEAST(COALESCE(p_days, 30), 365));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = auth.uid() AND role = 'admin'
  ) THEN
    RAISE EXCEPTION 'admin_required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH act AS (
    SELECT
      ae.event_id,
      COUNT(*) FILTER (WHERE ae.action IN ('landing_view', 'share_open'))::integer AS landing_views,
      COUNT(*) FILTER (WHERE ae.action IN ('picker_view', 'reserve_tap', 'ticket_tap'))::integer AS picker_views
    FROM public.action_events ae
    WHERE ae.event_id IS NOT NULL
      AND ae.created_at >= NOW() - make_interval(days => v_days)
    GROUP BY ae.event_id
  ),
  paid AS (
    SELECT
      ts.event_id,
      COUNT(DISTINCT ts.order_id)::integer AS paid_orders,
      COUNT(*)::integer AS paid_tickets,
      COALESCE(SUM(ts.paid_cents), 0)::bigint AS paid_cents
    FROM public.ticket_seats ts
    WHERE ts.status = 'paid'
      AND ts.created_at >= NOW() - make_interval(days => v_days)
    GROUP BY ts.event_id
  )
  SELECT
    e.id,
    e.title,
    e.event_date,
    COALESCE(act.landing_views, 0),
    COALESCE(act.picker_views, 0),
    COALESCE(paid.paid_orders, 0),
    COALESCE(paid.paid_tickets, 0),
    COALESCE(paid.paid_cents, 0),
    CASE WHEN COALESCE(act.picker_views, 0) > 0
      THEN ROUND((COALESCE(paid.paid_orders, 0)::numeric / act.picker_views::numeric) * 100, 1)
      ELSE NULL END,
    CASE WHEN COALESCE(act.landing_views, 0) > 0
      THEN ROUND((COALESCE(paid.paid_orders, 0)::numeric / act.landing_views::numeric) * 100, 1)
      ELSE NULL END
  FROM public.events e
  LEFT JOIN act ON act.event_id = e.id
  LEFT JOIN paid ON paid.event_id = e.id
  WHERE COALESCE(act.landing_views, 0) > 0
     OR COALESCE(act.picker_views, 0) > 0
     OR COALESCE(paid.paid_orders, 0) > 0
  ORDER BY COALESCE(paid.paid_orders, 0) DESC, COALESCE(act.picker_views, 0) DESC, COALESCE(act.landing_views, 0) DESC
  LIMIT v_limit;
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_checkout_conversion(integer, integer) TO authenticated;
