# Sign-in, ownership and flyer dedup: deploy steps

Branch `feat/auth-flyer-dedup` (based on `feat/video-flyers`). Everything here is pasted by hand in the Supabase and
Vercel dashboards. Nothing in this branch writes to the live database by itself.

**Order matters.** Deploy the app (step 5) only after the SQL (step 2). The new app calls `submit_flyer`, and the old app
calls `publish_event` as anon, which step 2 switches off. So between step 2 and step 5, posting is down for a few
minutes. Reading the feed keeps working the whole time.

Before you start, these must already be live: `20261206000000_restrict_anon_publish.sql` and
`20261208000000_flyer_media.sql` (the video-flyers deploy). Series auto-detect (`20261207100000`) is optional: these
migrations work with or without it.

---

## 1. Auth dashboard setup (Supabase → Authentication)

Project ref `amcigukirevotwxzjlxq`. The callback URL every provider needs is:

```
https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback
```

### 1a. URL configuration (Authentication → URL Configuration)
- **Site URL:** `https://highenergygrok.vercel.app`
- **Redirect URLs** (add all three):
  - `https://highenergygrok.vercel.app/**`
  - `http://localhost:5173/**`
  - optional, for Vercel previews: your preview domain with a wildcard, e.g. `https://highenergygrok-*.vercel.app/**`

The app sends people back to `/signin?next=<page>`, which then returns them to the page they were on.

### 1b. Email magic link (Authentication → Providers → Email)
- Enable **Email**. Leave **Confirm email** on. Magic links work with it on.
- Optional: Authentication → Email Templates → Magic Link. Change the subject to "Your High Energy sign-in link".
- **Rate limit:** Supabase's built-in mailer sends only a few emails per hour, which is fine for testing. Before a public
  launch, set up custom SMTP (Authentication → SMTP Settings, e.g. Resend or Postmark) or sign-ins will start failing
  with "Too many tries".

