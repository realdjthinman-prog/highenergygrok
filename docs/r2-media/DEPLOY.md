# Move all media to Cloudflare R2: your steps

Free tiers only. Do the steps in order. Each one says what you should see. Only report back if something doesn't
match. Nothing here deletes anything: the old files stay on Replit / Supabase until the last step, and the URL
switch has an undo.

Links: `B = https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media`
Background: [PLAN.md](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/docs/r2-media/PLAN.md) (layout, moderation, cost).

The branch `feat/r2-media` is built on `main` (which already has the 2026-12-05 release), so it goes after the
release paste steps you've already run. You can test it on the **Vercel Preview** of this branch before merging:
add the Preview env vars in section B, then follow
[docs/auth-password/STEPS.md](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/docs/auth-password/STEPS.md)
(password sign-in, including giving the existing admin a password without email). Production deploy still waits for
your OK to merge.

## A. Cloudflare (free account)

1. **Create a free Cloudflare account** at https://dash.cloudflare.com/sign-up (email + password, verify the email).
   *Expected:* you land on the Cloudflare dashboard home ("Account home").

2. **Turn on R2.** Left menu: **Storage & databases -> R2 object storage** (older dashboards: **R2**) -> **Purchase R2 / Enable R2**.
   Cloudflare asks for a payment card. **That's required even for the free tier.** You're not charged as long as
   you stay under the free amounts each month: **10 GB stored, 1 million writes (Class A), 10 million reads
   (Class B). Downloads (egress) are always free.** We use about 0.6 GB.
   *Expected:* the R2 overview page with "Create bucket" and a "$0.00" usage summary.

3. **Create the bucket.** **Create bucket** -> name `high-energy-media` -> Location: **Automatic** -> Default storage
   class: **Standard** (not Infrequent Access, which isn't free) -> **Create bucket**.
   *Expected:* the empty bucket page for `high-energy-media` with tabs Objects / Metrics / Settings.

4. **Turn on the public test address.** Bucket -> **Settings** -> **Public access** -> **R2.dev subdomain** -> **Allow Access**,
   type `allow` to confirm.
   *Expected:* a "Public R2.dev Bucket URL" like `https://pub-0123…abcdef.r2.dev` (32 letters/numbers after `pub-`).
   Copy it. It's not secret. You'll paste it into Vercel as `R2_PUBLIC_BASE` (no slash at the end).

5. **Allow uploads from the site (CORS).** Same Settings page -> **CORS policy** -> **Add CORS policy / Edit** -> replace
   the text with the following and **Save**:
   ```json
   [
     {
       "AllowedOrigins": ["https://highenergygrok.vercel.app", "http://localhost:5173"],
       "AllowedMethods": ["PUT", "GET", "HEAD"],
       "AllowedHeaders": ["content-type", "if-none-match"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
   *Expected:* the CORS policy shows those two origins. (If the site later moves to highenergy.app, add
   `"https://highenergy.app"` to AllowedOrigins.)

6. **Create the API token (the keys).** R2 overview page -> **Manage API tokens** (or "API" -> "Manage R2 API Tokens") ->
   **Create API token** (choose the **Account** token if asked) -> name `high-energy-vercel` -> Permissions:
   **Object Read & Write** -> **Apply to specific buckets only** -> `high-energy-media` -> TTL: Forever -> **Create**.
   *Expected:* a page showing **Access Key ID**, **Secret Access Key**, and the S3 endpoint
   `https://<account id>.r2.cloudflarestorage.com`. The **account ID** is the part before `.r2.cloudflarestorage.com`
   (also on the R2 overview page under "Account details").
   **Copy these three straight into Vercel (step 8). Don't paste them in chat, email or any file.** The secret
   is shown only once. If you lose it, delete the token and make a new one.

7. **(Optional) Usage warning.** Per-product usage alerts need a paid plan. If your account shows **Billing -> Budget
   alerts**, add one for **$1**. Either way, once a month open **R2 -> Overview** and check storage and operations.
   *Expected:* storage around 0.6 GB after the copy, operations far below 1M / 10M.

## B. Vercel settings

8. **Vercel -> project highenergygrok -> Settings -> Environment Variables**, environments **Production** and
   **Preview** (tick both). Add:

   | name | value |
   |---|---|
   | `R2_ACCOUNT_ID` | the account ID from step 6 |
   | `R2_ACCESS_KEY_ID` | Access Key ID from step 6 |
   | `R2_SECRET_ACCESS_KEY` | Secret Access Key from step 6 (mark it **Sensitive**) |
   | `R2_BUCKET` | `high-energy-media` |
   | `R2_PUBLIC_BASE` | the r2.dev URL from step 4, e.g. `https://pub-0123…abcdef.r2.dev` (no trailing slash) |

   Don't add `MEDIA_STORAGE` yet (that's step 16). (`MIGRATE_SECRET` is optional, only for running the copy from a terminal.)
   Also check the **existing** variables. If any of these are Production-only, enable **Preview** on them too:
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (the names `middleware.js` reads), `FINGERPRINT_HMAC_KEY`,
   `SUPABASE_SERVICE_ROLE_KEY`, and `CRON_SECRET`.
   *Expected:* five new variables listed for Production and Preview. The existing ones also show Preview enabled.
   Values are hidden.

