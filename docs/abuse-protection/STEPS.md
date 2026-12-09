# Abuse protection, phase 1: what to click

Three things, in this order. Do not skip ahead: **turning on captcha in Supabase before the site has the Turnstile key deployed locks everyone out of sign-in.**

| # | Where | What | Safe to do early? |
|---|---|---|---|
| 1 | Supabase SQL editor | Paste `abuse_protection.sql`, then the check | Yes. The site works before and after. |
| 2 | Cloudflare | Create the Turnstile widget, copy the site key and secret | Yes |
| 3 | Vercel | Add `VITE_TURNSTILE_SITE_KEY`, redeploy | Yes. The widget appears; Supabase ignores the token for now. |
| 4 | Supabase dashboard | Turn captcha on (Turnstile + secret) | **Only after step 3 is live and you can see the widget on the sign-in page** |
| 5 | Browser | Try sign in, sign up, forgot password | |

The branch is `feat/abuse-protection`. Nothing is live until you merge it and do the steps above. The app is written to keep working at every step (no site key = no widget; SQL not pasted yet = feed and sign-in behave as before).

## 1. SQL (Supabase → SQL Editor)

1. Open `supabase/deploy/abuse-protection/abuse_protection.sql`, copy all of it, paste it into a new query, Run.
   Expected: **Success. No rows returned.** It is safe to run twice.
   (If it stops with "run 2026… first", an earlier migration has not been applied; apply that one first.)
2. Paste `supabase/deploy/abuse-protection/check_abuse_protection.sql`, Run. Expected one row with `status = ok`.
   Right after the first run the counts are `pending_events 0, rejected_events 0, restricted_users 0, banned_users 0, pending_limit 3, daily_cap 10`.
   - `MISSING …`: step 1 didn't finish, run it again.
   - `RE-RUN …`: someone re-ran `auth_ownership`, `event_edit`, `admin_social_posting`, `role_gated_create` or `content_flags` after it, which put the old rules back. Paste `abuse_protection.sql` again.
   - `TOO OPEN` / `BROKEN GRANTS`: paste `abuse_protection.sql` again; if it persists, send me the row.

What this does to existing data: nothing. Every existing event stays live, every existing user with an event is trusted, and nobody is restricted.

## 2. Cloudflare Turnstile (free)

1. Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name: `High Energy Events`. Hostnames: `highenergy.app`, `www.highenergy.app`, `highenergygrok.vercel.app`.
   - Turnstile has no wildcard hostnames. Vercel preview URLs (`…-git-…vercel.app`) will therefore show the widget as an error unless you add that specific hostname. Simplest: leave previews without a key (leave `VITE_TURNSTILE_SITE_KEY` set for Production only, step 3), and previews sign in without captcha **only while Supabase captcha is off**. Once Supabase captcha is on, sign-in on a preview needs a key whose widget lists that preview hostname, so test sign-in on production.
3. Widget mode: **Managed**. Create.
4. Copy the **Site key** (public, goes in Vercel) and the **Secret key** (private, goes only in Supabase in step 4). Never put the secret in the repo, in Vercel, or in a `VITE_` variable.

## 3. Vercel (site key)

1. Vercel → the project → Settings → Environment Variables → add `VITE_TURNSTILE_SITE_KEY` = the site key. Environments: **Production** (add Preview only if you listed the preview hostnames in step 2).
2. Redeploy production (Deployments → … → Redeploy), because `VITE_` values are baked in at build time.
3. Open https://highenergy.app/signin. You should see a small Cloudflare check (it is invisible for most people: `interaction-only` shows a box only if Cloudflare is unsure). Sign in still works because Supabase is not asking for it yet.
   The widget only shows when the site key exists. No key = no widget = sign-in exactly as before.

## 4. Supabase captcha (only after step 3 works)

Supabase dashboard → **Authentication** → **Attack Protection** (labelled "Bot and Abuse Protection" in some versions) → **Enable CAPTCHA protection** → provider **Cloudflare Turnstile** → paste the **Secret key** → Save.

From then on Supabase refuses sign up, sign in, password reset and magic-link requests without a valid Turnstile token. The site sends one on all of them. A token works once, so after any failed attempt the widget resets itself.

## 5. Check it

- Sign in with a normal account: works; no extra clicks for most people.
- Sign up with a new email, and "Forgot password?": both work.
- Ad blocker or Cloudflare blocked: the form says "We couldn't load the human check…" instead of hanging.
- Signing out and back in, Google sign-in and the reset-password page need no captcha (Supabase does not ask).

### Roll back captcha

Supabase dashboard → Authentication → Attack Protection → turn CAPTCHA **off**. Do this first if sign-in ever breaks. You can then remove the Vercel variable at leisure; the site goes back to no widget.

## What people will see

- **A new account's first events** (the first 3): after "Post", the event is saved but shows "Waiting for approval" to the poster in My events and on the event, with the line "Only you and the admins can see this event". It is not in the public feed, on event pages, in share previews, and RSVP is closed to others. Admins get a notification.
- **Once an admin approves one event**, that account is trusted and everything it posts afterwards goes live immediately.
- **Admins and existing users** who already have events are trusted from day one.
- **Promoters and venue accounts** are trusted too, even before their first event (they were vetted when an admin gave them the role). Since only admins and promoter / venue role holders can post at all, the approval queue will normally stay empty. It would only fill if posting were ever opened to users without a role. To make new posters wait for approval again, set `he_trust_role_holders()` to false and paste the file again.
- **Cap**: more than 10 new events in 24 hours is refused with "You've reached the limit of 10 new events in 24 hours…". Admins are exempt.
- **Restricted** (soft): can browse, save, follow and RSVP, cannot post, edit, upload or use the flyer reader. They see "Your account is restricted" with what they can still do.
- **Banned**: no posting and no RSVP. They see "This account has been banned…".

