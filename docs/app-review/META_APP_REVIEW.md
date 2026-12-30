# Meta App Review Submission Packet — Promoter Social Posting

**Meta app:** the existing **Events Import** app, App ID `1652819492438847` (credentials in Vercel as `META_IMPORT_APP_ID` / `META_IMPORT_APP_SECRET`; optional override `PROMOTER_META_APP_ID` / `PROMOTER_META_APP_SECRET`). Not the admin-posting app (`META_APP_ID` / `META_APP_SECRET`), which must stay unchanged.  
**App:** High Energy Events (`https://highenergy.app`)  
**Feature:** Per-promoter publishing of event flyers (images and animated flyer MP4s) to their own connected Facebook Pages and Instagram professional accounts.

---

## 1. Platform & App Dashboard Settings

Configure these exact URLs in **Meta for Developers → App Settings → Basic** and **Facebook Login for Business → Settings**:

| Setting | Value |
|---|---|
| **App Domains** | `highenergy.app` |
| **Site URL** | `https://highenergy.app/` |
| **Privacy Policy URL** | `https://highenergy.app/privacy` |
| **Terms of Service URL** | `https://highenergy.app/terms` |
| **User Data Deletion — Callback URL** | Keep the existing `https://highenergy.app/api/social-import/data-deletion`, or use `https://highenergy.app/api/promoter-social/meta-data-deletion`. Both delete the user's flyer-import connections and promoter posting connections + encrypted tokens. |
| **User Data Deletion — Instructions URL** | `https://highenergy.app/data-deletion` |
| **Deauthorize Callback URL** | Keep the existing `https://highenergy.app/api/social-import/deauthorize`, or use `https://highenergy.app/api/promoter-social/meta-deauthorize` (same combined deletion). |
| **Valid OAuth Redirect URIs** | Add `https://highenergy.app/api/promoter-social/meta-callback` and keep the existing `https://highenergy.app/api/social-import/callback`. |

