# detroit-events-mcp

Public, unauthenticated, read-only **Detroit Public Events** MCP server for [highenergy.app](https://highenergy.app).
Runs as a Supabase Edge Function over Streamable HTTP (JSON-RPC 2.0, JSON responses, zero external dependencies) and supports both MCP `2026-07-28` (`server/discover`, `_meta`, `resultType`) and legacy clients (`2025-11-25`, `2025-06-18`, `2025-03-26`).

## Public Endpoint

```
https://amcigukirevotwxzjlxq.supabase.co/functions/v1/detroit-events-mcp
```

No API key or bearer token is required. CORS is enabled (`Access-Control-Allow-Origin: *`, `OPTIONS -> 204`, `GET -> 405`), with a best-effort per-IP in-memory rate limit (60 requests/min -> HTTP `429`).

## Zero-Auth Client Config (`.mcp.json`)

Works in **Cursor**, **Claude**, **Grok Bot**, or any Streamable HTTP MCP client:

```json
{
  "mcpServers": {
    "detroit-events": {
      "type": "http",
      "url": "https://amcigukirevotwxzjlxq.supabase.co/functions/v1/detroit-events-mcp"
    }
  }
}
```

## Tools

| Tool | Description |
| --- | --- |
| `search_events` | Search upcoming public Detroit events by `query` (title, venue, address, entertainers, description), `genre`, `date_from` / `date_to` (`YYYY-MM-DD`, `America/Detroit`), `free_only` (explicit printed free wording only), and `limit` (default 15, max 30). |
| `this_weekend` | Upcoming public events for the current/next Detroit weekend (Thu–Sun in `America/Detroit`: Mon–Wed returns upcoming Thu–Sun; Thu–Sun returns today through Sun), plus a clean shareable summary. |
| `get_event` | Full public details for a single published event UUID, including official `https://highenergy.app/e/<id>` link and `https://highenergy.app/reserve/<id>` (only when RSVPs or ticket sales are enabled). Returns `isError: true` not-found for unpublished or missing events. |
| `browse_lineup_and_venues` | Deduplicated upcoming public `genres`, `venues`, and `entertainers` with event counts for discovery before filtering. |

## Security & Public-Data Guarantees

- **Uses `SUPABASE_ANON_KEY` (never `SUPABASE_SERVICE_ROLE_KEY`):** Database-level RLS (`he_events_read_anon`: `moderation_status = 'approved' and not coalesce(is_hidden, false)`) and column-level `anon` grants enforce public visibility at the database layer as defense in depth.
- **Strict public field allow-list:** Every PostgREST query uses an explicit safe column list and every response is projected through a strict allow-list. Private/internal fields (`owner_id`, `user_id`, `rsvp_capacity`, seat/claim counts, `ticket_passes`, `share_touches`, emails, phones, Stripe payout accounts) are never selected or returned.
- **Public feed parity:** Unpublished, hidden, discontinued/archived, removed, pending/rejected, and stale cancelled (>48h) events are filtered both in SQL/PostgREST and in code.
- **Exact-flyer price rules:** Printed price text and tiers are copied verbatim. Never outputs "Free" unless the event's own printed price text or tier explicitly says free / no cover / complimentary.

## Local Tests

```bash
node supabase/functions/detroit-events-mcp/handler_test.ts
cd supabase/functions && deno test -A detroit-events-mcp/
cd supabase/functions && deno check detroit-events-mcp/index.ts detroit-events-mcp/handler_test.ts
cd supabase/functions && deno lint detroit-events-mcp/
```

## Deploy Steps (Supabase)

No custom secrets are needed (`SUPABASE_URL` and `SUPABASE_ANON_KEY` are injected automatically by Supabase).

```bash
supabase functions deploy detroit-events-mcp --no-verify-jwt --project-ref amcigukirevotwxzjlxq
```

Quick smoke check after deploy:

```bash
curl -sS -X POST https://amcigukirevotwxzjlxq.supabase.co/functions/v1/detroit-events-mcp \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```
