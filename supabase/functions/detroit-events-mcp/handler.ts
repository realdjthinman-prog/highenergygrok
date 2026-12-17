/**
 * detroit-events-mcp: public, unauthenticated, read-only Detroit Events MCP server.
 *
 * Deployed with verify_jwt = false (`supabase functions deploy detroit-events-mcp --no-verify-jwt`).
 * Uses SUPABASE_ANON_KEY (never SUPABASE_SERVICE_ROLE_KEY) so Postgres RLS (he_events_read_anon)
 * and column-level grants enforce public-only visibility at the database layer.
 *
 * Env (injected automatically by Supabase):
 *   SUPABASE_URL, SUPABASE_ANON_KEY
 */
import { createDb } from "./db.ts";
import { ConfigError, ERR, handleMessage } from "./mcp.ts";
import { clientIp, createRateLimiter } from "./rateLimit.ts";
import type { RateLimitConfig } from "./rateLimit.ts";
import type { ToolContext } from "./tools/types.ts";

export type Deps = {
  fetch: typeof fetch;
  env: (k: string) => string | undefined;
  now?: () => Date;
  rateLimit?: RateLimitConfig;
};

const MAX_BODY = 64 * 1024;

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version",
  "Access-Control-Max-Age": "86400",
};

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS_HEADERS, ...extra },
  });

export function createHandler(deps: Deps) {
  const checkLimit = createRateLimiter(deps.rateLimit ?? { limit: 60, windowMs: 60_000 });

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (req.method !== "POST") {
      return json({ error: "Method not allowed. Send MCP JSON-RPC with POST." }, 405, { Allow: "POST, OPTIONS" });
    }

    const nowDate = deps.now ? deps.now() : new Date();
    const rl = checkLimit(clientIp(req), nowDate.getTime());
    const rlHeaders: Record<string, string> = {
      "X-RateLimit-Limit": String(rl.limit),
      "X-RateLimit-Remaining": String(rl.remaining),
    };
    if (!rl.ok) {
      return json(
        { error: "Rate limit exceeded. Please try again shortly." },
        429,
        { ...rlHeaders, "Retry-After": String(rl.retryAfterSec) },
      );
    }

    const text = await req.text();
    if (text.length > MAX_BODY) {
      return json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "Request too large" } }, 413, rlHeaders);
    }
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Parse error" } }, 400, rlHeaders);
    }
    if (Array.isArray(msg)) {
      return json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "Batch requests are not supported" } }, 400, rlHeaders);
    }

    let ctx: ToolContext | null = null;
    const getCtx = (): ToolContext => {
      if (ctx) return ctx;
      const url = deps.env("SUPABASE_URL");
      const anonKey = deps.env("SUPABASE_ANON_KEY");
      if (!url || !anonKey) throw new ConfigError("detroit-events-mcp is missing SUPABASE_URL / SUPABASE_ANON_KEY");
      ctx = { db: createDb(deps.fetch, url, anonKey), now: nowDate };
      return ctx;
    };

    const res = await handleMessage(msg, req.headers.get("mcp-protocol-version"), getCtx);
    if (!res) return new Response(null, { status: 202, headers: { ...CORS_HEADERS, ...rlHeaders } });
    const status = res.error?.code === ERR.unsupportedVersion || res.error?.code === ERR.invalidRequest ? 400 : 200;
    return json(res, status, rlHeaders);
  };
}
