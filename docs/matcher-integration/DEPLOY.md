# Matcher integration: deploy and test

No new SQL migration is needed. `match_entities` and `publish_event` are already live from
`20261205000000_matching_on_he_schema.sql`.

| # | Do this | You should see |
|---|---------|----------------|
| 1 | In the Supabase SQL editor, run [`supabase/deploy/check_matcher_ready.sql`](../../supabase/deploy/check_matcher_ready.sql). | One row: `2, 0, 0`. |
| 2 | Supabase dashboard → Edge Functions → `analyse-flyer` → Code. Replace all of `index.ts` with [`supabase/deploy/analyse-flyer.single-file.ts`](../../supabase/deploy/analyse-flyer.single-file.ts) and press Deploy. With the CLI instead: `supabase functions deploy analyse-flyer --project-ref amcigukirevotwxzjlxq`. | "Successfully deployed". No new secrets are needed, because Supabase sets `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` itself. |
| 3 | Merge the PR into `main`. | Vercel builds `main` and the deployment shows Ready. |
| 4 | On the site, open Create Event and upload a flyer for a venue that is already saved (for example Club Caribbean). | The review screen has a **Venue & people** box. It shows "✓ Matched to Club Caribbean", a green "Matched to …" chip on each known person, "New" on unknown people, and an amber "Pick a match" menu on any close call. The date, time and time zone line look the same as before. |
| 5 | Pick any amber menus (the Publish button asks for them), then press Confirm & Publish. | The app opens the new event in the feed. |
| 6 | Run [`supabase/deploy/check_last_published_event.sql`](../../supabase/deploy/check_last_published_event.sql). | One row with your test event. `venue` is the saved venue name, `people_linked` equals the people on the flyer, `event_tz` and `starts_at` are filled, and `venues_from_flyers` is still 0. |

If step 2 hasn't been done yet, the page still works, because it asks the database for matches itself.

## Lock down anon publishing (20261206000000_restrict_anon_publish.sql)

Run [`supabase/migrations/20261206000000_restrict_anon_publish.sql`](../../supabase/migrations/20261206000000_restrict_anon_publish.sql) in the SQL editor
(expected: "Success. No rows returned"), then [`supabase/deploy/check_anon_restricted.sql`](../../supabase/deploy/check_anon_restricted.sql)
(expected: `restricted: guard installed, core hidden from anon, anon can still call publish_event`).
If `20261205000000_matching_on_he_schema.sql` is ever re-run, run this file again afterwards.
