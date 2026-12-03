# High Energy Events App

Simple React + Vite + Supabase starter.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Make sure your Supabase project has:
   - `events` table (with `ticket_pricing_tiers` JSONB column)
   - `tickets` and `ticket_slots` tables
   - Public Storage bucket named `flyers`

3. Run the app:
   ```bash
   npm run dev
   ```

4. Open http://localhost:5173

## Pages
- `/` — Event list
- `/create` — Upload flyer + set ticket tiers
- `/tickets` — My tickets (demo user)

## Flyer analysis: dates & timezones (`supabase/functions`)
- `supabase/functions/analyse-flyer` — Edge Function: one Grok vision call, then `_shared/dateTz.ts` infers missing years
  (weekday first, then nearest date with a 30-day grace) and resolves the venue timezone (geocode → offline tz lookup → US state → default).
- Secrets: `XAI_API_KEY` (required), `GROK_MODEL` (default `grok-4.3`), `GOOGLE_MAPS_API_KEY` (optional; otherwise Nominatim),
  `NOMINATIM_USER_AGENT` (recommended, e.g. `HighEnergyEvents/1.0 (you@example.com)`), `DEFAULT_TZ` (default `America/New_York`).
- Migration `supabase/migrations/20261202220000_event_date_tz.sql` must be applied **before** deploying the frontend (the insert now writes
  `raw_date_text`, `event_tz`, `starts_at`, `ends_at`, `needs_review`).
- Tests: `cd supabase/functions && deno test -A` (Deno 2.x).
