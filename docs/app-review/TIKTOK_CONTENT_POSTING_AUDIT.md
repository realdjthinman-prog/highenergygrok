# TikTok Content Posting API Audit Submission Packet

**App Name:** High Energy Events  
**Website:** `https://highenergy.app`  
**Products:** Login Kit (Web) + Content Posting API (Direct Post)

---

## 1. App Description (Paste into TikTok for Developers)

> High Energy Events (highenergy.app) is a local nightlife and live-events platform where event promoters create event listings, sell tickets, and generate event flyers and short animated promo videos. With TikTok Login Kit and the Content Posting API, approved promoters can connect their own TikTok account and publish their event flyer image or animated flyer MP4 directly from their High Energy event management page. Before every post, High Energy queries the creator's TikTok settings (`creator_info/query`), displays a live media preview and editable caption, requires the creator to manually select their privacy level (with no default), choose interaction settings (Comment/Duet/Stitch, unchecked by default and respecting TikTok account restrictions), optionally declare commercial content (Your Brand / Branded Content), and explicitly accept TikTok's Music Usage Confirmation (and Branded Content Policy when applicable).

---

## 2. OAuth, Scopes & Endpoint Configuration

Configure these exact settings in **TikTok for Developers → Manage Apps → High Energy Events**:

| Setting | Value |
|---|---|
| **Platform** | Web |
| **Web / Official URL** | `https://highenergy.app` |
| **Terms of Service URL** | `https://highenergy.app/terms` |
| **Privacy Policy URL** | `https://highenergy.app/privacy` |
| **Login Kit — Redirect URI** | `https://highenergy.app/api/promoter-social/tiktok-callback` |
| **PKCE** | Enabled (`S256` — `code_challenge` + `code_verifier` stored in encrypted HttpOnly cookie) |
| **Scopes Requested** | `user.info.basic`, `video.publish`, `video.upload` |
| **Content Posting API** | Direct Post enabled (Video `/v2/post/publish/video/init/` + Photo `/v2/post/publish/content/init/`) |
| **Webhook URL (optional revoke notifications)** | `https://highenergy.app/api/promoter-social/tiktok-webhook` |

---

## 3. Domain / URL Ownership Verification Steps (Required for `PULL_FROM_URL`)

TikTok's Content Posting API requires verifying every domain whose URLs are passed to `PULL_FROM_URL`:

1. In **TikTok for Developers → Your App → Content Posting API → Manage URL Properties**, click **Verify a URL property**.
2. Add `https://highenergy.app/` and your public R2 media hostname (e.g., the custom domain serving `events.flyer_url` and `events.flyer_media_url`).
3. Choose **File verification** (or **DNS TXT record** if verifying a root/CDN domain):
   - For file verification on `highenergy.app`: download TikTok's `tiktok-developers-site-verification=<token>.txt` file, place it in `public/` in this repo, deploy to Vercel, and click **Verify** in TikTok Developer Portal.
   - For DNS verification on your R2 custom domain (Cloudflare): add the provided `TXT` record `tiktok-developers-site-verification=<token>` in Cloudflare DNS and click **Verify**.
4. Confirm status shows **Verified** before submitting the audit.

---

## 4. UX Compliance Checklist (Mapped 1-to-1 to TikTok's Content Posting Guidelines)

TikTok rejects Content Posting API audits if even one UX requirement is missing. Every requirement is implemented in `src/pages/PromoterSocialShare.jsx`, `src/lib/promoterSocialApi.js`, and enforced server-side in `api/_lib/tiktok.js`:

| # | TikTok UX Guideline | Implementation in High Energy Events | Status |
|---|---|---|---|
| 1 | **Query `creator_info` before rendering posting controls** | Selecting a TikTok account calls `GET /api/promoter-social/tiktok-creator-info` → `POST /v2/post/publish/creator_info/query/`. | Implemented |
| 2 | **Display creator's TikTok nickname** | Displays `Posting as <creator_nickname>` at the top of the TikTok publishing settings panel. | Implemented |
| 3 | **Check posting limits & max video duration** | Surfaces `max_video_post_duration_sec` in the UI and maps `spam_risk_too_many_posts` / `spam_risk_user_banned_from_posting` to clear user errors. | Implemented |
| 4 | **Privacy level selector with NO default value** | `defaultTikTokSettings().privacy_level === ''`; `<select>` starts on `"Select privacy level..."` and populates strictly from `creator_info.privacy_level_options`. Submit button stays disabled until selected; server rejects empty privacy level. | Implemented |
| 5 | **Interaction settings (Comment, Duet, Stitch) unchecked by default** | `allow_comment`, `allow_duet`, `allow_stitch` all initialize to `false`. | Implemented |
| 6 | **Disable interaction toggles when disabled in `creator_info`** | Checkboxes are `disabled` and greyed out whenever `comment_disabled`, `duet_disabled`, or `stitch_disabled` is `true` in `creator_info`; server also forces them `false`. (Duet/Stitch hidden for photo posts.) | Implemented |
| 7 | **Commercial Content Disclosure toggle (off by default)** | `commercial_content` starts `false`. When toggled ON, user must choose **Your brand** (`brand_organic_toggle`) and/or **Branded content** (`brand_content_toggle`). Shows exact label preview (`"Promotional content"` / `"Paid partnership"`). Submit stays disabled if ON with neither checked. | Implemented |
| 8 | **Branded Content cannot be Private (`SELF_ONLY`)** | Checking **Branded content** clears `SELF_ONLY` if selected and disables the `SELF_ONLY` option with inline explanation; server also rejects `brand_content && privacy === 'SELF_ONLY'`. | Implemented |
| 9 | **Editable title/caption & full content preview** | Live `<video controls>` / `<img>` preview and editable caption textarea (`0 / 2200` counter) shown before posting. | Implemented |
| 10 | **Explicit user consent / Music Usage Confirmation** | Required checkbox directly above **Post now**: `"By posting, you agree to TikTok's Music Usage Confirmation."` Automatically updates to `"By posting, you agree to TikTok's Branded Content Policy and Music Usage Confirmation."` when Branded Content is enabled, with working links to TikTok's official policy pages. | Implemented |
| 11 | **Async processing notice & status polling** | After clicking **Post now**, displays a notice that TikTok may take a few minutes to process and show the post, logs the `publish_id`, and provides a **Check status** button calling `/v2/post/publish/status/fetch/`. | Implemented |
| 12 | **Token security & revocation** | Access and refresh tokens are AES-256-GCM encrypted in `he_private.promoter_social_tokens` (never sent to browser), auto-refreshed before 24h expiry, and revoked via `/v2/oauth/revoke/` on Disconnect. | Implemented |

---

## 5. Demo Video Script (Shot-by-Shot for TikTok Audit)

Record a single continuous 1080p screen recording (2–3 minutes) in Sandbox/Development mode with `PROMOTER_SOCIAL_DRY_RUN=0` and a TikTok Sandbox test user:

1. **Shot 1 — Sign In & Navigate to Composer (0:00–0:20):**
   - Sign in at `https://highenergy.app/signin`, open `https://highenergy.app/me/events`, and click **Share to my accounts** on an event with an animated flyer MP4.
2. **Shot 2 — TikTok Login Kit OAuth Flow with PKCE (0:20–0:55):**
   - Click **+ Connect TikTok**.
   - Show the TikTok OAuth authorization screen displaying High Energy Events and requested scopes (`user.info.basic`, `video.publish`, `video.upload`).
   - Click **Authorize** and show the redirect back to `/me/events/<id>/share` with the connected TikTok creator listed.
3. **Shot 3 — Select Account, Media Preview & Creator Info (0:55–1:25):**
   - Check the connected TikTok account.
   - Highlight the **TikTok publishing settings** panel showing the creator's nickname and max video length loaded from `creator_info/query`.
   - Show the **Content preview** playing the animated flyer MP4 and edit the **Caption**.
4. **Shot 4 — Demonstrate All Audit-Required Controls (1:25–2:15):**
   - Show that **Who can view this post** starts blank (`"Select privacy level..."`) and **Post now** is disabled.
   - Show **Comment / Duet / Stitch** all unchecked by default (and any disabled ones greyed out).
   - Toggle **Disclose commercial content** ON → show **Your brand** and **Branded content** options → check **Branded content** to demonstrate that `Only me (Private)` becomes disabled and the consent text updates to include **Branded Content Policy** → then set your desired disclosure/privacy choice (e.g. `Only me (Private)` in Sandbox mode with commercial content off, or `Everyone` / `Friends`).
   - Check the **Music Usage Confirmation** consent checkbox so **Post now** becomes enabled.
5. **Shot 5 — Publish & Verify Status on TikTok (2:15–2:50):**
   - Click **Post now**.
   - Show the confirmation banner noting TikTok processing time and the new row in **Post history for this event** (`processing` → click **Check status** → `posted`).
   - Switch to the TikTok test account profile (web or mobile mirror) showing the posted video live with the chosen privacy level and caption.
6. **Shot 6 — Disconnect (2:50–3:05):**
   - Return to High Energy Events and click **Disconnect** next to the TikTok account to show token removal.