9. **Redeploy the Preview of `feat/r2-media`.** Vercel -> project -> **Deployments**, filter by branch `feat/r2-media`.
   If you added variables after the last deploy: that row -> **⋯ -> Redeploy**. The stable branch alias is
   `https://highenergygrok-git-feat-r2-media-<team>.vercel.app` (`<team>` is the slug in the Vercel dashboard URL
   `vercel.com/<team>/highenergygrok`, or the last segment of any preview URL before `.vercel.app`). If Deployment
   Protection is on, a Vercel login before the site is normal. Production deploy still waits for your OK to merge.
   *Expected:* a Ready preview that loads the site. Flyers still load from the old places for now.

## C. Database and copy

10. **Paste the R2 database update.** Supabase -> SQL Editor -> New query -> paste all of
    [supabase/migrations/20261210000000_r2_media.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/migrations/20261210000000_r2_media.sql) -> Run.
    *Expected:* one row `r2 media ready | 0 | NULL`. (Nothing on the site changes.)

    Before you copy anything, finish
    [password sign-in](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/docs/auth-password/STEPS.md)
    (steps 3–7 there): set a password on the existing admin account in the SQL editor if the email link isn’t working,
    confirm the `app_admins` row, then sign in on the **preview URL** with email and password. *Expected:* signed in,
    **“Copy media to R2”** visible on `/profile`, and the browser offered to save the password.

11. **Copy the files.** Sign in on the preview URL (or https://highenergygrok.vercel.app after this branch is in
    production) with your admin account -> **Profile** -> card
    **"Move media to Cloudflare R2"** -> **Copy media to R2**. Keep the page open. It lists the files, copies them,
    then reads every copy back from R2 and compares its checksum.
    *Expected:* after a few minutes the card shows **"Verified: N of M (0.6 GB) · 1 not copied"** with M ≈ 340-350 and
    the one problem being `dead: legacy/objects/uploads/f438de15-…-thumb.webp` (missing on the old site too).
    If it stops early or shows other problems, press **Run again**. Finished files are skipped. Report only if
    other files stay listed after a second run.
    In Cloudflare -> R2 -> `high-energy-media` -> Objects you'll see folders `legacy/` (and `u/` if any files were in the Supabase bucket).

12. **Check the copy (read-only).** Paste
    [supabase/deploy/r2-media/check_r2_media.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/deploy/r2-media/check_r2_media.sql) -> Run.
    *Expected (first row):* `files_total` ≈ 340-350, `verified` = files_total − 1, `copied_not_verified 0`, `pending 0`,
    `failed 0`, `dead 1`, `too_large 0`, `gb_in_r2` ≈ 0.6, `r2_public_base` = your r2.dev URL, `backed_up 0`,
    `events_on_r2 0`. Second result: one row (the dead thumbnail).

