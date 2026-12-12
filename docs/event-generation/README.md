# Event generation - stage 1: describe the flyers

Admin-only tool. Grok vision reads each flyer once and records how it looks (palette, layout, typography, imagery, themes, mood, designer credit).
Results go to the new table `public.flyer_styles` (RLS on, no public policy, admins may read). The existing `events.visual_style / dominant_colors / layout_style` columns are NOT touched.
Later stages (concept events, flyer generation) read this table. Nothing here is visible on the public site.

## Files
- `supabase/migrations/20261224000000_flyer_styles.sql` (same file in `supabase/deploy/event-generation/flyer_styles.sql`), check `check_flyer_styles.sql`, undo `flyer_styles_undo.sql`
- `scripts/describe_flyer_styles.mjs` (batch), `scripts/flyerStyle.mjs` (prompt, schema, parsing), `scripts/flyerStyle.test.mjs`
- `docs/event-generation/flyer-style-schema.md`

## Which flyers
Event date `coalesce(starts_at, event_date)` within the last `--years` (default 2) or in the future, an `http(s)` image flyer (not video), not hidden, not removed (`--include-hidden` to include those). Memorial / celebration-of-life flyers are excluded by default (`--include-memorial` overrides). A flyer counts as memorial if it has a `memorial_group_id`, a memorial-like category, or a title phrase such as "celebrating the life", "celebrating a life", "celebration of life", "in loving memory", "homegoing", "memorial", "funeral", "rip". "Life of" alone is not a match ("LIFE OF A CAPRICORN BIRTHDAY" is a party).

## Run
```
export XAI_API_KEY=...                       # Grok key; never pasted into chat or committed
node scripts/describe_flyer_styles.mjs --dry-run --diverse --limit 20   # list what would run
node scripts/describe_flyer_styles.mjs --diverse --limit 20             # a mixed sample (varied venues / categories / series)
node scripts/describe_flyer_styles.mjs --concurrency 4                  # the rest (idempotent, skips described ones)
```
Options: `--limit N`, `--diverse`, `--years N`, `--concurrency N` (default 3, max 8), `--model`, `--redo`, `--include-hidden`, `--out`, `--sql`, `--write-db`.
Idempotent: events already in the `--out` ndjson (and, with `SUPABASE_SERVICE_ROLE_KEY` set, already in `flyer_styles`) are skipped.
Output: one ndjson line per flyer (`docs/event-generation/flyer-styles.ndjson`) and an upsert SQL file (`supabase/deploy/event-generation/flyer_styles_data.sql`) for the SQL editor.
`--write-db` upserts straight into the table and needs `SUPABASE_SERVICE_ROLE_KEY` in the environment.
Cost / time: one Grok call per flyer, about 10-15 s each; ~165 flyers at concurrency 4 is roughly 10 minutes.

## Note for stage 2 (event suggestions)
Flyer **styles** stay limited to the rolling 2-year window (the user: older flyers are not used for the look). Stage 2 (suggesting concept events from patterns: DJs who share lineups, venues that host which nights, series due another date) **may** also use the lineup, venue and date data of events older than 2 years, because those details do not affect the look. Going forward, new events add to the pool on their own.

# Stage 2: concept event ideas (admin pitch tool)

Admin page **/admin/ideas** (Profile → Event ideas). Cards with a working title, date, venue, lineup chips, theme / vibe tags, a plain "why" citing real counts, and 2-5 style-reference flyers. Save, Dismiss (and Restore), Edit (title, date, venue, lineup, themes). Nothing is ever published.