*(Note: The Events Import app already has one data-deletion and one deauthorize URL configured; a Meta app has only one of each, so keep those unless you intentionally switch. Every callback verifies `signed_request` against whichever configured app secret matches (`PROMOTER_META_APP_SECRET`, `META_IMPORT_APP_SECRET`, or `META_APP_SECRET`). Both `meta-data-deletion` and `meta-deauthorize` respond `200 OK` to `GET`/`HEAD` for Meta's dashboard URL validator, and process HMAC-SHA256-verified `POST signed_request` payloads returning `{ url, confirmation_code }` pointing to `https://highenergy.app/api/promoter-social/deletion-status?code=<code>`.)*

---

## 2. Requested Permissions & Paste-Ready Use-Case Descriptions

Request **Advanced Access** for these permissions (all 6 are requested in `api/_lib/promoterSocial.js`):

### `pages_show_list`
- **Graph API calls:** `GET /v24.0/me/accounts?fields=id,name,access_token,picture{url},instagram_business_account{...}`
- **Use-case description (paste into Meta App Review):**
  > High Energy Events (highenergy.app) is a local nightlife and live-events platform where event promoters list their upcoming events and sell tickets. Promoters connect their Facebook account to publish their own event flyers to Facebook Pages they manage. We use `pages_show_list` strictly to retrieve the list of Facebook Pages the promoter granted in the Facebook Login dialog so they can see and select which Page(s) to post to inside our "Share to my accounts" composer. We never store or display Pages the user did not authorize.

### `pages_read_engagement`
- **Graph API calls:** `GET /v24.0/me/accounts` (Page name, picture, linked Instagram Business Account) and `GET /v24.0/{post-id}?fields=permalink_url`
- **Use-case description (paste into Meta App Review):**
  > After a promoter connects their Facebook Page and publishes an event flyer from High Energy Events, we use `pages_read_engagement` to display the Page's name and linked Instagram professional account in the composer and to fetch the `permalink_url` of the post just created so the promoter can click "View post" in their event post history to verify it live on Facebook.

### `pages_manage_posts`
- **Graph API calls:** `POST /v24.0/{page-id}/photos` (event flyer image) and `POST /v24.0/{page-id}/videos` (animated flyer MP4)
- **Use-case description (paste into Meta App Review):**
  > Event promoters manage their event flyers, dates, venues, and ticket links on High Energy Events. On their event management page ("Share to my accounts"), a promoter can select one of their connected Facebook Pages, choose their event flyer image or animated flyer MP4, edit the prefilled caption, preview the post, and click "Post now". We use `pages_manage_posts` strictly to publish that user-initiated post to the promoter's selected Facebook Page. Nothing is ever posted automatically or without an explicit click on "Post now".

### `instagram_basic`
- **Graph API calls:** `GET /v24.0/me/accounts?fields=...,instagram_business_account{id,username,name,profile_picture_url}` and `GET /v24.0/{ig-media-id}?fields=permalink`
- **Use-case description (paste into Meta App Review):**
  > Promoters on High Energy Events connect their Instagram professional (Business or Creator) account linked to their Facebook Page so they can share their event flyers to Instagram. We use `instagram_basic` to identify the linked Instagram account's username, display name, and profile picture in the account picker, and to read back the `permalink` of posts published by the promoter so they can open their live Instagram post from High Energy Events.

### `instagram_content_publish`
- **Graph API calls:** `GET /v24.0/{ig-user-id}/content_publishing_limit`, `POST /v24.0/{ig-user-id}/media` (single image or `media_type=REELS` for animated flyer MP4), `GET /v24.0/{container-id}?fields=status_code`, `POST /v24.0/{ig-user-id}/media_publish`
- **Use-case description (paste into Meta App Review):**
  > From the "Share to my accounts" composer on their event page in High Energy Events, a promoter can select their connected Instagram professional account, choose their event flyer image or 6-second animated flyer MP4, edit the caption, preview the media, and click "Post now". We check the account's publishing quota, create the Instagram media container (Feed photo or Reel), wait for Instagram processing to finish, and publish it via `media_publish`. Every post is explicitly initiated by the promoter.

### `business_management`
- **Graph API calls:** `GET /v24.0/me/accounts` (for Pages and linked Instagram professional accounts managed inside Meta Business Manager)
- **Use-case description (paste into Meta App Review):**
  > Many nightlife venues and event promotion companies manage their Facebook Pages and linked Instagram professional accounts inside Meta Business Portfolio / Business Manager. We request `business_management` solely so those Business-managed Pages and linked Instagram accounts appear in `/me/accounts` when the promoter connects their account to publish event flyers. We do not read or modify any other Business Manager assets, ad accounts, or billing settings.

---

## 3. Step-by-Step Reviewer Instructions (Paste into Meta App Review)

1. Go to `https://highenergy.app/signin` and sign in with the provided **Test Promoter** credentials:
   - Email: `<PROVIDE TEST PROMOTER EMAIL IN META REVIEW FORM>`
   - Password: `<PROVIDE TEST PROMOTER PASSWORD IN META REVIEW FORM>`
   *(Ensure this test user's email or Supabase UUID is listed in `PROMOTER_SOCIAL_ALLOWLIST` and `PROMOTER_SOCIAL_ENABLED=1`, `PROMOTER_SOCIAL_DRY_RUN=0`.)*
2. After signing in, open **My Events** at `https://highenergy.app/me/events`.
3. On the test event row, click **Share to my accounts** (opens `/me/events/<event-id>/share`).
4. In **1. Connected accounts**, click **+ Connect Facebook & Instagram**.
5. Complete the Facebook Login dialog, selecting the test Facebook Page and its linked Instagram professional account, and approve the requested permissions.
6. You are redirected back to High Energy Events with a green confirmation banner, and both the Facebook Page and linked Instagram account appear under **1. Connected accounts** (tokens are encrypted server-side and never exposed in browser network responses).
7. Check both the Facebook Page and Instagram account checkboxes.
8. In **2. Choose media & caption**, confirm the prefilled event flyer image (or switch to Animated flyer MP4), review the live preview, and edit the caption if desired.
9. Click **Post now**.
10. Observe the **Post history for this event** section update to `posted` with clickable **View post →** links opening the live Facebook Page post and Instagram post/Reel.
11. *(Optional disconnect verification)* Click **Disconnect** next to an account to verify immediate removal of the connection and server-side deletion of its encrypted token.

---

## 4. Test Promoter & Test Account Setup (Before Submitting)

- Create a dedicated test promoter account on `https://highenergy.app` (e.g., `reviewer-meta@highenergy.app`), grant them creator access, and create at least 1 sample event with both a static flyer image and an animated flyer MP4.
- Add that test user's email or Supabase UUID to `PROMOTER_SOCIAL_ALLOWLIST` in Vercel.
- Ensure `PROMOTER_SOCIAL_ENABLED=1` and `PROMOTER_SOCIAL_DRY_RUN=0` on production (or a dedicated review deployment).
- In Meta for Developers → **App Roles → Roles**, add a test Facebook account (or Meta Test User if supported for your app type) that administers a test Facebook Page linked to a test Instagram Business/Creator account.

---

## 5. Screencast Script (Shot List)

Record a crisp 1080p screen recording (no audio needed, optional concise captions/cursor highlights, 2–3 minutes total). You can record one comprehensive video or split per permission:

1. **Shot 1 — Sign in & Event Management (0:00–0:20):**
   - Show `https://highenergy.app/signin`, log in as the test promoter, navigate to `https://highenergy.app/me/events`.
   - Click **Share to my accounts** on the sample event.
2. **Shot 2 — Facebook Login OAuth Flow (`pages_show_list`, `business_management`, `instagram_basic`) (0:20–0:55):**
   - Click **+ Connect Facebook & Instagram**.
   - Show the Facebook Login consent dialog clearly displaying the High Energy Events app name, Page selection, Instagram account selection, and permission toggles.
   - Complete login and show the redirect back to `/me/events/<id>/share` with the connected Facebook Page and linked Instagram `@handle` listed.
3. **Shot 3 — Compose & Publish to Facebook Page (`pages_manage_posts`, `pages_read_engagement`) (0:55–1:35):**
   - Select the connected Facebook Page.
   - Show the event flyer preview and edit the caption slightly (demonstrating user control).
   - Click **Post now**.
   - Show the `posted` status in **Post history** and click **View post →** to open the live Facebook Page showing the newly published flyer and caption.
4. **Shot 4 — Compose & Publish to Instagram (`instagram_content_publish`, `instagram_basic`) (1:35–2:20):**
   - Return to `/me/events/<id>/share`, select the connected Instagram professional account.
   - Select the Event Flyer Image (or Animated Flyer MP4 for Reel), show the preview, and click **Post now**.
   - Show the `posted` status (or `processing` → click **Check status** → `posted`) and click **View post →** to open the live Instagram post/Reel.
5. **Shot 5 — Disconnect / Data Deletion (2:20–2:40):**
   - Click **Disconnect** on one account, showing it immediately removed from the list.
   - Briefly open `https://highenergy.app/data-deletion` to show user data deletion instructions.

---

## 6. Business Verification Checklist

- [ ] Meta Business Portfolio selected: **High Energy Entertainment** (Business ID `932005593340751`) — or your verified legal business portfolio.
- [ ] Business legal name, address, and phone number match official documents (Michigan LLC / DBA / EIN letter / utility bill or bank statement).
- [ ] Domain `highenergy.app` verified in Meta Business Settings → Brand Safety → Domains.
- [ ] App linked to the verified Business Portfolio in Meta for Developers → App Settings → Basic.
- [ ] Privacy Policy (`https://highenergy.app/privacy`), Terms (`https://highenergy.app/terms`), and Data Deletion (`https://highenergy.app/data-deletion`) live and returning HTTP 200.
- [ ] Data Deletion Callback (`https://highenergy.app/api/promoter-social/meta-data-deletion`) tested in Meta App Dashboard.
