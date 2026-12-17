# he-mcp: High Energy Admin/Promoter MCP server (v1, read-only)

A remote [MCP](https://modelcontextprotocol.io) server on a Supabase Edge Function. Any MCP client (Grok Bot, Cursor, Claude, ChatGPT,
the MCP Inspector) can connect with a bearer token and read live High Energy data. Nothing here writes to the database.

| Tool | What it returns |
| --- | --- |
| `list_events` | Upcoming events (Detroit dates), soonest first: id, title, date/times, venue, address, RSVP cap, flyer, `https://highenergy.app/e/<id>`, live seat count, spots left, open pass links. `include_past`, `limit` (≤ 50), `search` (title). |
| `get_event_stats` | One event (`event_id`): active seats vs cap, check-ins, seats by status and tier, money collected (cents), pass link totals, share-link touches by source/medium. |
| `list_pass_links` | Pass links (`highenergy.app/<name>` or `/p/<token>`): kind, status, price, spots, claimed, left, expiry. Open + paused by default; `include_closed`, `event_id`. |
| `weekend_roundup` | Public events for the next `days` (default 7, max 30, today included) as items + a ready-to-share text. Prices are copied as stored; no price when none is printed, and never a made-up "Free". |

Counts only: no guest names, emails, phone numbers or holder ids are returned.

## Protocol
- Streamable HTTP, `POST` only, JSON responses (no SSE stream, no sessions). `GET` returns 405.
- Works with legacy clients (`initialize` / `notifications/initialized` / `ping`, versions 2025-03-26 … 2025-11-25) and with
  2026-07-28 clients (per-request `_meta` version, `server/discover`, `resultType`). Unsupported versions get error -32022.
- Methods: `initialize`, `ping`, `server/discover`, `tools/list`, `tools/call`. Batches are rejected.

## Auth (fails closed)
- Every request needs `Authorization: Bearer <HE_MCP_TOKEN>`. Compared in constant time (SHA-256 of both sides).
- `HE_MCP_TOKEN` missing, empty or shorter than 32 characters → **503 for everyone**. Wrong or missing header → 401.
- `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` (set by Supabase automatically) are used only after the token passed, for GET reads.
- The Supabase gateway's JWT check is turned off for this function (`--no-verify-jwt`) because the function checks its own token.
  This repo has no `supabase/config.toml`; follow-alerts is deployed the same way.

## Deploy (needs the owner's OK; nothing is deployed yet)
Supabase CLI v3 asks before any hosted change (answer **y**), or pass `--yes`.

1. Make a token and keep it in a file, not your shell history:
   ```bash
   printf 'HE_MCP_TOKEN=%s\n' "$(openssl rand -hex 32)" > /tmp/he-mcp.env
   ```
   Expected: `/tmp/he-mcp.env` holds one line, `HE_MCP_TOKEN=` + 64 hex characters.
2. Store it as a function secret:
   ```bash
   supabase secrets set --env-file /tmp/he-mcp.env --project-ref amcigukirevotwxzjlxq
   ```
   Expected: "Finished supabase secrets set." (`supabase secrets list --project-ref amcigukirevotwxzjlxq` shows `HE_MCP_TOKEN` with a digest).
   Dashboard alternative: Edge Functions → Secrets → add `HE_MCP_TOKEN`.
3. Deploy from the repo root:
   ```bash
   supabase functions deploy he-mcp --no-verify-jwt --project-ref amcigukirevotwxzjlxq
   ```
   Expected: "Deployed Functions on project amcigukirevotwxzjlxq: he-mcp".
4. Check it (replace `$TOKEN` with the value from step 1):
   ```bash
   curl -s -X POST https://amcigukirevotwxzjlxq.supabase.co/functions/v1/he-mcp \
     -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
   ```
   Expected: JSON listing `list_events`, `get_event_stats`, `list_pass_links`, `weekend_roundup`. Without the header: HTTP 401.
5. Delete `/tmp/he-mcp.env` after you've saved the token in your password manager / the MCP client.

Rotate: repeat steps 1–2 with a new token (no redeploy needed), then update every client. Off switch: unset the secret
(`supabase secrets unset HE_MCP_TOKEN --project-ref amcigukirevotwxzjlxq`) and the function answers 503 to everyone; or delete the function.

## Endpoint and connecting a client
- URL: `https://amcigukirevotwxzjlxq.supabase.co/functions/v1/he-mcp`
- Transport: Streamable HTTP. Header: `Authorization: Bearer <HE_MCP_TOKEN>`.
- Example client config (`.mcp.json` / Cursor `mcp.json`):
  ```json
  {
    "mcpServers": {
      "high-energy": {
        "url": "https://amcigukirevotwxzjlxq.supabase.co/functions/v1/he-mcp",
        "headers": { "Authorization": "Bearer ${env:HE_MCP_TOKEN}" }
      }
    }
  }
  ```
- MCP Inspector: `npx @modelcontextprotocol/inspector`, transport "Streamable HTTP", the URL above, and an `Authorization` header.

## Tests
- `npm test` runs `node supabase/functions/he-mcp/handler_test.ts` (Node 22.18+ runs the TypeScript directly).
- `cd supabase/functions && deno test -A he-mcp/` runs the same file under Deno (the repo's Edge Function convention).
- No network: Supabase is mocked at the `fetch` level, and each test asserts the reads are GET-only.

## Adding v2 write tools
Add a `Tool` in `tools/` (with `annotations.readOnlyHint: false`) and list it in `tools/index.ts`. `db.ts` is GET-only on
purpose; write tools should call the existing database functions (e.g. `tkt_pass_create`) through a separate, explicit RPC helper.

## Schema notes
- `events` has no `city` column; `venue_address` is returned instead. The cap is `events.rsvp_capacity` (returned as `rsvp_cap`).
- "Active" seats follow `public.tkt_live`: reserved/paid/free/comp, or pending/issued with a hold that hasn't run out.
- A pass claim follows the pass stats rule: a holder plus paid/comp/free, or a pending checkout still on hold.
- Event dates are the stored calendar date (first 10 characters of `event_date`), compared with today's date in Detroit, as the feed does.
- Count queries read up to 1000 rows (PostgREST page); a `truncated` / `counts_truncated` flag shows when that cap was hit.
