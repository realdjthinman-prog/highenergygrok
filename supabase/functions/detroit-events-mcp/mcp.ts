/**
 * Public Detroit Events MCP server over Streamable HTTP (JSON-RPC 2.0, JSON responses, stateless, zero dependencies).
 * Dual-era: supports MCP 2026-07-28 (server/discover, _meta protocolVersion, resultType) and legacy clients
 * (2025-11-25, 2025-06-18, 2025-03-26: initialize, notifications/initialized, ping, tools/list, tools/call).
 */
import { DbError } from "./db.ts";
import { TOOLS, toolByName } from "./tools/index.ts";
import type { ToolContext } from "./tools/types.ts";
import { ToolInputError } from "./util.ts";

/** The function is missing SUPABASE_URL or SUPABASE_ANON_KEY. */
export class ConfigError extends Error {}

export const SERVER_INFO = {
  name: "detroit-events-mcp",
  title: "Detroit Public Events (High Energy)",
  version: "0.1.0",
};
export const MODERN_VERSIONS = ["2026-07-28"];
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"];
export const SUPPORTED_VERSIONS = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];
export const INSTRUCTIONS =
  "Public read-only Detroit nightlife & events discovery powered by High Energy Events (highenergy.app). " +
  "All dates and weekend ranges use America/Detroit local time. " +
  "Repeat printed price text verbatim; never invent prices, tier labels, or 'Free' when the event data does not explicitly state it.";

const CAPS = { tools: { listChanged: false } };
const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_SERVER = "io.modelcontextprotocol/serverInfo";
const LIST_TTL_MS = 3_600_000;

export type JsonRpcId = string | number | null;
export type RpcResponse = { jsonrpc: "2.0"; id: JsonRpcId; result?: unknown; error?: { code: number; message: string; data?: unknown } };

export const ERR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  unsupportedVersion: -32022,
};

const ok = (id: JsonRpcId, result: unknown): RpcResponse => ({ jsonrpc: "2.0", id, result });
const fail = (id: JsonRpcId, code: number, message: string, data?: unknown): RpcResponse => ({
  jsonrpc: "2.0",
  id,
  error: data === undefined ? { code, message } : { code, message, data },
});
const done = (r: Record<string, unknown>) => ({ ...r, resultType: "complete", _meta: { [META_SERVER]: SERVER_INFO } });

export function toolList() {
  return TOOLS.map((t) => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: t.inputSchema,
    annotations: t.annotations,
  }));
}

export async function handleMessage(msg: unknown, headerVersion: string | null, getCtx: () => ToolContext): Promise<RpcResponse | null> {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) return fail(null, ERR.invalidRequest, "Invalid Request");
  const m = msg as Record<string, unknown>;
  const hasId = "id" in m;
  const id = typeof m.id === "string" || typeof m.id === "number" ? m.id : null;
  if (m.jsonrpc !== "2.0" || typeof m.method !== "string") return hasId ? fail(id, ERR.invalidRequest, "Invalid Request") : null;
  const method = m.method;
  const params = m.params && typeof m.params === "object" && !Array.isArray(m.params) ? (m.params as Record<string, unknown>) : {};

  // Notifications (no id): accept and ignore (notifications/initialized, etc.)
  if (!hasId) return null;

  if (method !== "initialize") {
    const meta = params._meta as Record<string, unknown> | undefined;
    const requested = (typeof meta?.[META_VERSION] === "string" ? (meta[META_VERSION] as string) : null) ?? headerVersion;
    if (requested && !SUPPORTED_VERSIONS.includes(requested)) {
      return fail(id, ERR.unsupportedVersion, "Unsupported protocol version", { supported: SUPPORTED_VERSIONS, requested });
    }
  }

  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const protocolVersion = LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0];
      return ok(id, { protocolVersion, capabilities: CAPS, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
    }
    case "ping":
      return ok(id, {});
    case "server/discover":
      return ok(id, done({ supportedVersions: SUPPORTED_VERSIONS, capabilities: CAPS, instructions: INSTRUCTIONS, ttlMs: LIST_TTL_MS, cacheScope: "public" }));
    case "tools/list":
      return ok(id, done({ tools: toolList(), ttlMs: LIST_TTL_MS, cacheScope: "public" }));
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string") return fail(id, ERR.invalidParams, "tools/call needs a tool name");
      const tool = toolByName(name);
      if (!tool) return fail(id, ERR.invalidParams, `Unknown tool: ${name}`);
      try {
        const data = await tool.run(params.arguments, getCtx());
        return ok(id, done({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }], structuredContent: data, isError: false }));
      } catch (e) {
        const known = e instanceof ToolInputError || e instanceof DbError || e instanceof ConfigError;
        if (!known) console.error("detroit-events-mcp tool error", name, e instanceof Error ? e.message : String(e));
        const text = known ? (e as Error).message : "The tool failed unexpectedly. Try again.";
        return ok(id, done({ content: [{ type: "text", text }], isError: true }));
      }
    }
    default:
      return fail(id, ERR.methodNotFound, `Method not found: ${method}`);
  }
}
