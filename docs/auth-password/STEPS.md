# Sign in with email and password (do this before R2 step 11)

The email sign-in link isn’t needed to get into the admin account. Use email + password instead. You can do this on
the **Vercel Preview** of `feat/r2-media` before merging. Type your password only in the Supabase SQL editor or the
sign-in form — never in chat.

Links: `B = https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media`

## 1. Preview environment variables (Vercel)

Vercel → project **highenergygrok** → **Settings** → **Environment Variables**.

Add these for **Preview** as well as **Production** (tick both environments, not Production only):

| name | notes |
|---|---|
| `R2_ACCOUNT_ID` | from the Cloudflare R2 API token step |
| `R2_ACCESS_KEY_ID` | from that token |
| `R2_SECRET_ACCESS_KEY` | mark it **Sensitive** |
| `R2_BUCKET` | `high-energy-media` |
| `R2_PUBLIC_BASE` | the r2.dev URL, no trailing slash |
| `MIGRATE_SECRET` | only if you run the copy from a terminal (optional) |

Then check the **existing** variables. If any of these are Production-only, enable **Preview** on them too:

- `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (these are the names `middleware.js` reads; the browser client also
  has the same public values as a fallback)
- `FINGERPRINT_HMAC_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CRON_SECRET`

Don’t add `MEDIA_STORAGE` yet (that’s R2 step 16, after the copy).

Redeploy the preview: **Deployments** → the latest `feat/r2-media` row → **⋯** → **Redeploy**.

*Expected:* the R2 variables listed for Preview and Production. The existing ones also show Preview enabled. A new
preview deploy starts.

## 2. Find the preview URL

Vercel → project **highenergygrok** → **Deployments**. Filter by branch `feat/r2-media`. Open the latest **Ready**
deployment. Its URL is on that page.

There is also a stable branch alias:

```
https://highenergygrok-git-feat-r2-media-<team>.vercel.app
```

`<team>` is your Vercel team (or personal account) slug. It isn’t stored in this repo. Read it from:

- the dashboard URL: `https://vercel.com/<team>/highenergygrok`, or
- any existing preview URL: `https://highenergygrok-git-<branch>-<team>.vercel.app` — the last segment before
  `.vercel.app` is the team slug.

If **Deployment Protection** is on for previews, you’ll see a Vercel login (or a password prompt) before the site.
That’s normal. Sign in with the Vercel account that owns the project, then the High Energy site loads.

*Expected:* a Ready preview that loads the High Energy site.

## 3. Redirect URLs (only for email links — not for password sign-in)

**Password sign-in needs no redirect-URL change.** `signInWithPassword` does not send you through a redirect.

These **do** need the preview URL allowed, or their emails will fall back to the production Site URL:

- the **reset-password** link from “Forgot password?” (`…/reset-password`)
- the **sign-up confirmation** email (`…/signin`)
- an **email sign-in link** opened from a preview (if you still use one)

Supabase → **Authentication** → **URL Configuration**:

- Leave **Site URL** as production: `https://highenergygrok.vercel.app`
- In **Redirect URLs**, keep:
  - `https://highenergygrok.vercel.app/**`
  - `http://localhost:5173/**`
- Add a preview wildcard (one is enough):

```
https://highenergygrok-*.vercel.app/**
```

In Supabase, `*` matches a run of characters that are not separators. `.` and `/` are separators; `-` is not. `**`
matches the rest of the path. So that pattern covers this project’s previews, including
`https://highenergygrok-git-feat-r2-media-<team>.vercel.app/reset-password`.

The official Vercel pattern also works, if you prefer it (replace `<team>` with the slug from step 2):

```
https://*-<team>.vercel.app/**
```

*Expected:* the list includes the production, localhost, and preview patterns. Saving succeeds.

## 4. Email provider (Supabase → Authentication → Providers → Email)

Enable **Email**. Leave **Confirm email** on (recommended). Password sign-in is part of the Email provider.

**Rate limits:** Supabase’s built-in mailer only sends a few emails per hour (confirmation, reset, and any leftover
sign-in links). Password sign-in itself does **not** send email, so it is not affected. Before a public launch, custom
SMTP (for example Resend — the domain is already verified in the R2 steps) avoids hitting that limit.

*Expected:* Email is enabled, Confirm email is on.

## 5. Give the existing admin account a password (no email)

This does not use the mailer or the “forgot password” email, so it works even when the email link is failing.

1. Open [supabase/deploy/set_user_password.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/deploy/set_user_password.sql).
2. Supabase → **SQL Editor** → **New query**. Paste the file.
3. Replace `<their email>` with the admin account’s email and `<their password>` with the password you want. Type the
   password only in that editor, then Run.

The statement writes a bcrypt hash (`$2a$` / `$2b$`) that Auth accepts, and confirms the email if it wasn’t already, so
you can sign in immediately.

*Expected:* `UPDATE 1`

If you get `UPDATE 0`, the email doesn’t match a row in `auth.users` — check the spelling and run the check in step 6.

**Alternative, only if email is working:** Authentication → Users → that user → **Send password recovery**. That still
needs the preview (or production) URL in Redirect URLs (step 3), and you’ll set the password on `/reset-password`.

## 6. Check that this account is an admin (read-only)

Paste this in the SQL editor, with the same email. It does not change anything.

```sql
select u.email, u.email_confirmed_at, a.user_id, a.added_at, a.note
from auth.users u
left join public.app_admins a on a.user_id = u.id
where lower(u.email) = lower('<their email>');
```

*Expected:* one row, `email_confirmed_at` filled in, and `user_id` / `added_at` filled in (`app_admins` is not empty).

If `user_id` is null (the account exists but is not an admin), paste this one-liner from
[docs/auth-flyer-dedup/DEPLOY.md](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/docs/auth-flyer-dedup/DEPLOY.md),
with your email, then Run, and repeat the check:

```sql
insert into public.app_admins(user_id) select id from auth.users where email = '<your email>' on conflict do nothing;
```

*Expected after the insert:* `INSERT 0 1` (or `INSERT 0 0` if the row was already there). The check then shows `user_id`
filled in.

## 7. Sign in on the preview

Open the preview URL from step 2 → **Sign in** (or `/signin`, or **Profile**). Enter the admin email and the password
from step 5. The browser should offer to save the password. Then go to **/profile**.

*Expected:* you are signed in. On **Profile**, the **“Copy media to R2”** button (in the “Move media to Cloudflare R2”
card) is visible. The browser offered to save the password.

You can now go back to [R2 deploy step 11](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/docs/r2-media/DEPLOY.md) and run the copy on this preview (the page can stay open the same way). Production still waits
for your OK to merge.
