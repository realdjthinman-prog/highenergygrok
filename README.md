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
