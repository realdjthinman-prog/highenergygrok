# Social sign-in setup (Google, Facebook, Apple, X)

For: the owner of highenergy.app. Written Dec 15, 2026 (America/Detroit).
Code: the "Continue with Google / Facebook / Apple / X" buttons ship with this PR. **Each button appears on its own once you switch that provider on in Supabase. No redeploy.** Until then, nothing changes on the site.

**Secrets:** paste every Client ID / Secret / key **yourself into the Supabase dashboard** (Authentication > Sign In / Providers). Never paste them into chat, email, a ticket or a file in the repo.

Where a step comes from: **[Supabase docs]**, **[Google docs]**, **[Meta docs]**, **[Apple docs]** or **[X docs]** means I read it on the provider's official documentation on Dec 15, 2026. **(check on screen)** means the provider's docs don't spell out that exact menu text, or I couldn't open the console, so confirm it as you click. Consoles rename things often.

## 0. The short version

| Provider | Cost | Your time | Gate you can't skip |
|---|---|---|---|
| Google | Free | ~20 min | None for sign-in with just name + email (see 2) |
| Facebook | Free | ~30 min | Switch the Meta app to **Live** mode (see 3) |
| Apple | **Skipped for now; set up when the official Apple app is created.** (US$99 per year, Apple Developer Program) | ~45 min + enrolment wait | Paid membership; the Apple secret must be regenerated **every 6 months** |
| X | **Skipped for now (user's decision, Dec 15, 2026).** Pay-per-use API; see the pricing note in 5 | ~30 min | New X apps must use OAuth 2.0 |

**Status (Dec 15, 2026):** **Google and Facebook are enabled in Supabase** (verified on the public auth settings: google true, facebook true, email true). **Apple and X are skipped for now.** The X and Apple buttons stay hidden because those providers are off in Supabase.

Suggested order: **1 (Supabase URLs) -> Google -> Facebook** (the two that matter most for people arriving from Meta ads) -> then decide on Apple and X.

Callback URL for **all four** providers (paste it into each provider's console where it asks for a redirect / callback URI):

```
https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback
```

What people see on each consent screen: the provider shows **amcigukirevotwxzjlxq.supabase.co** as the site name unless you add Supabase's paid custom domain. That is cosmetic. Google says so itself: without a custom domain "users will see `<project>.supabase.co`" [Supabase docs, Google page]. Brand verification in Google's console (below) puts your app name and logo on the screen.

## 1. Supabase: URL Configuration (do this first, one time)

Supabase > your project **High Energy Sound (grok)** > **Authentication** > **URL Configuration** [Supabase docs: Redirect URLs].

1. **Site URL:** `https://highenergy.app`
2. **Redirect URLs**, add each:
   - `https://highenergy.app/**`
   - `https://*-energy-b257.vercel.app/**` (Vercel preview deployments; team slug `energy-b257` is from the project brief. Supabase's own Vercel example is `https://*-<team>.vercel.app/**` [Supabase docs: Redirect URLs])
   - Optional, for testing on your laptop: `http://localhost:5173/**`
3. Save.

Why it matters: after Google / Facebook / Apple / X, Supabase sends the person back to `https://highenergy.app/signin?next=...` (that is how they land back on a claim link, a `/p/<name>` pass link or the birthday page). **If that address is not on the allow-list, Supabase falls back to the Site URL** [Supabase docs: Redirect URLs]. The site has a safety net for that case (it still sends them on to the page they started from), but set the list properly.

Wildcards: `**` matches any characters, `*` matches any run of characters that is not a `.` or `/` [Supabase docs]. Supabase recommends exact paths in production over `**`; `https://highenergy.app/**` is the simplest and matches `/signin?next=...`.

**What I could and couldn't check (read-only):** the Supabase connector I have can't read the Auth config (URL Configuration, provider settings), so I couldn't see what is set today. What I could read is the project's public auth-settings endpoint: on Dec 15, 2026 it reported Google, Facebook, Apple and Twitter all **off**, email **on**, sign-ups **allowed**, and it listed no `x` entry at all (only the older `twitter`). See the X note in 5.

## 2. Google

Provider docs: Google Auth platform in the Google Cloud Console [Google docs: Configure OAuth consent; Create credentials].

1. Go to the Google Cloud Console (console.cloud.google.com), pick or create a project (e.g. "High Energy Events").
2. **Google Auth platform > Branding** (menu > Google Auth platform > Branding). If it says "Google Auth platform not configured yet", click **Get Started**. Then:
   - App information: **App name** (e.g. "High Energy Events"), **User support email** -> Next.
   - **Audience:** **External** -> Next.
   - **Contact information:** your email -> Next.
   - **Finish:** tick the Google API Services User Data Policy box -> Continue -> **Create**.
   - On **Branding**, add the app logo, home page `https://highenergy.app`, privacy policy `https://highenergy.app/privacy`, terms `https://highenergy.app/terms`, and under Authorized domains `highenergy.app`. Brand verification (logo and name on the consent screen) is not automatic and "may take a few business days" [Supabase docs, Google page].
3. **Google Auth platform > Data Access > Add or Remove Scopes.** Keep exactly: `openid`, `.../auth/userinfo.email`, `.../auth/userinfo.profile`. `userinfo.email` and `userinfo.profile` are added by default; **add `openid` by hand** [Supabase docs, Google page]. Add nothing else: sensitive scopes trigger Google review.
4. **Google Auth platform > Audience:** under Publishing status click **Publish app** so it is "In production". For apps that only ask for `email`, `profile` and `openid`, Google exempts them from the test-user list and the 7-day expiry even while in Testing [Google docs: Manage App Audience], but publish anyway so nothing surprises you later.
5. **Google Auth platform > Clients > Create Client** [Google docs: Create credentials]:
   - **Application type:** Web application. **Name:** e.g. "High Energy web".
   - **Authorized JavaScript origins:** `https://highenergy.app` (and `http://localhost:5173` only while testing; remove it later) [Supabase docs, Google page].
   - **Authorized redirect URIs:** `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback`
   - **Create.** Copy the **Client ID** and **Client secret**.
6. **Paste into Supabase yourself:** Authentication > **Sign In / Providers** > **Google** > turn **Enable Sign in with Google** on (toggle label (check on screen)), paste **Client ID** and **Client Secret**, **Save** [Supabase docs, Google page].

Google blocks its sign-in inside embedded webviews [Google Developers Blog, "Upcoming security changes to Google's OAuth 2.0 authorization endpoint in embedded webviews", 2021], and the Facebook / Instagram in-app browser is one. The site therefore hides the Google button inside that browser, so people tapping a Meta ad see Facebook, Apple and X instead.

## 3. Facebook

### Which Meta app: use a NEW one (recommendation)

Create a **new, separate Meta app just for sign-in**, e.g. "High Energy Events". Reasons:

- **Live mode.** Facebook Login only works for people with a role on the app (admins, developers, testers) until the app is in **Live** mode [Meta docs: Live mode]. Your existing posting / import app is the one you are keeping in Development until Meta App Review for share-out. A new sign-in app can go Live today, because it asks only for `public_profile` and `email`.
- **Its own secret.** The existing app's secret lives in Vercel (`META_APP_SECRET`). A sign-in app puts its secret in Supabase. Sharing one app means resetting one secret breaks both. Meta: an app secret can't be rotated programmatically, only reset in Basic Settings [Meta docs: Basic Settings].
- **Product type.** The existing app uses Facebook Login for Business. I couldn't open the app to check whether it also allows the plain Facebook Login use case, so I'm not recommending the risk.
- **Ads use yet another app** (as you noted), so there are now three Meta apps with three jobs: ads, posting/import, sign-in. That is normal. Keep the names clear.
- The dashboard-wide rule: a Meta app display name must not contain "Facebook", "FB", "Instagram" or "WhatsApp" [Meta docs: Basic Settings].

### Steps

1. Meta for Developers (developers.facebook.com) > **My Apps** > **Create App**.
2. App name + contact email -> Next. On **Add use cases**, choose **Authenticate and request data from users with Facebook Login** -> Next. Business portfolio: pick yours or "I don't want to connect a business portfolio yet" -> Next -> Next -> **Go to dashboard** [Shopify's Facebook sign-in guide uses these exact labels; Meta's own docs name the use case the same way].
3. **Use cases > (that use case) > Customize.** Under Permissions and features, make sure **public_profile** and **email** are both there; if `email` isn't, click **Add** next to it. Both should say **Ready for testing** [Supabase docs, Facebook page; Meta docs: Facebook Login use case]. Ask for nothing else. Meta's page notes an **Increase access** button for `public_profile`, which is what lets people who aren't app admins use it: if you see it, click it and follow the prompts (check on screen: I couldn't confirm whether Meta wants a review for this). Test with a normal Facebook account that isn't yours.
4. **Use cases > (use case) > Settings**, under Client OAuth settings: **Valid OAuth Redirect URIs** = `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback` > **Save changes** [Supabase docs; Shopify guide].
5. **App settings > Basic** (menu text: Settings > Basic) [Supabase docs, Facebook page]:
   - copy the **App ID**; next to **App Secret** click **Show** and copy it;
   - **Privacy Policy URL:** `https://highenergy.app/privacy`
   - **Terms of Service URL:** `https://highenergy.app/terms`
   - **User data deletion:** the "instructions URL" kind, not the callback. Use `https://highenergy.app/privacy` (Meta: the URL "may be the relevant section in the application's Privacy Policy" [Meta docs: Basic Settings]). The existing endpoint `/api/social-import/data-deletion` only deletes flyer-import connections, not site accounts, so don't use it here. **The privacy page needs a short paragraph about sign-in and account deletion first: see section 7.**
   - **App icon** 1024 x 1024, **Contact email**, **App category** [Meta docs: Basic Settings; Live mode].
6. **Switch the app to Live:** the toggle at the top of the App Dashboard [Meta docs: Live mode]. Meta requires Display Name, Contact Email, Terms of Service URL and App Icon for Live (and the Privacy Policy URL).
7. **Paste into Supabase yourself:** Authentication > **Sign In / Providers** > **Facebook** > turn **Facebook enabled** on; paste the **App ID** into **Client ID** and the **App Secret** into **Client Secret**; **Save** [Supabase docs, Facebook page].

The site asks Facebook for only `email public_profile`. A Facebook account that has no email on file (or a phone-number-only account) can still return no email: see section 6.

## 4. Apple: SKIPPED FOR NOW. Set up when the official Apple app is created.

> **Status (Dec 15, 2026, per the user):** skip Apple until the official Apple app exists. Nothing to do on the site: the Apple button only shows when Apple is switched on in Supabase, and it is off. Leave the Apple provider **off**. The steps below are kept for later.

**This is a spend. Do not start until the official Apple app is created.** The Apple Developer Program is **99 USD per membership year**; individual enrolment needs an Apple Account with two-factor on, your legal name and a legal-age user; an organisation also needs a D-U-N-S number and a public website [Apple docs: Become a member]. Sign in with Apple also forces a rule on you: the **client secret expires every 6 months** and must be regenerated and re-pasted, or Apple sign-in stops working [Supabase docs, Apple page]. Put a recurring reminder in your calendar (5 months is safer).

Skipped for now (see the status note above); email/password plus Google and Facebook cover people meanwhile.

If you go ahead [Supabase docs, Apple page: "Configuration"]. In the Apple Developer account, **Certificates, Identifiers & Profiles**:

1. Note your **Team ID** (10 characters, upper-right menu of the console).
2. **Identifiers > App IDs:** create an **App ID** (reverse-domain name, e.g. `app.highenergy.web`). In Capabilities tick **Sign in with Apple**. Leave the Server-to-Server notification endpoint **blank**.
3. **Identifiers > Services IDs:** create a **Services ID** (e.g. `app.highenergy.signin`). This is the **Client ID** you give Supabase. Enable **Sign in with Apple** on it and **Configure** it:
   - **Domain** (Apple's field is "Domains and Subdomains"; check on screen): `amcigukirevotwxzjlxq.supabase.co`
   - **Return URL** (check on screen): `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback`
   - Supabase's wording: the web domain is the one Supabase is hosted on, and the redirect URL is the callback URL.
4. **Keys:** create a key with **Sign in with Apple** enabled for that App ID. Download the `AuthKey_XXXXXXXXXX.p8` file **once** and keep it safe (a password manager or an encrypted drive). Note the **Key ID**. If it leaks or is lost, revoke it and make a new one.
5. **Services > Sign in with Apple for Email Communication:** register the address or domain our emails are sent from (the From address in Resend). Without this, emails to people who choose "Hide my email" (an `@privaterelay.appleid.com` address) can bounce.
6. **Generate the client secret:** Supabase's Apple docs page has a **client secret generator** that runs entirely in your browser ("no keys leave your browser"). Use Chrome or Firefox, **not Safari**. You give it the Team ID, Services ID, Key ID and the .p8 file. Do this on your own computer. It produces a long text secret that is valid for 6 months.
7. **Paste into Supabase yourself:** Authentication > **Sign In / Providers** > **Apple** > enable; **Client IDs** = your **Services ID**; **Secret Key** = the generated secret; **Save**.
8. Every 6 months: repeat step 6 and paste the new secret. The .p8 key itself doesn't expire.

Apple limits to know: with the web flow Apple does **not** give us the person's name (so the name on a pass or ticket is asked once on the claim page), and may give a private-relay email [Supabase docs, Apple page].

## 5. X (Twitter): SKIPPED FOR NOW

> **Status (Dec 15, 2026, per the user):** skip X sign-in for now. Leave the X provider **off** in Supabase; the X button stays hidden. **If X is added later, add X back to the /privacy section** "Signing in with Google or Facebook" (rename it to include X and mention that we also receive the X username). The steps below are kept for later.

**Use the OAuth 2.0 provider, not the legacy "Twitter" one.** Supabase now recommends "X / Twitter (OAuth 2.0)" and says the legacy OAuth 1.0a provider "will be deprecated" [Supabase docs, X page]. X itself says OAuth 1.0a is **disabled for newly created apps** and retires on **March 31, 2027**, so a new app can only use OAuth 2.0 [X docs: Apps].

1. Open the X **Developer Console**: **console.x.com**, sign in [X docs: Apps; the Supabase page still says developer.x.com]. **Create App**: name, description, use case. Save the credentials when shown ("only shown once").
2. Set up **OAuth 2.0 / user authentication** for the app (check on screen: X's docs describe the settings but not the exact button names, and Supabase's page uses the older "User authentication settings > Set up" wording):
   - **App type:** **Web App** (a confidential client: it gets a Client Secret) [X docs: Apps; Supabase docs].
   - **Request email from users:** turn **ON** [Supabase docs, X page]. This corresponds to the `users.email` scope ("Email from an authenticated user") [X docs: OAuth 2.0 scopes].
   - **Callback URL / redirect URI:** `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback`. X requires the URL to match exactly, including trailing slashes [X docs: Apps].
   - **Website URL:** `https://highenergy.app`; **Terms of service URL:** `https://highenergy.app/terms`; **Privacy policy URL:** `https://highenergy.app/privacy` [Supabase docs: these fields are required for the email option].
   - Save.
3. Open **Keys and tokens** for the app. Copy the **OAuth 2.0 Client ID**; regenerate the **Client Secret** and copy it [Supabase docs, X page].
4. **Paste into Supabase yourself:** Authentication > **Sign In / Providers** > **X / Twitter (OAuth 2.0)** > enable; paste **Client ID** and **Client Secret**; **Save** [Supabase docs, X page].

**Does X give an email?** Only if you request it (step 2) **and** the person has a confirmed email on their X account. Some accounts have none; those people will get our friendly "that account didn't share an email" message and can use another option.

**Two things to check:**
- **Cost.** X's API products list shows a **Pay-per-use** plan [X docs: navigation]. I couldn't confirm whether sign-in calls are billed. Look at **Billing** in the Developer Console before you switch this on.
- **Does the X button appear?** The site shows the X button only when Supabase's public settings list the provider as enabled. On Dec 15 that list only had the legacy `twitter` key and no `x` key. After you enable the OAuth 2.0 provider, check section 6. If no button appears and settings list neither, tell Connector: it's a one-line change.

## 6. Check that it worked

1. Reload `https://highenergy.app/signin` in a private window. The button for each provider you enabled appears within about 5 minutes (the list is cached briefly in each browser; a fresh private window shows it right away). If a provider is on in Supabase but its button is missing, Connector can read the project's public settings and tell you what it lists.
2. Test each provider with a **second account that is not an admin of the Google/Meta/X app**.
3. Test the round trip: open a real claim link (`/claim/<token>`) or pass link (`/p/<name>`) signed out, tap a provider, finish, and confirm you land on the same link, signed in.
4. Test **cancel**: tap a provider, then Cancel / Deny. You should land on /signin with "You cancelled the sign-in".
5. Existing accounts: someone who already has an email + password account and signs in with Google (or any provider) using the **same verified email** is linked to that account automatically by Supabase. There's no manual linking. If the provider doesn't verify the email, Supabase refuses to merge and the person sees an "already exists" message and should sign in with their password.

## 7. Privacy policy: done

/privacy has a "Signing in with Google or Facebook" section (effective date December 15, 2026). It covers only the providers that are on. **When Apple or X is added later, add it back to that section** (for Apple, mention the private relay email address; for X, mention that we also receive the X username).

## 8. Troubleshooting

| What the person sees | Cause | Fix |
|---|---|---|
| "That sign-in option isn't switched on yet" | Provider toggled off, or secret missing | Supabase > Sign In / Providers |
| Google: `redirect_uri_mismatch` | Redirect URI in the Google client isn't exactly the callback URL in section 0 | Fix it in Google Auth platform > Clients |
| Facebook: "App not active" / only you can log in | Meta app still in Development mode | Switch to Live (section 3, step 6) |
| Facebook: "URL blocked" / invalid redirect | Missing Valid OAuth Redirect URI | Section 3, step 4 |
| Apple works, then fails ~6 months later | Client secret expired | Regenerate (section 4, step 6) |
| X: "Callback URL not approved for this client application" | Callback URL doesn't match exactly | Section 5, step 2 |
| "That account didn't share an email address" | Provider returned no email (X, or a Facebook account with no email, or the person unticked email on Facebook) | They pick another option or use email + password |
| Back on the home page, signed in, instead of the claim link | The redirect allow-list is missing the URL | Section 1 |

## 9. What the code does (for reference)

- Buttons are driven by Supabase's public `/auth/v1/settings` (cached 5 min; a failed read caches for 1 min and shows **no** social buttons; email + password always works).
- **Meta-first:** if the visitor came from Facebook / Instagram (`fbclid`, `utm_source` = facebook / instagram / fb / ig / meta, a facebook.com or instagram.com referrer, or the Facebook / Instagram in-app browser), Continue with Facebook is shown first. That's remembered for the tab, so it survives clicking around before signing in.
- Facebook asks only for `email public_profile`.
- The page they came from (`next`) is checked to be a same-site path, carried through the round trip, and honoured on return. On the claim page and on `/p/<name>` pass links the buttons sit inside the sign-in card.
- Display names: Google, Facebook and X give a name. Apple (web) doesn't, so pass and birthday-invite pages ask for it once.
