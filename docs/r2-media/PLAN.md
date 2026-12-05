# Media on Cloudflare R2 (free tier only)

Goal: every flyer, video, photo and audio file, old and new, lives in one Cloudflare R2 bucket, so Replit can be shut
down without breaking any flyer and new uploads stop using Supabase Storage (small free quota).

Steps for you: [DEPLOY.md](DEPLOY.md). Inventory: [inventory.md](inventory.md) and [inventory.csv](inventory.csv).

## 1. What's there today (inventory, 2026-12-05)

`node scripts/r2-inventory.mjs --extra <legacy export>` (read-only: anon-key SELECTs + `Range: bytes=0-0` GETs).

| DB references to our files, by host | refs |
|---|---|
| highenergy.app (absolute URLs) | 435 |
| highenergy.app (site-relative `/storage/...`, `/objects/...`) | 415 |
| Replit dev preview `5dbd9ed5-…kirk.replit.dev` | 20 |
| `event-horizon--realdjthinman.replit.app` | 3 |
| Supabase `flyers` bucket | 0 rows point at it today (anon can't list the bucket; the copy job lists `storage.objects` itself) |

Instagram / Facebook / Eventbrite links are not files and are skipped.

**347 distinct files, 0.60 GB** (images 334 / 0.21 GB, video 8 / 0.28 GB, audio 4 / 0.12 GB): 6% of the 10 GB free tier.
- 329 reachable at their stored address, 17 reachable only through another host (all the dev-preview URLs are dead,
  but the same files are on highenergy.app), **1 dead everywhere**: `legacy/objects/uploads/f438de15-…-thumb.webp`
  (an event_media thumbnail; the video itself is fine).
- Largest: a 194 MB `.mov` (legacy event_media). Legacy files are copied up to 300 MB; new uploads are capped at 50 MB.
- Several dev-preview rows point at the same files, so 23 Replit URLs collapse to 18 files.

## 2. Layout (one bucket: `high-energy-media`)

| key | what | status |
|---|---|---|
| `legacy/<original path>` | everything from the original app, original names kept: `/storage/flyers/x.jpeg` -> `legacy/storage/flyers/x.jpeg`, `/objects/uploads/<uuid>` -> `legacy/objects/uploads/<uuid>` | copied by the one-time job |
| `u/<user id>/<stamp>-<rand>.<ext>` (+ `-poster.jpg`) | everything uploaded in this app: flyers, video/GIF flyers and posters, promo flyers | new uploads + copies of the Supabase bucket |
| `events/<event id>/recap/video/…`, `…/recap/photo/…` | attendee recap media | reserved, not enabled |
| `events/<event id>/audio/…` | event audio / mixes | reserved, not enabled |
| `avatars/<user id>/…`, `logos/<venue or organizer id>/…` | profile pictures, logos | reserved, not enabled |

Why uploads stay at `u/<user id>/…` instead of `events/<id>/flyer/…`: the flyer is uploaded (and fingerprinted for
duplicates) **before** the event exists, so there is no event id yet. Keeping the exact paths the Supabase bucket uses
means ownership checks (`api/fingerprint.js`), `storage_paths`, `discard_uploads` and the cleanup sweep keep working
with no rule changes, and Supabase files copy across under the same name. The `events/…` prefixes are defined in
`src/lib/mediaKeys.js` (`eventMediaKey`) for the recap/audio features when they're built; the upload endpoint
doesn't accept them yet, so nobody can fill the bucket with files nothing points at.

Key rules (`src/lib/mediaKeys.js`, SQL twin `he_private.media_source`, parity-tested on every real value): only
`[A-Za-z0-9._~%@+-]` segments, no `..`, no `//`, Replit hosts map to the same `legacy/…` key as highenergy.app (one copy).

## 3. Moderation, limits, types

- Status stays in the database, unchanged: `event_media.status` pending / approved / rejected. `list_event_media`
  returns approved media only (videos are public by your decision), so pending/rejected URLs are never handed out.
- R2 objects are public only at unguessable keys (timestamp + random part, bucket listing is off on r2.dev).
- Rejected or replaced files are queued in `storage_cleanup` exactly as today; the daily sweep now deletes the same
  path from R2 too (and from Supabase). The sweep re-checks that nothing references the file, including R2 URLs.
- Uploads: presigned PUT from `/api/media-upload` (signed in, own `u/<user id>/` folder only, 10-minute URL).
  Content-Type, Content-Length (≤ 50 MB) and `If-None-Match: *` are part of the signature, so R2 itself refuses a
  bigger file, a different type, or overwriting an existing file.
- Allowed types: image/jpeg, png, webp, gif, avif; video/mp4, quicktime (.mov), webm, x-m4v. No SVG/HTML.
  (HEIC is converted to JPEG in the browser first, as today. Audio will be added with the audio feature.)
- Flag: `MEDIA_STORAGE=r2` in Vercel. Without it (or with any R2 env missing) the endpoint answers `503 r2_off`
  and the app uploads to the Supabase bucket exactly as before.

## 4. Cost against the free tier

| | free each month | this app |
|---|---|---|
| Storage | 10 GB-month | 0.60 GB now. Growth guess: 100 flyers × 1 MB + 15 video flyers × 25 MB ≈ 0.5 GB/month -> about 18 months to reach 10 GB |
| Class A (writes) | 1,000,000 | one-time copy ≈ 350; uploads ≈ 2 per post -> a few hundred a month |
| Class B (reads) | 10,000,000 | images are fetched by `/api/flyer` once per size and then served from Vercel's CDN for a year -> a few thousand a month; videos play straight from R2 (a few range reads per play): 10,000 plays ≈ 50,000 ops; the copy's verify step ≈ 350 |
| Egress | free | free |
| Deletes | free | free |

So: comfortably free for a long time. What would cost money: storage over 10 GB ($0.015/GB-month above it), or
choosing the **Infrequent Access** storage class (not free at all) - the bucket must stay on **Standard**.

Usage alarm: Cloudflare's per-product usage alerts need a paid Pro plan, so on the free plan: (a) set a **budget
alert** at $1 if your account shows Billing -> Budget alerts, and (b) once a month glance at R2 -> Overview (storage
and operations for the month). `check_r2_media.sql` also prints `gb_in_r2`.

## 5. URLs and the custom domain later

- The rewrite stores full public URLs (`<R2_PUBLIC_BASE>/<key>`), because the OG previews, fingerprinting, video
  playback and DB checks all expect URLs. The app recognises both `https://pub-<id>.r2.dev/` and
  `https://media.highenergy.app/` and serves images through the same resizing proxy (`/api/flyer?r=<key>`).
- Moving to `media.highenergy.app` later = change `R2_PUBLIC_BASE` in Vercel + paste `r2_change_public_base.sql`
  (one line to edit). Files don't move.
- Note: Cloudflare rate-limits r2.dev ("hundreds of requests per second") and calls it non-production. Images are
  safe (Vercel CDN in front), but videos play straight from r2.dev, so the custom domain is worth doing once you know
  who controls highenergy.app.

## 6. Code map

| file | what |
|---|---|
| `src/lib/mediaKeys.js` | keys, layout, allowlist, R2 URL detection |
| `api/_lib/r2.js` | R2 S3 API via aws4fetch: put / get / head / delete / presigned PUT; env config |
| `api/media-migrate.js` | one-time copy + verify (admin button or `MIGRATE_SECRET`), batched, resumable, idempotent |
| `api/media-upload.js` | presigned PUT for new uploads (flagged) |
| `api/storage-sweep.js` | also deletes from R2 |
| `api/flyer.js`, `src/lib/flyer.js` | proxy reads R2 first, falls back to highenergy.app / Supabase |
| `api/fingerprint.js` | accepts the user's own files at the R2 address too |
| `src/lib/flyerMediaBrowser.js` | uploads via R2 when on, Supabase otherwise |
| `src/components/MediaMovePanel.jsx` | admin-only "Copy media to R2" button on /profile |
| `supabase/migrations/20261210000000_r2_media.sql` | manifest table, key mapping, service-role RPCs, URL checks |
| `supabase/deploy/r2-media/*.sql` | rewrite, undo, check, change address |
| `scripts/r2-inventory.mjs` | inventory report |
