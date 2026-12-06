# Meta setup for brand-account posting (Standard Access)

This is what you need to do so the admin tool can post to **your own** Facebook Page and Instagram professional account. You do not need Meta App Review for this, as long as the app and the Page / Instagram account all sit in the same Business portfolio and only your team uses the app.

The old site used the same kind of access: a Business-type app and Facebook Login, with you connecting your Page. Production showed one connected user and posts from Feb to Jun 2026, until the stored user token expired on 22 Aug 2026. The rebuild uses a **system-user token** instead of a personal login, so it does not expire on that 60-day cycle.

"Basic access" in Meta's current wording is **Standard Access** (the dashboard may also say **Limited access**). It is enough when the people or system users who post already have a role on the app, and the assets (Page, Instagram, app) are in the same business. **Advanced Access** and App Review are only needed later if promoters will connect *their own* accounts. That is not in this version.

**Uncertain:** Meta has renamed Business Manager to "Business portfolio" in some of the UI, and has relabelled Standard / Advanced as Limited / Full. The clicks below use the names as of late 2026; if a screen has moved, the same objects still have to end up linked.

---

## What you should already have

1. A **Facebook Page** for the brand (the one the old site posted to).
2. An **Instagram professional** account (Business or Creator), **linked to that Page**. In Meta Business Suite or Instagram Settings → Linked accounts / Page, confirm the Page is connected. If they are not linked, Content Publishing will not see an Instagram business id.
3. A **Meta Business portfolio** (business.facebook.com) that **owns or administers** the Page, the Instagram account, and (in the next step) the developer app. You need admin rights on this portfolio.

**Uncertain:** whether the old site's Meta app still exists and is already in this portfolio. If it does, you can reuse it. If you are not sure, create a new Business-type app rather than mixing it with an old user-token setup.

---

## 1. Developer app

1. Open [developers.facebook.com](https://developers.facebook.com) → My Apps → Create App. Choose **Business**.
2. Add the app to the **same Business portfolio** as the Page and Instagram account (App settings → Business, or the portfolio's Apps list).
3. Add the products **Facebook Login for Business** (or Facebook Login) and, if the dashboard offers it, the Instagram product that includes Content Publishing.
4. Leave the app in **Development** mode until the connection check succeeds, then switch it to **Live** before you post to the public Page. **Uncertain:** a system user can sometimes publish while the app is still in Development if the user and assets are in the same business; treat Live as required if the status check fails with a permission or "app in development" error.
5. In App settings → Basic, copy the **App ID** and **App secret**. These become `META_APP_ID` and `META_APP_SECRET`.

You do not need to submit App Review, Business Verification, or a screencast for Standard Access on your own assets.

Privacy policy, terms, and a data-deletion callback were on the old site and are what App Review would ask for later. They are **not** required for this Standard Access setup. **Uncertain:** Meta may still show a warning in the app dashboard if those URLs are blank; a warning alone does not block your own Page.

---

## 2. Permissions (Standard Access is enough)

In the app's Permissions and features table, these should already show Standard / Limited access (that is the default for a Business app):

- `pages_show_list`
- `pages_read_engagement`
- `pages_manage_posts`
- `instagram_basic`
- `instagram_content_publish`

You do **not** need `business_management` or `pages_manage_metadata` (the old site requested both; they are not required to publish).

Do not apply for Advanced / Full access unless you later want promoters to connect their own accounts.

---

## 3. System user and token (the important change from the old site)

A system user belongs to the Business portfolio, not to one person's Facebook login.

1. In the Business portfolio go to **Users → System users** (or Settings → Business settings → System users) → Add. An **Admin** system user is the safest so it can be granted the Page. **Uncertain:** some portfolios also offer an Employee system user, which can work if it is explicitly granted the Page and Instagram.
2. Assign the system user to the **developer app**.
3. Grant the system user access to the **Facebook Page** (task: create and manage content, or the equivalent "manage posts" permission). Linked Instagram should come with the Page. If a separate Instagram assignment exists, grant that too.
4. Generate a token for that system user, for this app, with the five permissions listed above. Prefer a token that **does not expire** (system-user tokens can be created that way). If the UI only offers a 60-day token, you will need to refresh it before it lapses — that is how the old site went quiet in August.
5. Copy the token once. This is `META_SYSTEM_USER_TOKEN`. Treat it like a password. It is never stored in the database and never sent to the browser.

Then look up the two ids (Graph Explorer or a one-line curl, using the token):

- `META_PAGE_ID` — the numeric Page id (`GET /me/accounts` or the Page's About / Professional dashboard).
- `META_IG_BUSINESS_ID` — `GET /{PAGE_ID}?fields=instagram_business_account` and use `instagram_business_account.id`. This is not the @username and not the id you see in a profile URL.

Optional: `META_GRAPH_VERSION` — leave unset to use `v24.0` (same as the old site). You can raise it later without a code change.

---

## 4. Put the values in Vercel

In the Vercel project for `highenergygrok`, add these **server-only** environment variables. Start with **Production**. Add Preview too if you will test posting from a preview deploy (that will post to the real Page, so Production-only is safer until you are ready).

| Name | Value |
|---|---|
| `META_APP_ID` | the App ID |
| `META_APP_SECRET` | the App secret |
| `META_PAGE_ID` | the numeric Page id |
| `META_IG_BUSINESS_ID` | the Instagram business account id |
| `META_SYSTEM_USER_TOKEN` | the system-user token |
| `META_GRAPH_VERSION` | optional, default `v24.0` |

Redeploy after saving. Never put these in `VITE_*` variables, in the client, or in a SQL paste.

Once the admin social screen is built, **Meta connection** (`GET /api/social/meta-status`) should show the Page name, the Instagram username, and `token.valid: true`. If `configured` is false, a name is missing. If `token.valid` is false, the token was rejected (wrong permissions, app not in the portfolio, or Page not granted to the system user).

---

## 5. What you do not need to do (for this version)

- App Review, Business Verification, or a screencast
- A Facebook Login button in the new app
- Giving any promoter access to the token or the admin post screen
- Reconnecting every 60 days, if the system-user token was issued as non-expiring

---

## If something does not line up

**Uncertain, check these first:**

- Instagram is a professional account and is actually linked to *this* Page (a personal IG account will not return `instagram_business_account`).
- The app, Page, Instagram account, and system user are in the **same** portfolio. A token from another business will fail with a permission error.
- The Page is published (not unpublished or restricted).
- Rate limits: Instagram allows a limited number of API publishes per 24 hours per account (Meta's docs currently say 100 in one place and 50 in another). The app will read `content_publishing_limit` and refuse rather than error mid-carousel.
