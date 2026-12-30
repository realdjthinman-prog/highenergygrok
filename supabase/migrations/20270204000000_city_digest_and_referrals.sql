-- Weekly city digest subscriptions & referral incentive tables (feature-flagged, awaiting owner prod OK).

CREATE TABLE IF NOT EXISTS public.city_digest_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  city_slug text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  unsubscribed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (email, city_slug)
);

CREATE INDEX IF NOT EXISTS city_digest_subs_city_enabled_idx
  ON public.city_digest_subscriptions (city_slug)
  WHERE enabled = true AND unsubscribed_at IS NULL;

ALTER TABLE public.city_digest_subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY city_digest_subs_own_select
  ON public.city_digest_subscriptions FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY city_digest_subs_own_upsert
  ON public.city_digest_subscriptions FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

CREATE POLICY city_digest_subs_own_update
  ON public.city_digest_subscriptions FOR UPDATE
  TO authenticated
  USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.referral_codes (
  code text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9_-]{4,32}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS referral_codes_user_idx ON public.referral_codes (user_id);

ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;

CREATE POLICY referral_codes_own_select
  ON public.referral_codes FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS public.referral_redemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL REFERENCES public.referral_codes(code) ON DELETE RESTRICT,
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  buyer_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  reservation_id uuid REFERENCES public.reservations(id) ON DELETE SET NULL,
  discount_cents integer NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS referral_redemptions_referrer_idx ON public.referral_redemptions (referrer_user_id);
CREATE INDEX IF NOT EXISTS referral_redemptions_event_idx ON public.referral_redemptions (event_id);

ALTER TABLE public.referral_redemptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY referral_redemptions_own_select
  ON public.referral_redemptions FOR SELECT
  TO authenticated
  USING (referrer_user_id = auth.uid() OR buyer_user_id = auth.uid());