### 1c. Google (Authentication → Providers → Google)
1. In Google Cloud Console → APIs & Services → **OAuth consent screen**:
   - User type **External**, app name "High Energy Events", support email.
   - Authorized domain: `supabase.co` (and `vercel.app` if it asks for the app's domain).
   - Scopes: `openid`, `email`, `profile`.
   - Publish the app (from Testing to In production). Otherwise only test users can sign in.
2. Credentials → **Create credentials → OAuth client ID** → Application type **Web application**:
   - **Authorized JavaScript origins:** `https://highenergygrok.vercel.app` and `http://localhost:5173`
   - **Authorized redirect URIs:** `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback`
3. Copy the **Client ID** and **Client secret** into Supabase → Providers → Google, then Save. Paste the secret only
   there. Never put it in the repo or in chat.

### 1d. Apple (Authentication → Providers → Apple)
**Requirements:**
- A paid **Apple Developer Program** membership ($99/year).
- Your 10-character **Team ID** (top right of developer.apple.com/account).

Steps:
1. **Identifiers → App IDs → +**:
   - Type App, bundle ID e.g. `app.highenergygrok`.
   - Tick **Sign in with Apple**.
2. **Identifiers → Services IDs → +**:
   - Identifier e.g. `app.highenergygrok.web`. This is the **Client ID** for Supabase.
   - Tick **Sign in with Apple** → Configure:
     - Primary App ID: the one from step 1
     - **Domains and Subdomains:** `amcigukirevotwxzjlxq.supabase.co`
     - **Return URLs:** `https://amcigukirevotwxzjlxq.supabase.co/auth/v1/callback`
3. **Keys → +**:
   - Tick **Sign in with Apple** and pick the App ID from step 1.
   - Download `AuthKey_XXXXXXXXXX.p8` (you can download it only once) and note the **Key ID**.
   - Keep the .p8 file somewhere safe and offline. Never commit it.
4. Optional, for people who use "Hide my email": go to **Services → Sign in with Apple for Email Communication** and
   register the sending domain/email of your SMTP provider. Without this, Apple's relay addresses won't receive your
   emails. Sign-in still works.
5. Supabase → Providers → Apple:
   - Enable it.
   - **Client IDs:** the Services ID (`app.highenergygrok.web`).
   - **Secret Key:** generate it with the tool on that settings page (or the Supabase docs page "Sign in with Apple")
     from the Team ID, Key ID, Services ID and .p8.
   - Save.
6. **Every 6 months:** Apple's secret expires. Generate a new one from the same .p8 and paste it in again. Set a
   calendar reminder, or Apple sign-in stops working.
7. Apple gives the user's name only on their first sign-in. The app shows their email when there's no name.

If Google or Apple isn't switched on yet, those buttons show "That sign-in option isn't switched on yet. Use the email
link." Email works on its own.

---

## 2. SQL (Supabase → SQL editor, paste the whole file, Run)

| # | File | What it does |
|---|------|--------------|
| 2.1 | `supabase/migrations/20261209000000_auth_ownership.sql` | events.owner_id; app_admins; anon read-only (table writes revoked, RLS on events); `submit_flyer` (signed-in); `update_event` / `remove_event` / `restore_event`; anon can no longer call publish_event, set_event_flyer_media or link/unlink_event_series; storage: uploads only into `u/<your user id>/`, no client deletes; event_media no longer readable by anon (anon reads approved media, videos included, through `list_event_media`; pending and rejected are never returned) |
| 2.2 | `supabase/deploy/check_auth_ownership.sql` | read only; expect `result = ok` |
| 2.3 | `supabase/deploy/check_anon_restricted.sql` | read only; expect `signed-in only: …` |

The SQL editor prints a NOTICE listing any older storage write policies it dropped (e.g. "Anyone can upload flyers…").
That's expected.

**Re-run rule:** if you ever re-run `20261206000000_restrict_anon_publish.sql` or the series migration
`20261207100000_series_auto_detect.sql`, re-run `20261209000000_auth_ownership.sql` (and the later 20261209 files)
afterwards. Those older files put the anonymous grants back. Both check files will say NOT OK until you do.

**Importers** (legacy loaders, matcher backfills) keep working from the SQL editor or with the service role. They no
longer work with the anon key.

### Phase B: fingerprints (paste after 2.1–2.3)

| # | File | What it does |
|---|------|--------------|
| 2.4 | `supabase/migrations/20261209010000_flyer_fingerprints.sql` | Adds fingerprint columns on events and event_media, plus unique indexes: one live event per (file, day), and each file once per event. Adds `check_flyer_duplicate` (the browser warning), the media_count trigger, and private tables (`he_private.settings`, `he_dedup_config`, `flyer_match_log`, `storage_cleanup`, `notifications`) |
| 2.5 | **Fingerprint key** (one line, see below) | Lets the database trust fingerprints made by `/api/fingerprint` |
| 2.6 | `supabase/deploy/backfill_flyer_fingerprints.sql` | Fingerprints for the existing events. It fills only empty rows whose flyer_url is unchanged, so it's safe to re-run. Rows that clash are skipped with a NOTICE |

**2.5 Fingerprint key:**
1. Make a random key on your own computer: `openssl rand -hex 32`.
   Don't paste it in chat.
2. Put it in Vercel → Project → Settings → Environment Variables as `FINGERPRINT_HMAC_KEY`, for Production and
   Preview.
3. In the SQL editor, run:

```sql
insert into he_private.settings(key, value) values ('fingerprint_hmac_key', '<the same key>')
on conflict (key) do update set value = excluded.value, updated_at = now();
```

Without the key, posting still works, but new flyers aren't fingerprinted, so they're never caught as duplicates.

**2.6 Backfill:** a version made on 2026-12-04 is committed. To refresh it right before you paste, run
`node scripts/backfill_flyer_fingerprints.mjs` from the repo. That run only reads public data. It writes the SQL file
plus `docs/auth-flyer-dedup/backfill-report.md`. The report lists:
- legacy events that share one flyer file on the same day (34 groups on 2026-12-04, probably duplicate events). Only
  the oldest of each group gets the file hash.
- near-identical pictures.
- calibration distances.

### Phase C: dedup engine (paste after 2.6)

| # | File | What it does |
|---|------|--------------|
| 2.7 | `supabase/migrations/20261209020000_flyer_dedup_engine.sql` | Replaces `submit_flyer` with attach-or-create (duplicate / higher quality / additive / material / nothing new / new event), adds the owner tools (`remove_event_media`, `review_event_media`, `reorder_event_media`, `set_event_media_category`, `list_pending_media`, `reread_flyer`, `discard_uploads`), the promo-flyer `list_event_media`, and the sweep functions (service role only) |

Re-running an earlier 20261209 file after 2.7 never downgrades the engine: those files skip `submit_flyer` /
`list_event_media` once the engine is installed.

---

## 3. Make yourself admin (SQL editor, after you have signed in once)

Sign in on the app first (any method), so that your user exists. Then:

```sql
insert into public.app_admins(user_id) select id from auth.users where email = '<your email>' on conflict do nothing;
```

An admin can edit, remove or restore any event, including legacy events that have no owner. They get an
"All events (admin)" tab on My events.

---

## 4. Edge function

No change is needed for Phase A. The app now sends the signed-in user's token to `analyse-flyer`, and the function
accepts it exactly like the anon key.

---

## 5. Vercel

Push or merge the branch the way you normally deploy.
- Env: `FINGERPRINT_HMAC_KEY` (step 2.5).
- `vercel.json` gives `api/fingerprint.js` 1 GB of memory and 30 s.
- `sharp` is pinned to exactly 0.35.6, because a different version could hash the same image differently.
- **Storage sweep (Phase C):** set `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Settings → API → service_role; server-only,
  never in client code) and `CRON_SECRET` (any long random string) in Vercel. `vercel.json` schedules
  `/api/storage-sweep` daily at 09:00 UTC (4 AM Detroit in winter). It deletes only files that were queued at least
  24 h earlier (replaced or removed flyers, unused uploads) and that nothing references any more. Until both variables
  are set, the sweep answers 401/500 and deletes nothing; queued files just wait.

## 6. Smoke test (about 2 minutes)
1. Signed out: open `/create`. You should see the sign-in panel, not the upload form.
2. Sign in with email, then open the link on the same device. You land back on `/create`.
3. Post a flyer. It opens on the feed. Then go to Profile → **My events**: the event is listed.
4. Edit the start time → Save. Remove it, and it disappears from the feed. Restore it, and it's back.
5. Share link `/e/<id>` of a removed event: the preview shows the generic card.

### Phase D checks (after 2.7)
7. Post a second, different flyer for the same event (e.g. one entertainer's flyer). It's added without a question, and a toast offers **Undo**. On the feed the card shows **+1 more**. Tap the flyer: a strip under it shows the main flyer and the promo flyer.
8. Post the same file again: "Already posted", with a link to the event. Nothing new is created.
9. My events → **Flyers** on that event: move it up or down, change its category, or remove it. Removing it takes back the details it added.
10. My events → **Re-read flyer**: the app reads the main flyer again and shows what would change. **Apply these changes** updates the event.
11. Sign in as a second user and post a flyer for the first user's event: it shows "Sent to the event's owner". The first user sees it under **Waiting for you (1)**, and can approve (optionally applying the changes) or decline it.
12. My events → **Add or replace flyer** opens `/create?event=<id>` with a choice: let the app decide, add to the promo flyers, or replace the main flyer (the last one is shown to owners and admins only).

### Videos are public (decision 2026-12-05)
Every approved video (promo, live, recap) and approved audio is visible and downloadable by signed-out visitors, because promo is good. Pending and rejected media are never returned to the public. There is no private bucket and no "sign in to watch" step.
Check: signed out, open an event that has an approved live or recap video: it plays.

---

## 7. Legacy duplicate events (optional; the user's decision 2026-12-05)
34 pairs of old events share one flyer file on the same date. Same date = same event. The plan is in `docs/auth-flyer-dedup/legacy-duplicate-merge-report.md (copy also at /workspace/high-energy/plans/legacy-duplicate-merge-report.md)` (one line per group).
Paste in the SQL editor, any time after 2.3 (before or after the fingerprint backfill):

| # | File | What it does |
|---|------|--------------|
| 7.1 | `supabase/deploy/legacy_duplicate_merge.sql` | Merges all 34 groups (35 copies): the copy with the most complete info is kept, its empty fields are filled, lineups are combined, links are repointed, the copies are hidden (and marked removed when the 2026-12-09 migration is in). Three Afro Plus Dancehall keepers have their start time cleared, because the flyer prints none (both old times stay in the snapshot). Records every row in `he_private.event_merges` and creates `public.resolve_event_id()` for the redirect. Prints one result line per group. Safe to run twice |
| 7.2 | `supabase/deploy/check_legacy_duplicate_merge.sql` | Read only. Expect `merged_copies 35 | copies_still_visible 0 | copies_with_lineup_left 0 | redirects_ok 35 | groups_skipped_or_failed 0 | keepers_that_should_have_no_start_but_still_do 0` |
| undo | `supabase/deploy/legacy_duplicate_merge_undo.sql` | Brings every copy back exactly and restores the filled fields, including start times that were cleared (a field edited after the merge is left alone). Safe to run twice |

`legacy_duplicate_merge_needs_check.sql` is a no-op leftover; those three groups are in 7.1.

Old links: `/e/<old id>` and `/?focus=<old id>` land on the kept event in the app; link-preview crawlers get a 301 from `middleware.js`. Both fail open (no redirect) until 7.1 is pasted.
If a row was edited after the plan was drawn up, that group is skipped with a message in the result table. Regenerate with `scripts/legacy-merge/` (see its README).
Tests: `supabase/tests/run_legacy_merge.sh` loads the real rows into a throwaway Postgres and checks merge, second run, redirect, date-only start times, undo (including restored start times), re-merge, an edited row, media repointing, and the file-hash rule, both before and after the 2026-12-09 migrations.

### Edge function (start time rule, 2026-12-05)
After you paste the SQL, also paste the updated `supabase/deploy/analyse-flyer.single-file.ts` into Edge Functions → analyse-flyer → Code and Deploy. The new rule: if the flyer prints no start, show, or doors time, `start_time` is left empty. A ticket window such as “free before 10pm” is not a start time. Until you paste this, a new upload can still pick up a time the flyer never listed.
