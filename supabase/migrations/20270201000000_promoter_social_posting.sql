-- Per-promoter social posting (Facebook Pages, Instagram professional accounts, TikTok).
-- Stores encrypted OAuth tokens in he_private (never accessible to anon/authenticated or sent to the browser),
-- public account metadata in public.promoter_social_accounts (RLS: owner-only SELECT),
-- per-event post history in public.promoter_social_posts (RLS: owner-only SELECT),
-- and deletion audit records in he_private.promoter_social_deletions (for Meta Data Deletion / TikTok revoke).
-- Additive and idempotent: safe to run multiple times.

CREATE SCHEMA IF NOT EXISTS he_private;
REVOKE ALL ON SCHEMA he_private FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA he_private TO service_role;

-- ── 1. Connected promoter social accounts (no tokens here) ──
CREATE TABLE IF NOT EXISTS public.promoter_social_accounts (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform            text NOT NULL CHECK (platform IN ('facebook_page', 'instagram', 'tiktok')),
  external_account_id text NOT NULL,
  provider_user_id    text,
  display_name        text NOT NULL DEFAULT '',
  username            text,
  avatar_url          text,
  linked_page_id      text,
  scopes              text[] NOT NULL DEFAULT '{}',
  status              text NOT NULL DEFAULT 'connected'
                      CHECK (status IN ('connected', 'expired', 'revoked', 'disconnected')),
  token_expires_at    timestamptz,
  refresh_expires_at  timestamptz,
  connected_at        timestamptz NOT NULL DEFAULT now(),
  disconnected_at     timestamptz,
  updated_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, platform, external_account_id)
);

CREATE INDEX IF NOT EXISTS idx_promoter_social_accounts_user_status
  ON public.promoter_social_accounts (user_id, status);

CREATE INDEX IF NOT EXISTS idx_promoter_social_accounts_provider_user
  ON public.promoter_social_accounts (platform, provider_user_id)
  WHERE provider_user_id IS NOT NULL;

ALTER TABLE public.promoter_social_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promoter_social_accounts_select_own ON public.promoter_social_accounts;
CREATE POLICY promoter_social_accounts_select_own
  ON public.promoter_social_accounts
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.promoter_social_accounts FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.promoter_social_accounts FROM authenticated;
GRANT SELECT ON public.promoter_social_accounts TO authenticated;
GRANT ALL ON public.promoter_social_accounts TO service_role;

