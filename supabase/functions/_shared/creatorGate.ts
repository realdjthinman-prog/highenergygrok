/**
 * creatorGate.ts — who may use analyse-flyer (migration 20261217000000_role_gated_create.sql).
 *
 * Only admins and users with an approved promoter / venue role may create events, so only they may have a flyer read
 * (each read is a paid Grok call). The one exception: re-reading the flyer of an event you can manage (owner / admin),
 * which sends `event_id` in the body (OwnerMedia's "Re-read flyer").
 *
 * Asks the database as the caller: POST {SUPABASE_URL}/rest/v1/rpc/he_may_analyse {p_event_id} with the caller's JWT.
 *   null                        allowed (go on)
 *   401 {code: "sign_in"}       no token, the anon key, or a token PostgREST refuses (expired / bad)
 *   403 {code: "he_cannot_create"}   signed in, but not an admin / promoter / venue (and not managing that event)
 *   503 {code: "gate_unavailable"}   SUPABASE_URL / SUPABASE_ANON_KEY missing or the check failed (fails closed)
 * Env: ANALYSE_GATE=off switches the check off (emergency / local tests only). SUPABASE_URL and SUPABASE_ANON_KEY are set
 * automatically on Supabase.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface GateDeps {
  fetch: typeof fetch;
  env: (name: string) => string | undefined;
}
export type GateResult = null | { status: number; body: { error: string; code: string } };

export function bearerToken(req: Request): string {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "");
  return m ? m[1].trim() : "";
}

// deno-lint-ignore no-explicit-any
export async function checkCreator(req: Request, body: any, deps: GateDeps): Promise<GateResult> {
  if ((deps.env("ANALYSE_GATE") ?? "").toLowerCase() === "off") return null;
  const url = (deps.env("SUPABASE_URL") ?? "").replace(/\/+$/, "");
  const anon = deps.env("SUPABASE_ANON_KEY") ?? "";
  if (!url || !anon) return { status: 503, body: { error: "Posting access can't be checked right now", code: "gate_unavailable" } };
  const token = bearerToken(req);
  if (!token || token === anon) return { status: 401, body: { error: "Sign in to read a flyer", code: "sign_in" } };
  const eventId = typeof body?.event_id === "string" && UUID.test(body.event_id) ? body.event_id : null;
  let res: Response;
  try {
    res = await deps.fetch(`${url}/rest/v1/rpc/he_may_analyse`, {
      method: "POST",
      headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_event_id: eventId }),
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    return { status: 503, body: { error: "Posting access can't be checked right now", code: "gate_unavailable" } };
  }
  if (res.status === 401 || res.status === 403) return { status: 401, body: { error: "Sign in to read a flyer", code: "sign_in" } };
  if (!res.ok) return { status: 503, body: { error: "Posting access can't be checked right now", code: "gate_unavailable" } };
  const ok = await res.json().catch(() => null);
  if (ok === true) return null;
  return {
    status: 403,
    body: { error: "Only admins and approved promoters or venues can post events. Ask for access from your profile.", code: "he_cannot_create" },
  };
}