## Admin screen

Profile → **Moderation** (shows a count of events waiting). https://highenergy.app/admin/moderation

- **Approvals**: each waiting event with flyer, who posted it and their history. **Approve** (they become trusted, and are notified) or **Reject** (optional note, which the poster sees). The **Rejected** tab lets you approve one later.
- **Users**: type an email or name, or use Newest / Restricted / Banned. **Restrict**, **Ban** or **Unban** with an optional private reason, after a confirm. Admins can't be restricted and you can't restrict yourself. Every change is written to the admin audit log.

## Changing the numbers

The limits are three one-line functions near the top of `abuse_protection.sql`: `he_new_account_pending_limit()` (3), `he_daily_event_cap()` (10) and `he_trust_role_holders()` (**true**: promoter / venue role holders skip approval, as you decided). Edit the number, paste the file again. The wording in the app says 3 and 10, so if you change them also change `NEW_ACCOUNT_PENDING_LIMIT` / `DAILY_EVENT_CAP` in `src/lib/moderation.js` and the two messages in `src/lib/errorCodes.js`.

## What is protected (enforced in the database)

- `events` (insert and update), `event_media`, `event_people`, `people`, `venues`, `flyer_corrections`, `user_badges`, `role_requests`: restricted and banned users are refused whatever route they take (every RPC or the REST API).
- `reservations`: banned users are refused; nobody can RSVP to an event that is not approved.
- `he_can_create()` and `he_may_analyse()` are false for restricted / banned users, which also closes the flyer upload (storage policy), `/api/media-upload` and the flyer reader.
- `events` read policy: anonymous sees approved only; signed-in sees approved + their own; admins see all. `list_event_media`, `event_primary_media`, `event_series_occurrences`, `he_social_match` follow the same rule.
- `user_restrictions` is admin-only: no client grants, no policies. Reasons are never sent to the user.
- The SQL editor and service-role scripts (importers) are never blocked.

## Hard lockout (optional)

Restricting or banning here only blocks the app's own actions. To stop someone signing in at all, also use Supabase → Authentication → Users → ⋯ → **Ban user**.

## Undo

Paste `supabase/deploy/abuse-protection/abuse_protection_undo.sql`. It restores the previous rules and functions and drops the new objects. Events still waiting or rejected are hidden (not deleted), under the batch name `abuse-protection-undo`, so nothing silently goes public; unhide the ones you want from the admin tools. Safe to run twice. It puts back content flags' `he_can_create` (posting paused still applies).

To undo content flags (`content_flags_undo.sql`), undo abuse protection first. Content flags' undo puts back an older `he_can_create` without the account-status rule, and `abuse_protection.sql` needs content flags in place.

## Known limits (phase 1)

- Turnstile and the approval queue stop casual spam, not a determined person with many real email addresses. Next step if needed: rate limits per IP at the edge, email-domain checks, and a report button.
- The Supabase free tier's built-in SMTP is rate limited; captcha reduces the abuse of sign-up emails but does not change that limit.
- Banning in the app does not sign the person out; their session simply can't do anything that writes.

## What must be in the database before this SQL

`abuse_protection.sql` checks its needs first and stops with a clear message ("run … first") if something is missing, so it can't half-apply. It needs these earlier migrations, in this order (all are in `main`):

1. `release-2026-12-05` (`supabase/deploy/release-2026-12-05/paste1_database_update.sql` …): `list_event_media`, `event_series_occurrences`
2. `20261209000000_auth_ownership.sql`: `app_admins`, `he_session_is_admin`
3. `supabase/deploy/event-edit/event_edit.sql` (= `20261212000000_event_edit.sql`): `event_primary_media` and the `events.primary_media_id` column
4. `20261213000000_admin_event_tools.sql`: `he_require_admin`, `he_audit`, `admin_find_users`
5. `20261215000000_admin_social_posting.sql`: `he_social_match`
6. `20261217000000_role_gated_create.sql` (roles-badges): `he_can_create`, `he_may_analyse`, `user_roles`
7. `supabase/deploy/content-flags/content_flags.sql` (= `20261222000000_content_flags.sql`): `user_content_standing`. Abuse protection's `he_can_create` keeps content flags' "posting paused" rule and adds the account status on top.

The RSVP SQL (`rsvp.sql`, then `rsvp_login.sql`) is not required: if there is no `reservations` table the RSVP guard is skipped. But if `rsvp.sql` is applied and `rsvp_login.sql` is not, `reservations.user_id` is missing and reservations would fail, so apply `rsvp_login.sql` first in that case.

To see what is already there, run this read-only query in the SQL editor. Every column should be `t`:

```sql
select to_regprocedure('public.list_event_media(uuid)') is not null            as release_1205,
       to_regprocedure('public.he_session_is_admin()') is not null             as auth_ownership,
       to_regprocedure('public.event_primary_media(uuid[])') is not null       as event_edit,
       to_regprocedure('public.he_audit(text,uuid,jsonb,jsonb,text,text)') is not null as admin_event_tools,
       to_regprocedure('public.he_social_match(jsonb,text)') is not null       as admin_social_posting,
       to_regclass('public.user_roles') is not null                            as role_gated_create,
       to_regclass('public.user_content_standing') is not null                 as content_flags,
       (to_regclass('public.reservations') is null
        or exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'reservations' and column_name = 'user_id')) as rsvp_login_ok;
```
