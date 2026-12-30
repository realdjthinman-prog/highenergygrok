# Promoter Social Posting — App Review & Deployment Guide

High Energy Events (`https://highenergy.app`) allows approved event promoters to connect their own **Facebook Pages**, **Instagram professional accounts**, and **TikTok** accounts and publish their own event flyers (image or animated flyer MP4) directly from `/me/events/:id/share`.

Everything ships **dark by default** behind a feature flag (`PROMOTER_SOCIAL_ENABLED`) and an allow-list of test promoters (`PROMOTER_SOCIAL_ALLOWLIST`) so it can run safely in Development / Sandbox mode while Meta App Review and TikTok Content Posting API audits are pending.

---

## Review Packets in This Folder

- [Meta App Review Packet](./META_APP_REVIEW.md) — per-permission use cases, reviewer instructions, test promoter setup, shot-by-shot screencast scripts, Business Verification checklist, and platform URLs.
- [TikTok Content Posting API Audit Packet](./TIKTOK_CONTENT_POSTING_AUDIT.md) — app description, 1-to-1 UX compliance checklist, shot-by-shot demo video script, scopes, redirect URIs, and domain verification steps.

---

## Environment Variables Required (Vercel — Server Only)

Set these in Vercel (Production & Preview) only after owner approval. **Never** prefix any of these with `VITE_`.

| Variable | Required | Description |
|---|---|---|
| `PROMOTER_SOCIAL_ENABLED` | Yes | Set `1` to enable the feature (unset/`0` keeps the feature dark). |
| `PROMOTER_SOCIAL_ALLOWLIST` | Yes | Comma-separated Supabase user UUIDs or emails of test promoters during review (e.g. reviewer test account + owner). Only listed accounts get access; admins are not allowed automatically. Set `*` after both reviews pass to open to all promoters. |
| `PROMOTER_SOCIAL_DRY_RUN` | Optional | Set `1` during internal testing to log API calls without publishing to real social accounts. Set `0` (or unset) when recording screencasts and for live review. |
| `TOKEN_ENCRYPTION_KEY` | Yes | 32-byte key (64-char hex or base64, e.g. `openssl rand -hex 32`) used for AES-256-GCM encryption of OAuth access/refresh tokens in `he_private.promoter_social_tokens`. (Falls back to `META_IMPORT_TOKEN_KEY` if already set.) |
| `META_IMPORT_APP_ID` | For FB/IG | Already set in Vercel production. App ID of the **Events Import** Meta app (1652819492438847), which promoter posting reuses. |
| `META_IMPORT_APP_SECRET` | For FB/IG | Already set in Vercel production. App Secret of the Events Import app (OAuth code exchange + `signed_request` verification). |
| `PROMOTER_META_APP_ID` / `PROMOTER_META_APP_SECRET` | Optional | Override only if promoter posting should use a different Meta app than Events Import. |
| `META_APP_ID` / `META_APP_SECRET` | Not used for OAuth | These belong to the admin-posting Meta app. **Do not overwrite them.** `META_APP_SECRET` is only accepted as one of the secrets that may verify a data-deletion / deauthorize `signed_request`. |
| `META_LOGIN_CONFIG_ID` | Optional | Facebook Login for Business Configuration ID (if using Login for Business instead of classic OAuth scopes). |
| `META_GRAPH_VERSION` | Optional | Defaults to `v24.0`. |
| `TIKTOK_CLIENT_KEY` | For TikTok | TikTok Login Kit / Content Posting API Client Key. |
| `TIKTOK_CLIENT_SECRET` | For TikTok | TikTok Client Secret (used for PKCE token exchange, refresh, revoke, and webhook signature verification). |
| `TIKTOK_WEBHOOK_SECRET` | Optional | Override if TikTok webhook secret differs from `TIKTOK_CLIENT_SECRET`. |
| `PUBLIC_SITE_ORIGIN` | Optional | Defaults to `https://highenergy.app`. |

---

## Database Migration Awaiting Production Approval

- `supabase/migrations/20270201000000_promoter_social_posting.sql`
  - Creates `public.promoter_social_accounts` (RLS: owner-only `SELECT`, no token columns)
  - Creates `he_private.promoter_social_tokens` (AES-256-GCM encrypted tokens; `REVOKE ALL` from `anon`/`authenticated`; `service_role` only)
  - Creates `public.promoter_social_posts` (per-event post history & status log; RLS: owner-only `SELECT`)
  - Creates `he_private.promoter_social_deletions` (confirmation codes for Meta Data Deletion & TikTok revoke callbacks)
  - Creates `service_role`-only RPCs for atomic upsert, token refresh, disconnect, deletion, and event access checks.

---

## Owner Action Checklist (Must Be Done by Thinman)

1. **Approve & apply migration** `20270201000000_promoter_social_posting.sql` on Supabase prod (`amcigukirevotwxzjlxq`).
2. **Approve & add Vercel env vars** (generate `TOKEN_ENCRYPTION_KEY`, set `PROMOTER_SOCIAL_ENABLED=1`, set `PROMOTER_SOCIAL_ALLOWLIST` to your test promoter account(s), plus Meta & TikTok app credentials).
3. **Meta for Developers**:
   - Use the existing **Events Import** Meta app (`1652819492438847`); no new Meta app is needed. Add the publishing permissions to it and submit App Review there. (Business portfolio: `High Energy Entertainment` / `932005593340751`).
   - Complete **Business Verification** if not already verified.
   - Add the OAuth Redirect URI `https://highenergy.app/api/promoter-social/meta-callback` (keep the existing import redirect URI). Keep the existing Data Deletion / Deauthorize callback URLs (`/api/social-import/data-deletion`, `/api/social-import/deauthorize`) or switch them to the promoter ones; both pairs now delete the user's flyer-import connections and promoter posting connections. Details in `META_APP_REVIEW.md`).
   - Record the screencasts using the shot list in `META_APP_REVIEW.md` and submit App Review.
4. **TikTok for Developers**:
   - Create a TikTok Developer App, add **Login Kit** and **Content Posting API** (Direct Post enabled).
   - Configure Redirect URI, Privacy Policy URL, Terms URL, and complete **URL/Domain Verification** for `https://highenergy.app` (and media CDN host if different).
   - Record the demo video using the shot list in `TIKTOK_CONTENT_POSTING_AUDIT.md` and submit the Content Posting API Audit.
5. **After approvals**: set `PROMOTER_SOCIAL_ALLOWLIST=*` (or keep allow-listed for gradual rollout) and ensure `PROMOTER_SOCIAL_DRY_RUN` is unset/`0`.
