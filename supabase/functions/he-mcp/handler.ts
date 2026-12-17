/**
 * he-mcp: read-only High Energy Admin/Promoter MCP server (Streamable HTTP, JSON-RPC 2.0, JSON responses).
 *
 * Deployed with verify_jwt = false (`supabase functions deploy he-mcp --no-verify-jwt`): the gateway's JWT check is off because
 * this function enforces its own bearer token (HE_MCP_TOKEN). It fails closed: no token configured -> 503 for everyone.
 *
 * Env (Supabase function secrets):
 *   HE_MCP_TOKEN                             required, at least 32 characters (e.g. openssl rand -hex 32)
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY  set by Supabase; used only after the bearer token passed, GET reads only
 */
import { checkAuth } from "./auth.ts";
import { createDb } from "./db.ts";
import { ConfigError, ERR, handleMessage } from "./mcp.ts";
import type { ToolContext } from "./tools/types.ts";

export type Deps = { fetch: typeof fetch; env: (k: string) => string | undefined; now?: () => Date };

const MAX_BODY = 64 * 1024;
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra } });

export function createHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return json({ error: "Method not allowed. Send MCP JSON-RPC with POST." }, 405, { Allow: "POST" });

    const auth = await checkAuth(req.headers.get("authorization"), deps.env("HE_MCP_TOKEN"));
    if (!auth.ok) {
      return json({ error: auth.error }, auth.status, auth.status === 401 ? { "WWW-Authenticate": 'Bearer realm="he-mcp"' } : {});
    }

    const text = await req.text();
    if (text.length > MAX_BODY) return json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "Request too large" } }, 413);
    let msg: unknown;
    try {
      msg = JSON.parse(text);
    } catch {
      return json({ jsonrpc: "2.0", id: null, error: { code: ERR.parse, message: "Parse error" } }, 400);
    }
    if (Array.isArray(msg)) return json({ jsonrpc: "2.0", id: null, error: { code: ERR.invalidRequest, message: "Batch requests are not supported" } }, 400);

    let ctx: ToolContext | null = null;
    const getCtx = (): ToolContext => {
      if (ctx) return ctx;
      const url = deps.env("SUPABASE_URL");
      const key = deps.env("SUPABASE_SERVICE_ROLE_KEY");
      if (!url || !key) throw new ConfigError("he-mcp is missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
      ctx = { db: createDb(deps.fetch, url, key), now: deps.now ? deps.now() : new Date() };
      return ctx;
    };

    const res = await handleMessage(msg, req.headers.get("mcp-protocol-version"), getCtx);
    if (!res) return new Response(null, { status: 202 });
    const status = res.error?.code === ERR.unsupportedVersion || res.error?.code === ERR.invalidRequest ? 400 : 200;
    return json(res, status);
  };
}