13. **Switch the database to the R2 copies.** Paste
    [supabase/deploy/r2-media/r2_rewrite.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/deploy/r2-media/r2_rewrite.sql) -> Run.
    Only verified copies are switched. Every old URL is saved first.
    *Expected:* one row `rewritten | rows_changed | by_column | backed_up_total | left_on_old_hosts` with rows_changed
    ≈ 300-460 (all 293+ visible events' flyers plus media/history rows), backed_up_total = rows_changed,
    left_on_old_hosts 0 or 1. Running it again gives rows_changed 0.
    **Undo** (only if the feed looks wrong):
    [supabase/deploy/r2-media/r2_rewrite_undo.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/deploy/r2-media/r2_rewrite_undo.sql)
    -> *Expected:* `undone | <same number> | 0`.

14. **Check the feed.** Open https://highenergygrok.vercel.app on your phone: scroll the feed, open a few old events
    (2025), a recent one, an event with a video flyer and one with promo media; tap a flyer to open it full-screen,
    try **Save flyer** and **Share** (link preview shows the flyer).
    *Expected:* every flyer shows as before, videos play. Then re-run step 12. *Expected:* `still_legacy_refs` 0-1,
    `backed_up` = rows_changed, `events_on_r2` = all events with flyers, `broken_r2_refs 0`.

## D. New uploads to R2

15. **Turn on R2 uploads.** Vercel -> Environment Variables -> add `MEDIA_STORAGE` = `r2` (Production) -> Deployments ->
    latest -> **Redeploy**.
    *Expected:* deployment "Ready".

16. **Test post.** Post a test event with a flyer (and, if you like, a short video flyer), check it shows in the feed,
    then remove it from My events. Re-run step 12.
    *Expected:* the post works as before, and `new_uploads_on_r2` ≥ 1. (To go back to Supabase uploads at any time:
    delete `MEDIA_STORAGE` and redeploy.)

## E. Retire Replit (last)

17. **Wait about a week** with everything on R2. Then run step 12 once more.
    *Expected:* `still_legacy_refs` 0-1 (only the dead thumbnail), `failed 0`.
    Tickets: confirmed 2026-12-05 that nothing sells tickets on the old highenergy.app (Replit) site, so shutting
    Replit down does not stop ticket sales.
    The stale Profile line "Ticket purchases are still on highenergy.app" was removed on this branch (OKed 2026-12-05).
    Then stop the Replit deployment (Replit -> the event-horizon repl -> Deployments -> **Shut down**). Don't delete the
    repl or its object storage yet: wait another week, then delete.
    *Expected:* the feed, old flyers, videos and link previews all still work with Replit stopped.

(The Supabase `flyers` bucket keeps its old files for now. Emptying it is a later, separate step once you're happy.)

## F. Later, optional: your own address media.highenergy.app

Needs highenergy.app's DNS on Cloudflare. A Name.com CNAME pointing at r2.dev isn't supported by Cloudflare. Today
the domain's nameservers are Name.com's (`ns1cny`, `ns2ckr`, `ns3jkl`, `ns4hny .name.com`), and it may have been
bought through Replit.

18. **Find who controls highenergy.app.**
    a. **Replit:** replit.com -> your account -> **Domains** (or the event-horizon repl -> Deployments -> Settings ->
       **Domains / Custom domains**). *Expected:* if Replit sold it, highenergy.app is listed as a purchased domain with
       its renewal date and DNS records. Note whether there's an option to change nameservers or "Transfer out / get
       authorization code".
    b. **Name.com:** log in at name.com (try the emails you use) -> **My Domains**. *Expected:* if it's yours there,
       highenergy.app is listed and **Manage Nameservers** is available.
    c. **Public record:** https://lookup.icann.org -> highenergy.app. *Expected:* Registrar "Name.com, Inc." (owner details
       are hidden), which matches both a Replit purchase and your own Name.com account.
    Whoever shows the domain in (a) or (b) is where step 19 happens. If it's Replit-managed and nameservers can't be
    changed, you'd first transfer the domain out to an account you control. That's optional and can wait.

19. **Move DNS to Cloudflare and connect the domain.**
    a. Cloudflare -> **Add a domain** -> `highenergy.app` -> **Free** plan -> let it scan existing DNS records.
       *Expected:* a list of imported records. **It must include everything Name.com/Replit has today**, especially
       Replit's **A** record(s) for `highenergy.app` and `www`, the **TXT** verification record (`replit-verify=…`),
       and the Resend email records (the original site used Resend). A public lookup on 2026-12-05 found these
       Resend records (compare each against Name.com's DNS list or Resend -> **Domains**):
       - **DKIM TXT** at `resend._domainkey.highenergy.app` (on the root, not the send subdomain; value starts
         `p=MIGfMA0G…` and ends `…IDAQAB`).
       - **SPF TXT** at `send.highenergy.app`: `v=spf1 include:amazonses.com ~all`.
       - **MX** at `send.highenergy.app`: priority 10, `feedback-smtp.us-east-1.amazonses.com`.
       - **DMARC:** none published then (`_dmarc.highenergy.app` and `_dmarc.send.highenergy.app` had no record).
         If Name.com or Resend now shows a `_dmarc` TXT, it must be imported too.
       If any of those are missing in Cloudflare, add them from Name.com / Resend **before** switching nameservers
       in (c). Set every Resend record, and the Replit A records, to **DNS only** (grey cloud). Grey cloud is
       required for TXT and MX anyway; the A records stay grey so the old site keeps working until it's retired.
       *Expected (before the nameserver switch):* every Resend record is present in Cloudflare with identical
       values and set to DNS only. *Expected (after the switch in (c)):* Resend -> **Domains** still shows
       highenergy.app as **Verified**.
    b. If **DNSSEC** is on at the registrar, turn it off first.
    c. At the registrar from step 18, replace the four Name.com nameservers with the two Cloudflare shows (e.g.
       `xxx.ns.cloudflare.com`). *Expected:* within minutes to 24 h Cloudflare shows highenergy.app as **Active**, and
       highenergy.app still opens the old site.
    d. R2 -> `high-energy-media` -> Settings -> **Custom Domains** -> **Connect Domain** -> `media.highenergy.app` -> Continue -> Connect.
       *Expected:* status **Active** after a few minutes. Cloudflare adds the DNS record itself.
    e. Vercel: change `R2_PUBLIC_BASE` to `https://media.highenergy.app` -> Redeploy. Then paste
       [supabase/deploy/r2-media/r2_change_public_base.sql](https://github.com/realdjthinman-prog/highenergygrok/blob/feat/r2-media/supabase/deploy/r2-media/r2_change_public_base.sql)
       (the address line already says `https://media.highenergy.app`) -> Run.
       *Expected:* `address changed | https://pub-….r2.dev | https://media.highenergy.app | <rows>`. Feed still shows
       every flyer. Then you can turn off the r2.dev address (bucket -> Settings -> R2.dev subdomain -> Disallow).
