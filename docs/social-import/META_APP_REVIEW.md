# Meta App Review, Business Verification and policy pages: import events from Instagram / Facebook

Why this is needed:
- Without review, only people with a role on the Meta app (admin, developer, tester) can connect (Standard Access).
- To let any promoter or venue connect, every permission below needs **Advanced Access**. That takes App Review **and**
  Business Verification (required for Advanced Access since Feb 2023:
  [business verification](https://developers.facebook.com/docs/development/release/business-verification),
  [app review](https://developers.facebook.com/documentation/instagram-platform/app-review)).

Typical timelines (Meta doesn't commit to any):
- Business Verification: a few days to 2 weeks, longer if documents are rejected.
- App Review: about 5 business days per submission. Rejections are common on the first try, usually over the screencast.

## Permissions (Facebook Login for Business path)

Request exactly these. Each needs its own use-case text and screencast. The text below can be pasted in.

| permission | what we call | use-case text |
|---|---|---|
| `pages_show_list` | `GET /me/accounts` | "High Energy is an events calendar for Detroit nightlife. Promoters and venues connect their Facebook Page so we can find the event flyers they post. We use pages_show_list only to list the Pages the user manages, so they can see which Page was connected. We don't show or store Pages they didn't choose in the dialog." |
| `pages_read_engagement` | `GET /{page-id}/posts` (message, created_time, permalink_url, full_picture, attachments) and Page name / linked Instagram account | "We read the posts on the connected Page to find event flyer images. When a post looks like a flyer, we show the Page admin a private 'Make this an event?' card on High Energy. They review the details we read from the flyer and decide whether to publish. Nothing is published automatically and we never post to the Page." |
| `pages_manage_metadata` | `POST/DELETE /{page-id}/subscribed_apps?subscribed_fields=feed` | "We subscribe our app to the connected Page's feed webhook so a newly posted flyer shows up in the admin's import list within minutes, without us polling Facebook. We unsubscribe when the user disconnects. We don't change any other Page settings." |
| `instagram_basic` | `GET /{ig-user-id}?fields=username,name`, `GET /{ig-user-id}/media`, `GET /{ig-user-id}/stories` | "Venues and promoters post their event flyers on the Instagram professional account linked to their Page. We read their own recent posts and stories (image, caption, permalink, time) to find flyers and offer to turn them into events on High Energy. A copy of the flyer image is kept only so the user can create the event. Unused copies are deleted when they disconnect or ask for data deletion." |
| `business_management` | Required by Meta when the user's Page / Instagram access comes through a Business Manager (`/me/accounts` returns those Pages only with this permission) | "Many venues manage their Page and Instagram through Meta Business Manager. business_management is needed so the Pages and Instagram accounts they selected in the dialog are returned to us. We read nothing else from the business." |

Notes:
- **Dropping `business_management`.** If the first submission is rejected over it, drop it from the configuration and the
  code (`FB_SCOPES` in `api/_lib/socialImport.js`) and resubmit. Users whose Page is managed only through a Business portfolio
  will then see `no_pages`.
- **We don't request:**
  - `pages_manage_posts`, `instagram_content_publish`, `pages_read_user_content` (no publishing, no reading of other people's
    content);
  - `instagram_manage_comments`, `instagram_manage_insights`.
- **Optional Instagram Login app** (only if you enable `META_IG_APP_*`): `instagram_business_basic`, with the same use-case text
  as `instagram_basic`. It's a separate app with a separate review.

Note: the screencast needs the import UI (Connected accounts and `/import`), which isn't built yet (backend only on this branch).

## Screencast script (one recording can cover every permission; show the permission name on screen as you go)

Use a test Facebook account that manages a test Page with a linked Instagram Business account. Upload a flyer post to each
first. Record in English, 1080p, no audio needed, with captions or on-screen text.

1. Open https://highenergy.app and sign in as a promoter. Show the profile badge "Promoter".
2. Go to Profile → Connected accounts and click **Connect Facebook / Instagram**.
3. In Meta's dialog, choose the test Page and its Instagram account. Show that the permission list matches the ones requested.
   Click Continue.
4. You're back on High Energy: "Connected 2 accounts". Overlay: `pages_show_list` (Page listed), `instagram_basic` (IG
   username shown).
5. Open **Import events**. Show the cards for the Facebook post and the Instagram post. Overlay: `pages_read_engagement` and
   `instagram_basic`: "flyer found in your recent posts".
6. Click **Make this an event?** on the Instagram card. Show the create form filled in from the flyer, then edit a field. Click
   Publish. Show the event page with the "View on Instagram" link.
7. Publish a new flyer post on the test Page in another tab. Back on High Energy, refresh **Import events** after about 1
   minute and the new card appears. Overlay: `pages_manage_metadata`: "Page feed webhook".
8. Click **Dismiss** on a card to show the user is in control.
9. Profile → Connected accounts → **Disconnect**: "Disconnected; imported drafts deleted".
10. If you kept `business_management`, repeat step 3 with a Page owned by a Business portfolio and show it in the list.

**Test credentials for reviewers** (App Review form): a High Energy test login with the promoter role, plus the test Facebook
user's email and password. You can also give the reviewer a role on the test Page instead. Keep these out of the repo and type
them only into the Meta form.

## Business Verification

App dashboard → *Settings → Basic → Verification*, or Business Settings → *Security Center → Start verification*. You need:
- the legal business name, address and phone, matching your documents;
- a document: business registration or articles, a utility bill, or a bank statement in the business name;
- a website (highenergy.app) that mentions the business name. A footer line "© High Energy, LLC" (use your real legal name)
  helps;
- a domain-verified email or phone for the verification code.

## Pages and URLs Meta requires

| field (App settings → Basic) | value | status |
|---|---|---|
| Privacy Policy URL | `https://highenergy.app/privacy` | **missing: the app has no /privacy or /terms route yet** (checked `src/`). Write it, see below |
| Terms of Service URL | `https://highenergy.app/terms` | to check |
| User data deletion | **Data deletion callback URL** `https://highenergy.app/api/social-import/data-deletion` | implemented |
| Deauthorize callback URL (Facebook Login settings) | `https://highenergy.app/api/social-import/deauthorize` | implemented |
| App icon 1024×1024, category "Lifestyle" or "Entertainment", contact email | | to fill |

**What the privacy policy must say** (add a "Connected Instagram / Facebook accounts" section):
- **What we read:** your Page and Instagram account name and id, and your recent posts and stories (images, captions, links,
  times).
- **Why:** only to find event flyers and offer to turn them into events you control. We don't post, comment, message or read
  insights.
- **What we keep:**
  - an encrypted access token;
  - copies of flyer images and captions for posts in your import list;
  - events you choose to publish (public, like any event).
- **How long:**
  - until you disconnect, remove the app in Facebook settings, or ask for deletion;
  - unpublished imports are deleted then. Published events stay unless you delete them.
- **How to delete:**
  - Disconnect on your profile;
  - or remove "High Energy" under Facebook Settings → Apps and websites / Business integrations (we get a deletion callback and
    show a confirmation code at `/api/social-import/deletion-status`);
  - or email the contact address.

**How the data deletion callback works** ([spec](https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback)):
1. Meta POSTs a `signed_request`. We verify it with HMAC-SHA256 using `META_APP_SECRET` (or `META_IG_APP_SECRET`).
2. We delete every connection whose `meta_user_id` is that user, along with their tokens, the items that never became events,
   and our image copies.
3. We respond `{ url, confirmation_code }`. The `url` is a public status page showing "Done. ... deleted N connected account(s)
   ...".
4. If Meta calls more than once, it's handled (each call gets its own code). It also works while the feature is dark, so Meta's
   automated check passes before launch.