## Data
- `public.event_ideas` (migration `supabase/migrations/20261225000000_event_ideas.sql`, same file in `supabase/deploy/event-generation/event_ideas.sql`; check `check_event_ideas.sql`; undo `event_ideas_undo.sql`). RLS on, no policies, no table grants: only the admin RPCs below touch it (`he_require_admin()`, the moderation RPCs' check).
- RPCs: `admin_event_idea_source(p_style_years)` (inputs), `admin_insert_event_ideas`, `admin_list_event_ideas`, `admin_update_event_idea`, `admin_event_idea_options` (edit pickers).
- Trigger `he_event_ideas_validate`: every person in `lineup` must exist in `people`, every `style_refs` id must have a `flyer_styles` row on a visible event, `venue_id` is a foreign key.
- Source rules: hidden, removed, not-approved and memorial events are never used (`he_is_memorial_event`). Lineup / venue / date history has **no age limit**; flyer styles (style references) are limited to the last 2 years.

## Patterns (api/_lib/eventIdeas.js `computePatterns`)
- (a) lineup pairs: performers (DJs, sound systems, artists, hosts; importer placeholders like "Unnamed entertainer ..." skipped) who shared 2+ past lineups, with counts and top venues.
- (b) venue fit: per venue, number of events, usual nights, months hosted, categories, flyer themes, regular performers.
- (c) recurring nights due again: events grouped by series id or by title "franchise" (edition words removed, e.g. all "Afro Plus Dancehall ..." nights), median gap -> cadence -> next due date on the usual weekday, if it has no future date yet and falls in the horizon (default 90 days).
- (d) seasons: holidays, Reggae Month, zodiac birthday seasons etc. coming up in the horizon, with how they were done before.

## Generation
```
XAI_API_KEY=... node scripts/generate_event_ideas.mjs --source source.json --count 12     # source.json = output of: select public.admin_event_idea_source(2)
# or, with the service key in the environment, fetch + insert directly:
XAI_API_KEY=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/generate_event_ideas.mjs --count 12 --write-db
```
Writes `supabase/deploy/event-generation/event_ideas_data.sql` (one `admin_insert_event_ideas(...)` call; run it in the SQL editor or with the connector). `--dry-run --patterns-out p.json` shows the patterns without calling Grok.
Grok (`grok-4.3`, strict JSON schema) gets the patterns with ids and must copy ids; the code then checks every concept (`validateConcepts`):
unknown people / venues / style refs are dropped (a concept needs a real venue and 2+ real people), the date must be in the horizon and on a night the venue uses (or the holiday itself), no summer-only venue in winter, holiday words and years in the title must fit the date, no one but High Energy Sound in more than 3 concepts, and every "A and B have shared N lineups, M at Venue" in the why is recounted from the data (a wrong number rejects the concept). Up to 3 Grok calls fill the count; each follow-up is told what was accepted and why the others were rejected. About 1-3 minutes for 12.
No /api route: a 12-idea run takes 1-3 minutes of Grok time, longer than the 60 s the other functions get on the Hobby plan, and it would use one of the 12 function slots (9 are in use). A "Refresh ideas" button can be added later as a small route that generates 3-4 at a time.

## Stage 3: proposed flyer per idea (branch feat/idea-flyer, 2026-12-11)
**Generate flyer** on each idea card (/admin/ideas) -> `POST /api/admin/ideas?action=flyer` (same function, no new Vercel slot).
- Body: `{ id, style?: 'ref:<event id>' | 'preset:<key>', text?: 'full' | 'artwork', format?: 'portrait' | 'story' | 'square' }`. Default style = the idea's first style reference.
- Prompt (`api/_lib/ideaFlyer.js` `buildFlyerPrompt`): the reference flyer's stored `flyer_styles` (palette hex, layout, typography, background, imagery, mood, summary) or a preset look; the exact title / date / venue / lineup in quotes and nothing else lettered (no prices, ticket labels, times, sponsors, logos, QR codes); no likeness of real people; "Artwork only" = wordless with clear space for our own text later.
- Image: xAI `POST https://api.x.ai/v1/images/generations`, model `XAI_IMAGE_MODEL` (default `grok-imagine-image-2.0`), `n: 1`, `aspect_ratio` 3:4 / 9:16 / 1:1 (the API has no 4:5), `response_format: b64_json`. Re-encoded to JPEG with sharp.
- Storage: R2 at `u/<admin id>/<stamp>-<rand>-idea-flyer-<slug>.jpg` (the admin's own upload path, so `/api/flyer` serves it and publish can use it as a normal `flyer_url`; the storage sweep only deletes files an event stopped using).
- Errors: 503 `not_configured` (no XAI key) / `storage_not_configured` (no R2 env) / `image_auth` (key refused), 429 `rate_limited` (+ `retry_after`), 422 `image_rejected` (moderation), 504 `image_timeout`, 502 `image_error` / `storage_error`. Checks run before xAI is called, so a missing R2 setup costs nothing.
- Saving on the idea needs SQL `supabase/migrations/20261231230000_event_idea_flyers.sql` (same file `supabase/deploy/event-generation/event_idea_flyers.sql`; check `check_event_idea_flyers.sql`; undo `event_idea_flyers_undo.sql`). **Not applied.** It adds `event_ideas.flyer_url` + `flyers` (last 12), `admin_set_idea_flyer`, `admin_idea_flyer_styles` (full style rows), and returns both new fields from `admin_list_event_ideas`. Until it runs, the route answers `saved: false` and the page keeps the flyer for the visit only; the reference look uses the smaller style subset from `admin_event_idea_source`.
- Copied from the original app: `grok-imagine-image` via `/v1/images/generations` (`server/grok.ts` `generateFlyerImage`, `scripts/test-flyer-gen.ts`), the preset style words (`server/routes/flyers.ts` `/api/generate-flyer`, `server/routes/admin.ts` `/api/admin/generate-flyer`), the "style inspiration + exact requirements" prompt shape (`scripts/test-flyer-gen.ts`), and saving the result to our own storage instead of the temporary xAI URL.
- Screenshots (360 px, mocked API): `docs/event-generation/screenshots/idea-flyer/`.
- Tests: `scripts/ideaFlyer.test.mjs`.

## Stage 2b: more varied ideas (2026-12-09)
- `admin_event_idea_source` now also returns each event's `promoters` (migration `20261226000000_event_idea_source_promoters.sql`).
- **High Energy Sound is optional**: at most half of a batch (6 of 12) may include it, and it is capped at 3 ideas per batch like every other person.
- **Spread**: no person in more than 3 ideas; no two ideas share the exact same lineup.
- **Fresh titles**: a title that fuzzy-matches any past event title is rejected (`titlesSimilar`: same words, or the smaller title's words almost all in the other, or Jaccard >= 0.6; one-word past titles like "Saturday" only match one-word titles; month names and edition words ignored). Because every past title counts, a night that ran in the last 30 days is covered too. Ideas may not repeat each other's titles either.
- **Other promoters' brands**: a title family (2+ editions) whose promoter credits (event_people role 'promoter' + events.promoter) name someone else and never High Energy Sound is an "other promoter brand" and is not offered or accepted (e.g. Jerk X Jollof, Afro Island Ting / Ghana Independence = SplashOff, Tropical Friday = Toi the Bartender).
- **Style references**: topped up to 3 (up to 5).
- **Why**: must cite a number; every "A and B shared N lineups, M at Venue" (including "but also K at Other") is recounted; every venue named must be the concept's venue (placeholder venue "the venue" ignored); people named must be in the concept's lineup.
- Up to 4 Grok calls per run.
- Follow-up Grok calls list the real pairs still open under the caps (`openPairs`), so it stops re-pitching used-up people.
- A "why" with no number is replaced by `factualWhy`, a sentence built from the real shared-lineup counts (Grok's text is kept in `inputs.grok_why`).
- Style refs: one flyer per distinct flyer title (two "AFRO ISLAND Ting" flyers count as one reference).
- Venue check: "876 Exclusive" written inside "876 Exclusive Cultural Com." is the concept's own venue, not another one.
- Other-promoter brands: HES being on the lineup of a brand does not make it ours; only a promoter credit to High Energy Sound does.

# Phase A: seeded ideas, inline add, lead time, batch top-up (2026-12-09)

**Seeded ideas.** On /admin/ideas, **+ New idea** opens a form where every field is optional: description, title, date (exact, range or weekday), venue, DJs/entertainers and themes. `POST /api/admin/ideas?action=seed` fills in the rest with Grok from the same real-data patterns and runs the same checks (`validateConcepts`): real ids only, recounted claims, venue-night fit, a fresh title, 3-5 style refs from the last 2 years. Fields the admin gave, or that were parsed exactly from the description (venue or person name/alias, month/day, weekday, theme words), are **locked**: they are copied over Grok's values and are never the reason for a rejection. A soft rule broken by a locked field shows as a warning on the card. Hard rules still apply: real ids, a future date, locked people in the lineup. With no input at all it returns one good idea. The result is saved as **New** and opens in the editor. Code: `api/_lib/ideaSeed.js` (`parseSeedText`, `normalizeSeed`, `generateSeeded`), `api/_lib/grok.js`.

**Generate 3.** `POST /api/admin/ideas?action=batch` (count 1-4) makes one Grok call, then one top-up call if time is left (the function's maxDuration is 60 s; one call takes about 15-25 s).

**Top-up** (web batch and `scripts/generate_event_ideas.mjs`). When Grok stops short, skeletons are built from real open pairs: a venue the pair played, on its usual night, at least 14 days out. Grok then fills only the title, themes, refs and why. A skeleton that fails only on its title gets an "A x B" working title.

**Lead time.** Generated dates are at least `LEAD_DAYS` = 14 days out. A date the admin gives is used as given.

**Inline add (editor and seed form).** "+ New: <name>" with a type in the people picker, and "+ New venue…" (name, street address, city) in the venue select. Both go through admin-only RPCs:
- `admin_create_idea_person(name, type, force)`
- `admin_create_idea_venue(name, address, city, state, force)`

Each returns one of three statuses:
- `exists`: an exact name or alias match. The existing record is picked and nothing is created.
- `near`: a similar name (match_person / match_venue plus a trigram pass). The UI shows "Did you mean…" and "Create anyway".
- `created`: a new record, made the way the app makes them (people: roles {entertainer}, unverified; venues: parse_address, America/Detroit for MI), with source `admin_ideas` and an `admin_audit_log` row.

**One function for every idea action.** `api/admin/ideas.js` takes `?action=`. Flyer and publish will be added here as actions, not as new functions. Vercel functions: 10 of the Hobby limit of 12.

**Auth.** Bearer token → `userFromToken` → `he_is_admin()` as that user. Every RPC runs as the user, and the `admin_*` RPCs re-check `he_require_admin`. No service role key is needed.

**SQL.** `supabase/migrations/20261227000000_event_ideas_seed.sql` (applied to prod on 2026-12-09; undo: `supabase/deploy/event-generation/event_ideas_seed_undo.sql`) adds:
- `admin_insert_event_idea`
- `admin_create_idea_person`
- `admin_create_idea_venue`
- a wider `admin_event_idea_options`: venue address and aliases; people aliases; performers with 0 events.

## What merging feat/event-generation puts live
- `/admin/ideas` (admins only) and its link from Profile: idea cards with Save, Dismiss and Edit; New idea; Generate 3; warnings and "Your details kept" on cards; inline add of a DJ/entertainer or venue.
- `api/admin/ideas.js`: the 10th Vercel function, with `maxDuration` 60 in vercel.json.
- No database step: every migration on this branch is already applied to prod. The ideas tables and RPCs are admin-only.

## Vercel env (Production)
- `XAI_API_KEY` (or `GROK_API_KEY`): required for New idea, Generate 3 and Generate flyer (the key needs image access). Without it the route answers 503 `not_configured`. The social import already reads the same name, so it may be set already.
- `GROK_MODEL` (optional; default `grok-4.3`).
- `XAI_IMAGE_MODEL` (optional; default `grok-imagine-image-2.0`; `grok-imagine-image` is the cheaper v1).
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE`: required for Generate flyer (already used by uploads and social slides).
- `SUPABASE_URL` and the anon key: already used by the other functions. No service role key.

## Stage 4: Publish as draft

Once an idea has a saved flyer, the flyer panel shows **Publish as draft** (admins only; `POST /api/admin/ideas?action=publish`, same router, no new Vercel function).

- It calls `admin_publish_event_idea(p_id, p_flyer_url, p_force)` (SQL: `supabase/migrations/20261231240000_event_idea_publish.sql`, deploy copy `supabase/deploy/event-generation/event_idea_publish.sql`, check `check_event_idea_publish.sql`, undo `event_idea_publish_undo.sql`).
- The event goes through the normal create path (`submit_flyer` → `publish_event` gates: `he_can_create`, the daily cap, the missing-date block, flyer fields only). It carries only what the idea and flyer say: title, date, venue, lineup and the flyer image. No prices, no ticket tiers.
- The new event is hidden in the same transaction (`hidden_reason = 'Draft from event idea'`), so nothing goes live and no follower alerts fire until you un-hide it in Edit.
- If an event that looks the same already exists, nothing is written; the admin sees **Open it** or **Separate draft anyway** (`force`).
- The idea moves to status `published` with `published_event_id`; it shows under the **Drafted** tab with a "Drafted → view event" link (to /me/events, where hidden owned events are listed).
- The flyer must be the idea's current flyer or one of its saved flyers, and the idea needs a date that is not in the past.
- Until the SQL is applied the button answers "Publish is not switched on yet" (501 `not_installed`).

Screenshots (360px, mocked API): `screenshots/idea-publish/`.

## Stage 3b: reference flyers as pictures, All references, Regenerate

- **xAI** (docs.x.ai, Image editing and Multi-image editing): `POST /v1/images/edits` with model `grok-imagine-image-2.0` takes 1 source as `image: { url, type: 'image_url' }` or 2 to 5 as `images: [{ url, type: 'image_url' }, ...]`. Each can be a public URL, a base64 data URI or a Files API `file_id`; PNG/JPEG/WebP; `aspect_ratio` overrides the first image's shape; every input image is billed along with the output. `/v1/images/generations` takes no images.
- **What the generator sends:** the idea's reference flyers (up to 5) are fetched server-side from our own hosts only (R2 public base, the Supabase flyers host, highenergy.app), shrunk to 1024 px and sent as JPEG data URIs to `/v1/images/edits`, with a prompt that says to use them only as style (background treatment, texture, palette, typography, detail level), never to copy their words, names or people. If the edit call is refused as a bad request (HTTP 4xx, not auth / rate limit / moderation), the same flyer is made with `/v1/images/generations` from the merged style notes, and the response says so (`refs.mode: 'text'`, `refs.fallback`). A reference picture that cannot be fetched is skipped (`refs.failed`).
- **All references** is the first choice and the default when an idea has 2+ references: the stored `flyer_styles` of all of them are merged (most common palette, layout, typography, background, imagery, mood) as well as shown as pictures. "Like <one reference>" and the presets stay.
- **Less AI look:** every prompt now says it must look like a real designer-made or photographic flyer, with no glossy 3D renders, glowing particles, fantasy lighting, bokeh or lens flares (unless the references or the chosen preset have them), a background that follows the references' own type (photo, flat illustration, solid, gradient, texture) kept as plain as theirs, and real print textures.
- **Regenerate flyer** calls the same `action=flyer` again with the current style (default All references), shape and text mode, plus an optional tweak note (<= 140 characters, appended as an "ADMIN NOTE" that cannot override the rules). Each run is saved by `admin_set_idea_flyer`, which puts it first in `flyers` (last 12 kept) and makes it the idea's `flyer_url`. That RPC cannot re-select an older entry without adding a duplicate, so older versions are viewed (tap the thumbnail) and **Publish as draft uses the one being viewed**; no SQL change was made.
- Screenshots (360px, mocked API): `screenshots/idea-refs/`.

## Stage 3c: real fonts, related public photos, strict anti-AI rules (2026-12-11, branch feat/idea-flyer-overlay)

User test of 3b: "ai flyer is better but background and font selection still screams AI. stricter enforcements. grab some public
images that relates. dont just copy from ref flyers. just use as style tips."

Diagnosis (latest generated flyers, read-only):
- The All-references flyer was close to a copy of reference #1 (same Santa, LED wall, flamethrower, speakers, snowman, lightning) and
  invented a "DOOR OPEN 9:00PM $5 Eventbrite" tag and misspelled "Caribbiean": `/v1/images/edits` treats the first input as the image
  to edit, and that was a past flyer at full size.
- The single-reference flyer had 3D extruded glitter-gold lettering, neon outlines, confetti and glitter particles: typical AI lettering.

What changed:
- **Real fonts (default text mode `overlay`, chip "Real fonts")**: the model paints art only (the prompt forbids every letter, number,
  logo, badge and price tag and does not even receive the words); `api/_lib/flyerOverlay.js` then sets the idea's own title, date,
  venue + city and lineup in bundled OFL fonts (Anton, Bebas Neue, Barlow Condensed, Archivo Black, Abril Fatface, DM Serif Display,
  Kaushan Script; licenses in `api/_lib/fonts/OFL-*.txt`). Glyphs become SVG paths with opentype.js and are rasterised by sharp, so no
  system fonts are needed on Vercel (`includeFiles: api/_lib/fonts/**` in vercel.json).
  - Type system from the references' typography notes (condensed caps / heavy grotesk / editorial serif / script accent).
  - Layout from the references' layout (text heavy -> centred, centred portrait -> bottom, split panels -> left column, else top); the
    art prompt asks for calm space in that same area.
  - Poster stack (each caps line fills the column), "A vs B" titles get a script "vs", 7% safe margins, ink chosen by WCAG contrast
    against the area under it, accent = most saturated reference colour that still reads (>= 3:1), a soft gradient scrim only when the
    area is busy or low contrast, one offset shadow (no glow), light print grain.
  - Only real idea fields: no prices, times or tier labels; a missing date stays missing.
  - "AI lettering" (`full`) and "Artwork only" are still there.
- **Strict rules in every prompt**: fails on 3D/extruded/chrome/glitter, neon glow, particles, bokeh, lens flares, light leaks, fire,
  lightning, floating clip-art props (Santa, speakers, champagne...), plastic skin, HDR, busy collage; asks for one real photo with
  flat shapes or a flat 2–3 colour screen-print look, 3–4 palette colours, real empty space.
- **Glow check** (`glowScore`, no vision call): share of saturated very bright pixels and of tiny bright points on a 96x128 copy.
  Calibrated on the two AI flyers (neon .097/.102, peaks .057/.070) vs plain reference flyers (.013–.021 / .010–.025). Limit: neon
  >= .09 or peaks >= .05 -> one retry with a flat-light line, only when more than 30 s of the 54 s budget remain; the calmer result
  is kept. Response: `checks: { glow: { neon, peaks }, glowy, retried }`.
- **Related public photos** (`api/_lib/openImages.js`): Openverse API (no key), `license=cc0,pdm,by&license_type=commercial&mature=false`,
  photos only, titles about shootings/police/protests/funerals/AI art etc. dropped, hosts limited to api.openverse.org,
  live.staticflickr.com and upload.wikimedia.org (https, manual redirects, 15 MB cap, re-encoded). Queries from the idea: season/theme
  ("christmas lights night"), genre ("dancehall party"), "nightclub crowd", "detroit night"; 2 photos, picked per idea + run so
  Regenerate varies. Toggle "Use related public photos" (body `photos: false`).
- **References are style tips only**: input order is photos (1024 px, first = the image being edited), then reference flyers shrunk to
  512 px, then (with fewer than 3 references) one openly licensed gig poster at 512 px; 5 at most. The prompt names each image's role
  and forbids reproducing any reference object, character, prop, icon, layout, badge, price tag, date, name or text.
- **Attribution**: `sources: [{ role, title, creator, license, license_url, url, source, query }]` in the response, shown under the
  flyer as credit links. Not stored on the idea (admin_set_idea_flyer keeps fixed fields; storing would need SQL).

No SQL, env or edge-function change. Tests: `scripts/flyerOverlay.test.mjs` and the round-2 block in `scripts/ideaFlyer.test.mjs`.
Overlay samples: /workspace/high-energy/flyer-overlay-samples/ (box). Screenshots: `docs/event-generation/screenshots/idea-overlay/`.

## Stage 3d: "Party title" default, no public photos by default, fresh compositions (2026-12-11, branch feat/idea-flyer-party-title)

The user rejected 3c's plain overlay over a public photo: "font text needs to be stylized, maybe not all the time. but title should be
stylized. like the first flyer's title was good. this boring and not a party flyer. dont use public images for background then ...
tough job because you have to be like the existing flyers but still very unique".

- **Party title (new default text mode)**: the model letters the TITLE ONLY (exact string, nothing else) as stylized party lettering
  and keeps the lower 30% clear; `api/_lib/flyerDetails.js` then sets date, venue + city and lineup in real fonts: a slanted
  paint-stroke (or pill) date bar in the art's own brightest colour, a dark venue bar with a location pin, the lineup in bold condensed
  caps with coloured bullets, hard offset shadows, no glow. "Real fonts" (every word ours), "AI lettering" and "Artwork only" remain.
- **Title treatments** (`TITLE_TREATMENTS`): mixed (3D gold glitter + white outlined caps + brush script, like the first Dec 11 flyer
  the user liked), 3D glitter, metallic, brush script, outlined block caps, neon (only when a reference has neon). The pool is mixed +
  3D glitter + whatever the references' typography notes show; it rotates per Regenerate.
- **Variation per generation** (`pickVariation`, run = flyers already on the idea): title treatment, focal element (DJ silhouette,
  crowd, the idea's own theme props, abstract shapes), camera, title zone and colour lead all move on every Regenerate.
- **Theme imagery** from the idea's title / themes / vibe (sweaters, Christmas décor, palms, carnival...), not outside photos.
- **Composition**: still `/v1/images/edits` (it is what makes the result look like our flyers), but image 1 is now a blank dark canvas
  in the flyer's shape, because the endpoint edits image 1 (3b put a past flyer there and got a near copy). References follow at
  512 px as a mood board, lead reference rotated per run, with "create a NEW flyer; do not keep their composition, objects,
  characters, text". 4 references + canvas = 5 inputs max. On a 4xx it falls back to `/v1/images/generations` with the merged notes.
- **Party energy with the AI tells still banned**: club lighting required; clip-art props pasted around the edges, confetti storms,
  lens-flare stars, bokeh orbs, particle clouds, plastic skin and faces stay banned; 3D / glitter only on the title; neon, light beams
  and fire are loosened only when the references have them. The glow check is relative to the references' own glow (+0.03).
- **Title spelling guard**: grok (`GROK_MODEL`, default grok-4.3, chat completions with the image at 512 px, `detail: low`, same call
  shape as the social import) reads the title back; letters-only compare allowing 1 slip per 12 letters; a clear misspelling gets one
  retry with the exact spelling when > 30 s of budget remain. Fails soft (no key / timeout -> `checks.title: null`). One retry per run
  at most (spelling first, then glow).
- **Public photos**: off by default ("Add related public photos" switch, body `photos: true`); public posters removed.

No SQL, env or edge-function change. Samples: /workspace/high-energy/flyer-overlay-samples/round3-*.png (box), copies and 360 px
screenshots in `docs/event-generation/screenshots/idea-party/`.

## Stage 3e: one colour scheme per flyer, calmer backgrounds (2026-12-11, branch feat/idea-flyer-palette)

User test of 3d: "flyers should have a color scheme too kinda with matching palettes, not just random colors thrown together. can get
creative sometimes too ... title is ok but that background smh. those lights and christmas bells are just too overwhelming and fussy".

Diagnosis of the 2:17 PM ET flyer (Party title, refs:all): about 4 baubles, thousands of fairy lights, 10+ coloured stage beams
fanning across the frame, a lit tree, a crowd, a checkerboard floor, and red/green/blue/orange/pink/yellow all at once; the orange
date bar and green venue bar (sampled from the art) clashed with the gold title. The title was fine. Response metadata (variation,
treatment, edits vs fallback) is not stored on the idea (admin_set_idea_flyer keeps fixed fields), so it cannot be read back.

- **One planned colour scheme** (`api/_lib/flyerPalette.js`, `pickScheme`): chosen before prompting from the references' merged
  palette (base hue rotated per run, theme hues as backup), with a harmony (analogous, complementary, split-complementary,
  monochrome + accent): 1 dominant deep background, 2 supporting colours, 1 bright accent, plus warm white / near-black neutrals, all
  as exact hex values; olive / acid yellow-green is avoided. About 1 run in 4, or the "Creative palette" switch (`palette: 'creative'`),
  gives a bolder, still coherent scheme with the base hue stepped away from the references.
- **Prompt**: "use ONLY these colours" with the hexes and rough shares (60/30/10); the references' own palette line is dropped and
  they are a mood board for energy and title craft, "NOT their colours". Applies to every text mode.
- **Details overlay** uses the scheme's hexes (date bar = accent, venue bar = darkened background, bullets = accent, text = warm
  white), not colours sampled from the art. The response returns `palette` and the UI shows swatches under the flyer.
- **Calmer background**: "minimal, editorial, poster-like, less is more", ONE focal subject, smooth gradient with one soft light at
  most, lots of negative space, 2-3 deliberate theme hints. Banned: string / fairy lights, bulbs, bells, baubles, scattered
  ornaments, rows of lights, stage beams or rays across the frame, laser lines, snow / confetti, crowds of tiny people, filled
  patterns. Theme props are now single shapes (one tree silhouette, one or two dancers from behind, a palm leaf ...). Beams are no
  longer allowed even when a reference has them. Title behaviour is unchanged.
- **Checks** (one retry per run, time permitting): title spelling, then glow and **palette drift** (share of vivid pixels whose hue is
  more than 38 degrees from every scheme hue, gold allowed for titles; limit 0.30). A drifted result is retried once with the
  scheme restated and kept only if it is closer. A generic clutter metric (edge density, bright blobs, light points) was tried on the
  bad flyer and on the references and did not separate them (the references are busier than the flyer the user rejected), so none was
  added; the prompt bans do that work, and palette drift catches the rainbow look.

No SQL, env or edge-function change. Samples: /workspace/high-energy/flyer-overlay-samples/round4-*.png (box), copies and 360 px
screenshots in `docs/event-generation/screenshots/idea-palette/`.

## Stage 3f: timeout fix, two colour schemes, art directions (2026-12-11, branch feat/idea-flyer-r5)

User test of 3e: "the generator took too long and timed out. you are toostrict on colour choices tho. pick 2 color schemes and more
supporting colors and one accent for each. I like this most recent one. its actually different, simple and clean." Then: "we dont want
the same flyer everytime for the same input. so probably try several different styles. and be creative".

**Timeout.** Vercel runtime logs were not readable (connector not signed in), so this is from the code. The old flow: setup (admin check,
list 200 ideas, style RPCs, ref downloads, 512 px resizes, ref glow scores; ~3-8 s) + ONE xAI edit with canvas + 4 refs, hard-capped at
42 s and the whole function at 60 s (budget 54 s) + read-back + retry. An edit with 5 input images routinely needs more than 42 s, so
the call was aborted (HTTP 504 "took too long") before any check or retry could matter; when it did finish, a slow first image left no
room and any retry risked the 60 s kill. Now: `api/admin/ideas.js` has `maxDuration` 120 (a preview build accepted it, so the plan
allows it) with a 105 s budget (15 s margin); one image call is capped at 80 s; canvas + at most 3 refs at 384 px; the title read-back
(8 s max) and glow check run in parallel with the details overlay; at most ONE retry in total, only when more than 45% of the budget is
left, and a retry that fails keeps the first picture; palette drift is a warning only. The response has `timing` (setup / image / total
ms). The browser waits up to 125 s, shows a "may still finish and be saved" line on a timeout (the server saves the flyer to R2 and the
idea even if the browser has left), and the loading text says up to two minutes.

**Two schemes.** `pickScheme` returns a primary scheme (art) and a secondary one (title + details), each a dark background tone, 4
supporting colours and one accent, sharing warm white / near-black; the secondary is built around the primary's accent with a gentler
harmony and its accent sits a warm step from the primary's. The prompt says to build from these two palettes and that small natural
tonal variations are fine. The overlay uses palette B's accent for the date bar and palette A's accent for bullets. The UI shows both as
swatch rows; Creative palette and the ~1-in-4 bold pick stay.

**Art directions** (`DIRECTIONS` in ideaFlyer.js): minimal editorial, Swiss geometric, risograph screenprint, duotone photo silhouette,
retro 70s/80s, cut-paper collage, painterly brush, high-contrast black + one colour. Each run picks one at random that is not one of the
last two used on that idea (the browser remembers them per idea and sends `avoid`; the server never stores them). It combines with the
per-run rotation of focal subject, camera, title zone and title treatment and with the two palettes. Every direction keeps the calm rules
and the banned list. Response `direction: { key, label }`; shown under the flyer. No extra xAI call.

## Stage 3g: labelled references, styled details, house title style (2026-12-11, branch feat/idea-flyer-r6)

User, after 3f: "when you send ref flyers, does the ai need the details so it understand what a title looks like vs the dj lineup vs venue
date etc?" / "but even the regular fonts sometimes get stylized. depending on the overall look of the flyer. flyer 1 still has the best
title so far".

- **Labelled references.** Each reference image now has its own prompt line: its title (the lettering to study), the typography note from
  its stored analysis, and its lineup / venue / date marked as DETAILS to ignore. The data is read-only and fails soft: the title and
  date come from the idea's style_refs, the venue and lineup from the public REST API (`events` + `event_people`, RLS applies, 3.5 s
  box, `loadRefDetails`). A reference with no data gets a generic "biggest lettering = title" line; photos (opt-in) get a photo line.
  The never-copy rule is kept. To stay inside the prompt cap the STYLE block no longer repeats the reference titles, layout notes and
  summaries (the labels carry the titles).
- **Styled details** (`flyerDetails.js`, `detail` option): plain clean caps, boxed banner labels (the old bars / pill), bold caps with a
  dark outline and hard accent shadow, a brush-script weekday accent, and an outlined date. One per flyer, weighted by the art direction
  (minimal editorial: plain 45%; retro, riso and cut-paper: banner / script / shadow most). Palette colours only, no glow. Response:
  `details_style: { key, label }`; shown under the flyer next to the style.
- **House title style.** The 'mixed' treatment (3D gold-glitter first word, white outlined caps, brush-script connector) is described as
  "the HOUSE TITLE STYLE of High Energy" and is drawn about half of the runs (the rest share the other half equally among the pool).

## Stage 3c: concept flyers (branch feat/idea-flyer-concepts, 2026-12-11)
**Concept flyer (new)** is the first mode of the flyer panel on each idea card; the AI art modes stay under **AI art (classic)**.
- **Facts form** (prefilled from the idea): title, date, start / end time, venue (the same picker, with a **Venue name / Full address** toggle; the address comes from the venue list), entertainers (the same people search, add new), optional tickets and dress code. Only these are printed, plus ONE short dress-up / socialize line (`CTAS` in `api/_lib/flyerConcept.js`, or a Grok line that passes the same rules: <= 40 chars, no digits, prices, offers or promises) and a few row labels (WHEN, TIME, WHERE, WITH, DRESS CODE, TICKETS).
- **Pitch 3 concepts** -> `POST /api/admin/ideas?action=concepts` (same function). Grok (`GROK_MODEL`, default grok-4.3) gets the facts as context plus mood tags (genres / themes / season / venue type, never printed) and the catalogues, and answers JSON parameters only: template, title effect, font set, palette (library key or two hex schemes), motif, CTA, checklist, optional textless background brief. Everything is validated; anything invalid, repeated or on the avoid list is replaced by the local concept engine (also used with no key or when Grok fails, `source: 'local'`). Each card has a small vector preview.
- **Make this flyer** -> `action=flyer` with `text: 'concept'`. Optional calm TEXTLESS background from Grok Imagine (`/v1/images/generations`, no references, only when the concept asks and "AI background art" is on; vector motif otherwise or on failure), vector templates (`api/_lib/flyerTemplates.js`: ballot, clothesline, versus split, riso, editorial; title effects 3D extrude, brush script, outline stamp, gold glitter and the house mix = the "flyer 1" favourite), deterministic proof (`proofCheck`: inside the canvas, >= 14 px, contrast 4.5 small / 3 large, every printed token traced to its fact field or the CTA / labels; a token failure stores nothing), optional Grok vision read-back of the title (one retry without the AI background). All three sizes (1080x1350, 1080x1920, 1080x1080) render from the same spec and are stored; the chosen size becomes the idea's flyer. The response includes the layout items (boxes + `anim.order`) for a later animated version.
- **No repeats:** the next pitch never uses the last 2 templates. History lives in `event_ideas.concept_history` via SQL `supabase/migrations/20270101000000_idea_concept_history.sql` (deploy copy `supabase/deploy/event-generation/idea_concept_history.sql`, check `check_idea_concept_history.sql`, undo `idea_concept_history_undo.sql`). **Not applied.** Until it runs the RPCs are missing and the page's own list (localStorage `he-idea-concepts:<id>`) is sent as `avoid` (`history: 'client'`), so merging the code first is safe. Independent of the flyer / publish SQL.
- Fonts: 15 more SIL OFL faces in `api/_lib/fonts` (licence files next to them); the folder is 3.1 MB. Render time about 0.4-1.2 s per size; a vector concept flyer is ~3-4 s in total plus storage.
- Previews: `docs/event-generation/screenshots/concept-v1/` (template x effect contact sheets for 4 fact sets, 3 sample concepts x 3 sizes, a mocked AI background variant, the UI flow).

### Round 8 (2026-12-11 night): theme kits, party layer, fun, 4 new templates
The user rejected the first samples ("not sweater or christmas themed", "not even party themed", "not sexy", "not fun"). Changes:
- **Theme kits** (`api/_lib/flyerThemes.js`): sweater (knit fill, fair-isle bands, pixel snowflake / reindeer, pompoms, stitched borders), christmas (ornaments, a few bold flat string lights, gift tags, candy stripe), sexy (black + red satin, lipstick kisses, heels, gold sparkle, script), caribbean (sound system, palms, flag stripes), carnival (feather headpiece, sequins), afro / amapiano (keys, shaker, log drum, geometric bands) and the always-on **party** kit (dancing crowd silhouette, DJ booth, disco ball, mic, bursts). `detectKits()` reads the title, themes, vibe, genres, dress code and venue name (never printed); add a kit = one regex + props. A concept MUST name at least one of its event's theme kits (`validateConcept` rejects it otherwise, for Grok and the local engine alike).
- **Angles**: each pitch is a theme angle and the template follows it (`ANGLES` in `flyerConcept.js`: "Ballot Box: Pick Your Side", "Satin vs Knit Showdown", "Ugly Sweater Dance-Off", "Amapiano Mixtape" ...). The local engine scores angles for the event (face-off, kits) with a little seeded jitter; the Grok prompt gets the kits, the face-off sides and the rule that the 3 angles differ.
- **Templates**, all re-art-directed with drop shadows, tape, die-cut stickers, halftone, grain, tilted / overlapping pieces, one big hero prop and the CTA as a sticker: ballot, clothesline (garments on pegs, string lights), versus (jagged split of two worlds + VS collision), riso (two-ink dance floor, misregistered title), editorial (sticker bomb), and new **ticket**, **polaroid**, **record**, **magazine**.
- **Title effects**: + knit (stitch fill), tinsel, satin; glitter is now gold flakes + gloss + star glints (no noise filter); house mix stays.
- Proof unchanged (fit, contrast, every printed token from the facts / CTA / labels); 2,976-combination offline sweep and 840 layouts in the test pass. Render ~0.8-1.5 s per size (big pattern fills were replaced by drawn halftone dots for speed).
- AI backgrounds (textless) only replace the ground of ballot / clothesline / polaroid; the other templates paint their own theme world.
- Previews: `screenshots/concept-v2/` (`samples-v2.jpg` = 3 pitches each for Sexy vs Ugly Sweater Partay, an amapiano night and a soca fete; `sheet-*.jpg` = the 3 sizes; `all9-*.jpg` = every template). All concepts there come from the local engine because the box's xAI key is rejected; no real Grok pitch has been run yet.

### Round 9 (2026-12-12): hybrid — art in a medium + our exact type layer
User feedback on round 8: "these are great but will they all have this cartoonish look? remember it can almost look like anything but convey the ideas we talked about."
- **Mediums** (`api/_lib/flyerArt.js`): photo shoot, cinematic still, 35mm flash film, painterly, 3D render, mixed-media collage, risograph, neon night, real-texture tablescape. Every concept picks one (`medium` in the concept JSON, the Grok prompt and the local engine); the 3 pitches always get 3 different mediums, the last 2 mediums used on the idea are avoided (concept history now keeps `medium`; the history migration is still repo-only and unapplied). There is no cartoon / vector default.
- **Art**: the background and hero imagery come from xAI Grok Imagine, prompted by `artPrompt()` from the medium look + the pitch's scene (`art.brief`, or a default scene per angle) + the theme kits as real-world scenes (satin / lipstick / heels for sexy, fair-isle knit / pompoms for sweater, ornaments / tinsel, sound system, log drum ..., party = disco ball, haze, dressed-up friends socialising out of focus; still-life mediums get party props instead of a crowd) + the face-off sides (left / right) + the frame's calm zones + the palette. Always: no text / letters / logos, calm and clean, not AI-looking, nothing unrelated, tasteful.
- **Type layer unchanged**: the title and every fact are still set by us (opentype -> SVG -> sharp) and pass `proofCheck()` (tokens from the inputs, fit, 14 px minimum, contrast). Title effects are nudged to suit the medium (glitter / satin / extrude over photos, knit on collage / tablescape / film ...).
- **Frames**: each of the 9 templates has an art frame (`ART.*` in `flyerTemplates.js`): magazine cover, versus split (two halves + VS collision), ballot card taped over the art, clothesline poster, polaroid print, ticket over the art, record sleeve, riso (art printed as two-ink duotone) and editorial. Type sits on scrims or solid panels so contrast is checked against the real colour behind it. Vector props only as one die-cut accent for collage / film / riso.
- **Fallback**: without art (no key, image error, timeout, art switched off, or the title read-back retry) the concept renders as its round-8 vector template.
- **Pitch previews** show the art frame over a soft palette wash (the real art is only generated for the picked concept, to keep it to one image call).
- Proof sweep over the art frames: every template x medium x effect x font set x format x 7 fact sets passes. Render (type layer + compositing) is ~0.7-1.5 s per size; the Imagine call adds its own time on the live site.
- Previews in `screenshots/concept-v3/` use **procedural STAND-IN backgrounds** (labelled on every image): the box's xAI key is rejected (`image_auth`), so no real Grok art exists yet. `prompts-*.md` lists the exact prompts the live site would send.

### Round 10 (2026-12-12): entertainer logos, photos and custom backgrounds
User feedback on round 9: "you're getting better. add in an ability to add in custom media, dj logos, pictures vs their name in text only."
- **Per act choice** (Names, logos & photos panel in the concept form): each lineup person, and the venue, prints as its **name** (type, as before), a **logo** or a **photo**. A picture is either the one saved on the profile (`people.image_url`, new `people.logo_url`, `venues.logo_url`, loaded by `?action=people_media`) or an upload (shrunk in the browser to ≤ 1600 px; SVG sent as-is). Plus **"Use my own photo / texture instead of AI art"**: replaces the Grok background (no image call), re-graded for each size.
- **Server** (`api/_lib/flyerMedia.js`, no new api/ entry file): PNG / JPEG / WebP / SVG only, 3 MB per picture, 4 MB per request. SVGs are **sanitised** (scripts, on* handlers, foreignObject, DOCTYPE / entities, external href / url() / @import removed) and **rasterised with sharp** — raw SVG is never stored. Saved pictures are fetched only over https from our own hosts (`refHosts`), no redirects. A picture that fails falls back to the text name with a warning; it never fails the flyer.
- **Logos**: a flat background (3 of 4 corners agree) is knocked out with a soft edge and trimmed; a logo with no clean background goes on a **plate**. The treatment is chosen from the **actual pixels under the slot** after the frame is rendered: as-is when ≥ 60 % of the logo's pixels reach 3:1 against them, a white / black **knockout** for one-colour logos, otherwise a light or dark plate; soft shadow from the logo's own alpha. Never stretched; minimum height `max(56 px, 4.2 % of the height)`.
- **Photos**: subject-aware crop (sharp attention strategy, keeps the face), then a medium grade — riso / neon duotone in the palette, painterly soften, cinematic teal-orange, film warmth — plus vignette and grain, and a medium frame: polaroid + tape (film / collage / tablescape), rim + shadow (photo / cinematic / 3D / painterly), ink offset (riso), glow ring circle (neon). **No background-removal cutout**: there is no free model small enough to run inside a Vercel function, so photos are framed instead.
- **Naming rule**: every act shown as a logo or photo still gets a small printed caption with their name; only when the admin ticks "Logo shows the name" is the caption dropped and the name kept as `alt` on a layout item. `proofCheck(..., { requireNames: true })` fails the flyer if any act or a venue would go unnamed. The fact tokens check is unchanged (captions are fact text).
- **Placement**: the 9 art frames each have a media strip (magazine left column, versus footer, ballot above the card, clothesline above the panel, polaroid under the print, ticket above the ticket, record under the title, riso inside the image, editorial right column); it is drawn on top and accent props that would sit under it are dropped. With media but no AI art, the frame sits on the palette wash; vector templates keep text names.
- **Saving back**: "Save to profile for next time" shows only when `admin_people_media` says this user can edit that person. The upload is stored once as a cleaned PNG at `u/<uid>/<stamp>-<rand>-logo|photo-<name>.png` in R2, then `set_person_media` / `set_venue_logo`. Only the entertainer (`people.auth_user_id`), a `person_managers` row or an admin may overwrite; anyone else's upload stays on that flyer only (`media.kept_on_flyer`). **Migration `supabase/migrations/20270102000000_people_media.sql` is repo-only and NOT applied** (copy + undo + check in `supabase/deploy/event-generation/people_media*.sql`, `check_people_media.sql`). Before it is applied, uploads work, saved pictures are not offered, and nothing is saved back.
- The original app (Replit) had user logo uploads (`user_logos`, entertainer / promoter / venue roles, own account only), avatars (`users.profileImageUrl`), a shared `brand_logos` library used to *recognise* logos when analysing flyers, and a flyer-creator page with logo / performer-photo pickers (remove background, neon / halftone filters, match palette) — but its generate endpoint never sent those files to the model, so they never reached a flyer. Round 10 actually composites them.
- Tests: `scripts/conceptMedia.test.mjs` (sanitiser, knockout / plate, treatments, grades, parsing caps, host allow-list, every frame x size with media proofed, save-back allowed / forbidden / SQL missing, people_media, UI helpers).
- Previews in `screenshots/concept-v4/`: **SAMPLE MEDIA** made up for the demo (illustrated figures, invented logos; no real photos) over procedural **STAND-IN art** (no xAI calls this round).