-- ── 2. Encrypted OAuth tokens (server-only, never exposed to browser) ──
CREATE TABLE IF NOT EXISTS he_private.promoter_social_tokens (
  account_id          uuid PRIMARY KEY REFERENCES public.promoter_social_accounts(id) ON DELETE CASCADE,
  access_token_enc    text NOT NULL,
  refresh_token_enc   text,
  meta_user_token_enc text,
  updated_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE he_private.promoter_social_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE he_private.promoter_social_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE he_private.promoter_social_tokens TO service_role;

-- ── 3. Post log per event + connected account ──
CREATE TABLE IF NOT EXISTS public.promoter_social_posts (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_id          uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  account_id        uuid REFERENCES public.promoter_social_accounts(id) ON DELETE SET NULL,
  platform          text NOT NULL CHECK (platform IN ('facebook_page', 'instagram', 'tiktok')),
  account_label     text NOT NULL DEFAULT '',
  media_kind        text NOT NULL CHECK (media_kind IN ('image', 'video')),
  media_url         text NOT NULL,
  caption           text NOT NULL DEFAULT '',
  status            text NOT NULL DEFAULT 'posting'
                    CHECK (status IN ('posting', 'processing', 'posted', 'failed')),
  dry_run           boolean NOT NULL DEFAULT false,
  external_post_id  text,
  container_id      text,
  permalink         text,
  error_code        text,
  error_message     text,
  tiktok_settings   jsonb,
  created_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz
);

CREATE INDEX IF NOT EXISTS idx_promoter_social_posts_event_created
  ON public.promoter_social_posts (event_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_promoter_social_posts_user_created
  ON public.promoter_social_posts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_promoter_social_posts_account
  ON public.promoter_social_posts (account_id)
  WHERE account_id IS NOT NULL;

ALTER TABLE public.promoter_social_posts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS promoter_social_posts_select_own ON public.promoter_social_posts;
CREATE POLICY promoter_social_posts_select_own
  ON public.promoter_social_posts
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON public.promoter_social_posts FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.promoter_social_posts FROM authenticated;
GRANT SELECT ON public.promoter_social_posts TO authenticated;
GRANT ALL ON public.promoter_social_posts TO service_role;

-- ── 4. Data deletion audit records (Meta Data Deletion / Deauthorize & TikTok revoke) ──
CREATE TABLE IF NOT EXISTS he_private.promoter_social_deletions (
  confirmation_code text PRIMARY KEY,
  provider          text NOT NULL CHECK (provider IN ('meta', 'tiktok')),
  provider_user_id  text NOT NULL,
  source            text NOT NULL DEFAULT 'data_deletion',
  status            text NOT NULL DEFAULT 'completed' CHECK (status IN ('received', 'completed')),
  accounts_deleted  integer NOT NULL DEFAULT 0,
  created_at        timestamptz NOT NULL DEFAULT now(),
  completed_at      timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE he_private.promoter_social_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE he_private.promoter_social_deletions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE he_private.promoter_social_deletions TO service_role;

-- ── 5. Service-role RPCs ──

CREATE OR REPLACE FUNCTION public.promoter_social_upsert_account(
  p_user_id             uuid,
  p_platform            text,
  p_external_account_id text,
  p_provider_user_id    text DEFAULT NULL,
  p_display_name        text DEFAULT '',
  p_username            text DEFAULT NULL,
  p_avatar_url          text DEFAULT NULL,
  p_linked_page_id      text DEFAULT NULL,
  p_scopes              text[] DEFAULT '{}',
  p_token_expires_at    timestamptz DEFAULT NULL,
  p_refresh_expires_at  timestamptz DEFAULT NULL,
  p_access_token_enc    text DEFAULT NULL,
  p_refresh_token_enc   text DEFAULT NULL,
  p_meta_user_token_enc text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, he_private, pg_temp
AS $$
DECLARE
  v_row public.promoter_social_accounts;
BEGIN
  IF p_access_token_enc IS NULL OR length(trim(p_access_token_enc)) = 0 THEN
    RAISE EXCEPTION 'access_token_enc is required';
  END IF;

  INSERT INTO public.promoter_social_accounts (
    user_id, platform, external_account_id, provider_user_id,
    display_name, username, avatar_url, linked_page_id, scopes,
    status, token_expires_at, refresh_expires_at, connected_at, disconnected_at, updated_at
  )
  VALUES (
    p_user_id, p_platform, p_external_account_id, p_provider_user_id,
    coalesce(p_display_name, ''), p_username, p_avatar_url, p_linked_page_id, coalesce(p_scopes, '{}'),
    'connected', p_token_expires_at, p_refresh_expires_at, now(), NULL, now()
  )
  ON CONFLICT (user_id, platform, external_account_id)
  DO UPDATE SET
    provider_user_id   = coalesce(EXCLUDED.provider_user_id, promoter_social_accounts.provider_user_id),
    display_name       = EXCLUDED.display_name,
    username           = coalesce(EXCLUDED.username, promoter_social_accounts.username),
    avatar_url         = coalesce(EXCLUDED.avatar_url, promoter_social_accounts.avatar_url),
    linked_page_id     = coalesce(EXCLUDED.linked_page_id, promoter_social_accounts.linked_page_id),
    scopes             = EXCLUDED.scopes,
    status             = 'connected',
    token_expires_at   = EXCLUDED.token_expires_at,
    refresh_expires_at = EXCLUDED.refresh_expires_at,
    connected_at       = now(),
    disconnected_at    = NULL,
    updated_at         = now()
  RETURNING * INTO v_row;

  INSERT INTO he_private.promoter_social_tokens (
    account_id, access_token_enc, refresh_token_enc, meta_user_token_enc, updated_at
  )
  VALUES (
    v_row.id, p_access_token_enc, p_refresh_token_enc, p_meta_user_token_enc, now()
  )
  ON CONFLICT (account_id)
  DO UPDATE SET
    access_token_enc    = EXCLUDED.access_token_enc,
    refresh_token_enc   = coalesce(EXCLUDED.refresh_token_enc, he_private.promoter_social_tokens.refresh_token_enc),
    meta_user_token_enc = coalesce(EXCLUDED.meta_user_token_enc, he_private.promoter_social_tokens.meta_user_token_enc),
    updated_at          = now();

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_list_accounts(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.platform, a.display_name), '[]'::jsonb)
  FROM public.promoter_social_accounts a
  WHERE a.user_id = p_user_id
    AND a.status <> 'disconnected';
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_get_account_with_tokens(
  p_user_id    uuid,
  p_account_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, he_private, pg_temp
AS $$
  SELECT jsonb_build_object(
    'account', to_jsonb(a),
    'access_token_enc', t.access_token_enc,
    'refresh_token_enc', t.refresh_token_enc,
    'meta_user_token_enc', t.meta_user_token_enc
  )
  FROM public.promoter_social_accounts a
  LEFT JOIN he_private.promoter_social_tokens t ON t.account_id = a.id
  WHERE a.id = p_account_id
    AND a.user_id = p_user_id
    AND a.status <> 'disconnected'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_update_tokens(
  p_account_id         uuid,
  p_access_token_enc   text,
  p_refresh_token_enc  text DEFAULT NULL,
  p_token_expires_at   timestamptz DEFAULT NULL,
  p_refresh_expires_at timestamptz DEFAULT NULL,
  p_status             text DEFAULT 'connected'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, he_private, pg_temp
AS $$
BEGIN
  UPDATE public.promoter_social_accounts
  SET
    status             = coalesce(p_status, status),
    token_expires_at   = coalesce(p_token_expires_at, token_expires_at),
    refresh_expires_at = coalesce(p_refresh_expires_at, refresh_expires_at),
    updated_at         = now()
  WHERE id = p_account_id;

  IF p_access_token_enc IS NOT NULL AND length(trim(p_access_token_enc)) > 0 THEN
    UPDATE he_private.promoter_social_tokens
    SET
      access_token_enc  = p_access_token_enc,
      refresh_token_enc = coalesce(p_refresh_token_enc, refresh_token_enc),
      updated_at        = now()
    WHERE account_id = p_account_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_disconnect_account(
  p_user_id    uuid,
  p_account_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, he_private, pg_temp
AS $$
DECLARE
  v_id uuid;
BEGIN
  DELETE FROM he_private.promoter_social_tokens t
  USING public.promoter_social_accounts a
  WHERE t.account_id = a.id
    AND a.id = p_account_id
    AND a.user_id = p_user_id;

  UPDATE public.promoter_social_accounts
  SET status = 'disconnected',
      disconnected_at = now(),
      updated_at = now()
  WHERE id = p_account_id
    AND user_id = p_user_id
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('disconnected', v_id IS NOT NULL, 'account_id', v_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_delete_provider_user(
  p_provider         text,
  p_provider_user_id text,
  p_code             text,
  p_source           text DEFAULT 'data_deletion'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, he_private, pg_temp
AS $$
DECLARE
  v_deleted integer := 0;
  v_platforms text[];
BEGIN
  IF p_provider = 'meta' THEN
    v_platforms := ARRAY['facebook_page', 'instagram'];
  ELSIF p_provider = 'tiktok' THEN
    v_platforms := ARRAY['tiktok'];
  ELSE
    RAISE EXCEPTION 'unsupported provider: %', p_provider;
  END IF;

  DELETE FROM he_private.promoter_social_tokens t
  USING public.promoter_social_accounts a
  WHERE t.account_id = a.id
    AND a.platform = ANY(v_platforms)
    AND (a.provider_user_id = p_provider_user_id OR a.external_account_id = p_provider_user_id);

  WITH removed AS (
    DELETE FROM public.promoter_social_accounts
    WHERE platform = ANY(v_platforms)
      AND (provider_user_id = p_provider_user_id OR external_account_id = p_provider_user_id)
    RETURNING id
  )
  SELECT count(*)::integer INTO v_deleted FROM removed;

  INSERT INTO he_private.promoter_social_deletions (
    confirmation_code, provider, provider_user_id, source, status, accounts_deleted, created_at, completed_at
  )
  VALUES (
    p_code, p_provider, p_provider_user_id, coalesce(p_source, 'data_deletion'), 'completed', v_deleted, now(), now()
  )
  ON CONFLICT (confirmation_code) DO UPDATE SET
    status = 'completed',
    accounts_deleted = EXCLUDED.accounts_deleted,
    completed_at = now();

  RETURN jsonb_build_object('accounts_deleted', v_deleted, 'confirmation_code', p_code);
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_deletion_status(p_code text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = he_private, pg_temp
AS $$
  SELECT to_jsonb(d)
  FROM he_private.promoter_social_deletions d
  WHERE d.confirmation_code = p_code
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_create_post(
  p_user_id         uuid,
  p_event_id        uuid,
  p_account_id      uuid,
  p_platform        text,
  p_account_label   text,
  p_media_kind      text,
  p_media_url       text,
  p_caption         text,
  p_dry_run         boolean DEFAULT false,
  p_tiktok_settings jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.promoter_social_posts;
BEGIN
  INSERT INTO public.promoter_social_posts (
    user_id, event_id, account_id, platform, account_label,
    media_kind, media_url, caption, status, dry_run, tiktok_settings
  )
  VALUES (
    p_user_id, p_event_id, p_account_id, p_platform, coalesce(p_account_label, ''),
    p_media_kind, p_media_url, coalesce(p_caption, ''), 'posting', coalesce(p_dry_run, false), p_tiktok_settings
  )
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_finish_post(
  p_post_id          uuid,
  p_status           text,
  p_external_post_id text DEFAULT NULL,
  p_container_id     text DEFAULT NULL,
  p_permalink        text DEFAULT NULL,
  p_error_code       text DEFAULT NULL,
  p_error_message    text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.promoter_social_posts;
BEGIN
  UPDATE public.promoter_social_posts
  SET
    status           = p_status,
    external_post_id = coalesce(p_external_post_id, external_post_id),
    container_id     = coalesce(p_container_id, container_id),
    permalink        = coalesce(p_permalink, permalink),
    error_code       = p_error_code,
    error_message    = p_error_message,
    completed_at     = CASE WHEN p_status IN ('posted', 'failed') THEN now() ELSE completed_at END
  WHERE id = p_post_id
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_list_event_posts(
  p_user_id  uuid,
  p_event_id uuid
)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC), '[]'::jsonb)
  FROM public.promoter_social_posts p
  WHERE p.event_id = p_event_id
    AND (
      p.user_id = p_user_id
      OR EXISTS (SELECT 1 FROM public.app_admins adm WHERE adm.user_id = p_user_id)
    );
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_get_event_for_user(
  p_user_id  uuid,
  p_event_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_ev   public.events;
  v_is_admin boolean := false;
  v_media jsonb := '[]'::jsonb;
BEGIN
  SELECT EXISTS (SELECT 1 FROM public.app_admins WHERE user_id = p_user_id) INTO v_is_admin;

  SELECT * INTO v_ev
  FROM public.events
  WHERE id = p_event_id
    AND removed_at IS NULL
    AND (owner_id = p_user_id OR v_is_admin)
  LIMIT 1;

  IF v_ev.id IS NULL THEN
    RETURN NULL;
  END IF;

  -- event_media columns on prod: media_type ('image' | 'video' | 'audio'), sort_order, poster_url, status.
  -- 'kind' is the name the composer uses for image / video.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id,
    'kind', m.media_type,
    'url', m.url,
    'poster_url', m.poster_url
  ) ORDER BY m.sort_order ASC, m.created_at ASC), '[]'::jsonb)
  INTO v_media
  FROM public.event_media m
  WHERE m.event_id = v_ev.id
    AND m.status = 'approved'
    AND m.media_type IN ('image', 'video');

  RETURN jsonb_build_object(
    'id', v_ev.id,
    'title', v_ev.title,
    'venue', v_ev.venue,
    -- events has no city column: city comes from the linked venue (events.venue_id -> venues.city).
    'city', (SELECT v.city FROM public.venues v WHERE v.id = v_ev.venue_id),
    'starts_at', v_ev.starts_at,
    'ends_at', v_ev.ends_at,
    -- events has no price column: ticket_price is the listed admission price.
    'price', v_ev.ticket_price,
    'slug', v_ev.slug,
    'flyer_url', v_ev.flyer_url,
    'flyer_media_type', v_ev.flyer_media_type,
    'flyer_media_url', v_ev.flyer_media_url,
    'media', v_media
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.promoter_social_user_info(p_user_id uuid)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', u.id,
    'email', lower(coalesce(u.email, '')),
    'is_admin', EXISTS (SELECT 1 FROM public.app_admins adm WHERE adm.user_id = u.id)
  )
  FROM auth.users u
  WHERE u.id = p_user_id
  LIMIT 1;
$$;

-- Restrict all service RPCs strictly to service_role
REVOKE ALL ON FUNCTION public.promoter_social_upsert_account(uuid, text, text, text, text, text, text, text, text[], timestamptz, timestamptz, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_list_accounts(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_get_account_with_tokens(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_update_tokens(uuid, text, text, timestamptz, timestamptz, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_disconnect_account(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_delete_provider_user(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_deletion_status(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_create_post(uuid, uuid, uuid, text, text, text, text, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_finish_post(uuid, text, text, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_list_event_posts(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_get_event_for_user(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.promoter_social_user_info(uuid) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.promoter_social_upsert_account(uuid, text, text, text, text, text, text, text, text[], timestamptz, timestamptz, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_list_accounts(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_get_account_with_tokens(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_update_tokens(uuid, text, text, timestamptz, timestamptz, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_disconnect_account(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_delete_provider_user(text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_deletion_status(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_create_post(uuid, uuid, uuid, text, text, text, text, text, boolean, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_finish_post(uuid, text, text, text, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_list_event_posts(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_get_event_for_user(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.promoter_social_user_info(uuid) TO service_role;
