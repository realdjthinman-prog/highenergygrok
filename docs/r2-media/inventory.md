# R2 media inventory

Generated 2026-12-05T21:12:42.765Z by `node scripts/r2-inventory.mjs --extra <legacy export>` (read-only).

Sources: live events (301 rows: flyer_url, flyer_original_url, flyer_media_url), people.image_url, venues.logo_url, approved event_media via list_event_media (8 rows), plus the 2026-12-04 legacy export for tables the anon key cannot read (all event_media, flyer_history, flyer_corrections).

## References by host (DB values that are our files)

| host | refs |
|---|---|
| highenergy.app | 435 |
| highenergy.app (relative path) | 415 |
| 5dbd9ed5-97b0-4bb9-87ad-9e9762822f06-00-qrkbyko3uyiy.kirk.replit.dev | 20 |
| event-horizon--realdjthinman.replit.app | 3 |

Not files (skipped): none

## Distinct files (R2 keys): 347

| origin | files |
|---|---|
| highenergy | 329 |
| replit | 18 |

| reachable | files |
|---|---|
| source | 329 |
| alternate host | 17 |
| dead | 1 |

| type | files | GB |
|---|---|---|
| image | 334 | 0.210 |
| video | 8 | 0.275 |
| audio | 4 | 0.119 |
| application | 1 | 0.000 |

**Total reachable size: 0.604 GB of the 10 GB free tier (6.0%).**

Largest: legacy/objects/uploads/f012f0ee-ca9a-4bf7-ac42-0bc76426d4ba.mov (194.4 MB); legacy/objects/uploads/5b352369-435c-4978-b117-6cf719b9b673.mov (61.9 MB); legacy/objects/uploads/51294b96-a2ad-43d2-8731-13bab533c22c.mp3 (59.8 MB); legacy/objects/uploads/c8f0a1e1-90dd-4f52-832b-ecfde1e28ba1.mp3 (39.4 MB); legacy/objects/uploads/eaed1fa3-d85b-4727-8e0a-af91c4a7f0c1.mp3 (18.5 MB)

## One-time copy, R2 operations

Class A (writes): ~347 PutObject + a few list/head = well under 1,000,000/month.
Class B (reads): ~347 verify GetObject = well under 10,000,000/month.

## Dead (not reachable on any host): 1

| key | db hosts | src status | alt status | refs |
|---|---|---|---|---|
| legacy/objects/uploads/f438de15-93b2-4a19-b5fd-6c4ef21584db-thumb.webp | highenergy.app highenergy.app (relative path) | 404 | - | event_media.thumbnail_url event_media.thumbnail_url |
