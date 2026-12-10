/**
 * flyerCache.ts — the flyer-read cache (migration 20261230000000_flyer_analysis_cache.sql).
 *
 * Why: one Grok vision read costs money. When the same file is sent again (a save failed and the user uploads it again, a
 * double click, the same flyer posted for a second date, an owner re-reading an unchanged flyer) the stored RAW model answer
 * is reused and the AI is not called.
 *
 * Key      sha256 of the exact bytes we would send to the model (requestFingerprint). A plain image is hashed over its decoded
 *          bytes, which is the same sha256 the app already stores in events.flyer_hash for that file. Several frames (video / animated
 *          flyer) are hashed as one request. The server computes the key itself from the payload; a client-supplied hash is never
 *          trusted (it could poison the cache for other users).
 * Version  promptVersion(model): a short hash of the full request the model gets (model, system prompt, JSON schema, user-prompt
 *          template). Any prompt / schema / model change gives a new version, so old rows are ignored (a miss) with nobody having to
 *          remember to bump a number. Rows are replaced on the next paid read.
 * Stored   the raw structured model output (flyer JSON incl. its `moderation` block), NOT the final response. Name matching,
 *          roster canonicalisation, date / timezone work and the match_entities call are cheap and depend on data that changes
 *          (people roster, venues, "today"), so they re-run on every hit with current data. A hit therefore costs no AI call but
 *          is never staler than a fresh read, except for the model's own wording.
 * Only     valid answers: every key of the response schema present, not moderation "high" (a blocked read is never reused; it must be
 *          able to be re-read, and strikes are recorded per read anyway).
 * Never    fails a request: any cache error is a miss and the normal read happens.
 */
import { ANALYSE_FLYER_JSON_SCHEMA, buildGrokRequestBody } from "./analyse-flyer-prompt.ts";

export const DEFAULT_TTL_DAYS = 30;

// deno-lint-ignore no-explicit-any
type Flyer = Record<string, any>;
type CacheDeps = { fetch: typeof fetch; env: (n: string) => string | undefined };

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return hex(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** Bytes of a `data:<mime>;base64,<payload>` URL, or null when it is not one. */
function dataUrlBytes(url: string): Uint8Array | null {
  const m = /^data:[^,]*;base64,(.*)$/s.exec(url);
  if (!m) return null;
  try {
    const bin = atob(m[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * Cache key for a parsed request. One image -> sha256 of its decoded bytes (== the file's own sha256 for an image sent as-is).
 * 2+ frames -> sha256 of "frames:v1:<mediaKind>:<sha of each frame>" (order matters). Always 64 hex chars.
 */
export async function requestFingerprint(imageUrls: string[], mediaKind: string): Promise<string> {
  const each = await Promise.all(imageUrls.map((u) => sha256Hex(dataUrlBytes(u) ?? u)));
  if (each.length === 1) return each[0];
  return sha256Hex(`frames:v1:${mediaKind}:${each.join(",")}`);
}

const versions = new Map<string, string>();
/** Short hash of everything about the model request except the image and the (changing) roster hint. */
export async function promptVersion(model: string): Promise<string> {
  let v = versions.get(model);
  if (!v) {
    const one = buildGrokRequestBody({ imageUrls: ["x"], model });
    const many = buildGrokRequestBody({ imageUrls: ["x", "x"], model });
    v = (await sha256Hex(JSON.stringify([one, many]))).slice(0, 16);
    versions.set(model, v);
  }
  return v;
}

/** A raw model answer worth reusing: an object with every key the response schema requires, a moderation block, and not "high". */
export function isCacheableAnalysis(flyer: unknown, moderationLevel: string): boolean {
  if (!flyer || typeof flyer !== "object" || Array.isArray(flyer)) return false;
  if (moderationLevel === "high") return false;
  const f = flyer as Flyer;
  for (const k of ANALYSE_FLYER_JSON_SCHEMA.required as readonly string[]) if (!(k in f)) return false;
  return !!f.moderation && typeof f.moderation === "object" && !!f.date_info && typeof f.date_info === "object";
}

export function cacheTtlDays(env: (n: string) => string | undefined): number {
  const n = Number(env("FLYER_CACHE_TTL_DAYS"));
  return Number.isFinite(n) && n >= 1 && n <= 365 ? Math.floor(n) : DEFAULT_TTL_DAYS;
}

/** Off when FLYER_CACHE=off, or when the service role is not configured (local tests). */
export function cacheEnabled(env: (n: string) => string | undefined): boolean {
  if ((env("FLYER_CACHE") ?? "").toLowerCase() === "off") return false;
  return !!(env("SUPABASE_URL") && env("SUPABASE_SERVICE_ROLE_KEY"));
}

async function rpc(deps: CacheDeps, fn: string, args: Record<string, unknown>, ms: number): Promise<unknown> {
  const url = (deps.env("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const key = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  const res = await deps.fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(ms),
  });
  if (!res.ok) throw new Error(`rpc_${res.status}`);
  return await res.json();
}

export interface CacheHit { analysis: Flyer; cached_at: string | null; hits: number }

/** he_flyer_cache_get: the stored raw answer (and count the hit), or null. Never throws. */
export async function cacheGet(deps: CacheDeps, a: { sha256: string; promptVersion: string }): Promise<CacheHit | null> {
  try {
    const out = await rpc(deps, "he_flyer_cache_get", { p_sha256: a.sha256, p_prompt_version: a.promptVersion, p_ttl_days: cacheTtlDays(deps.env) }, 4_000) as Flyer | null;
    if (!out || typeof out !== "object" || !out.analysis) return null;
    // a row that no longer validates (schema grew) is a miss; it is replaced by the paid read
    if (!isCacheableAnalysis(out.analysis, "none")) return null;
    return { analysis: out.analysis, cached_at: typeof out.created_at === "string" ? out.created_at : null, hits: Number(out.hits) || 0 };
  } catch (e) {
    console.warn("flyer cache get failed:", (e as Error).message);
    return null;
  }
}

/** he_flyer_cache_put: store (replace) the raw answer; also drops expired rows. Never throws. */
export async function cachePut(
  deps: CacheDeps,
  a: { sha256: string; analysis: Flyer; promptVersion: string; model: string; userId: string | null },
): Promise<boolean> {
  try {
    await rpc(deps, "he_flyer_cache_put", {
      p_sha256: a.sha256, p_analysis: a.analysis, p_prompt_version: a.promptVersion, p_model: a.model, p_user: a.userId, p_ttl_days: cacheTtlDays(deps.env),
    }, 5_000);
    return true;
  } catch (e) {
    console.warn("flyer cache put failed:", (e as Error).message);
    return false;
  }
}
