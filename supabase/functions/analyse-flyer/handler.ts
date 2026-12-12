/**
 * analyse-flyer request handler (kept separate from index.ts so it can be tested with mocks).
 *
 * POST { imageBase64, mimeType }  ->  one xAI Grok vision call (structured JSON output)
 * POST { images: [{ imageBase64, mimeType }, ...], mediaKind }  -> same, for 2-8 frames of ONE promo video / animated
 *   flyer (the browser extracts the frames). The text is merged across frames; a clip with no event info comes back
 *   with `no_event_info: true` and low confidence so the form is filled in by hand.
 *   -> processDateInfo() (year inference + venue timezone + UTC instants) -> JSON for the React form.
 *
 * Env vars:
 *   XAI_API_KEY (or GROK_API_KEY)   required
 *   GROK_MODEL                      optional, default "grok-4.3"
 *   GOOGLE_MAPS_API_KEY             optional; if set Google Geocoding is used, otherwise Nominatim
 *   NOMINATIM_USER_AGENT            optional; set to "AppName/1.0 (contact@email)" per Nominatim policy
 *   DEFAULT_TZ                      optional, default "America/New_York"
 *   ORGANIZER_AUTOFILL_MIN          optional, default 0.7; organizers/entertainers read from text or logos below this confidence
 *                                   are returned as `suggestions` for the user to confirm instead of being filled in
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set automatically by Supabase; used for the match_entities RPC and the
 *                                   known-names roster (people table) given to the model as a spelling/identity aid
 *   SUPABASE_ANON_KEY               set automatically by Supabase; used for the posting-access check (he_may_analyse)
 *   ANALYSE_GATE                    optional; "off" skips the posting-access check (emergency / local tests only)
 *   FLYER_CACHE                     optional; "off" turns the flyer-read cache off (default on when the service role is configured)
 *   FLYER_CACHE_TTL_DAYS            optional, default 30 (1..365); how long a stored read can be reused
 *
 * Access (role-gated create, _shared/creatorGate.ts): admins and approved promoters / venues only, or the manager of
 * `event_id` when re-reading that event's flyer. 401 {code: sign_in} / 403 {code: he_cannot_create} / 503 {code: gate_unavailable},
 * checked before any Grok call.
 *
 * After the AI call the venue and people are matched against the database (match_entities RPC). The response keeps
 * every existing field and adds `matches` ({venue, people[]}, each with decision / candidates / reason) and `match_error`.
 *
 * Content check (_shared/moderation.ts, migration 20261222000000_content_flags.sql): the same Grok call returns `moderation`.
 * The read is recorded for the caller (he_record_flyer_read, service role; skipped when ANALYSE_GATE=off) and the response adds
 *   moderation: {level: none|low|high, flagged: [{category, severity, reason}], read_id, strikes, suspended}
 * The app sends read_id back to submit_flyer, which refuses high and publishes low hidden for review.
 * A high read answers {blocked: true, moderation} only: no event details, no geocoding or matching.
 *
 * Read cache (_shared/flyerCache.ts, migration 20261230000000_flyer_analysis_cache.sql): the raw model answer is stored by the sha256
 * of the exact image bytes + a prompt/model version. The same file again = no Grok call: the stored answer goes through the SAME
 * post-processing (moderation record, roster canonicalisation, dates / timezone, matching) and the response adds
 *   cached: true|false, cached_at (hits only)
 * Body `force_refresh: true` skips the lookup (the new answer replaces the stored one). Cache failures are always a miss.
 */
import { buildGrokRequestBody } from "../_shared/analyse-flyer-prompt.ts";
import { type Geocoder, googleGeocoder, nominatimGeocoder, processDateInfo, type TzCache } from "../_shared/dateTz.ts";
import { buildAnalyseResponse } from "../_shared/flyerResponse.ts";
import { matchEntities } from "../_shared/matchEntities.ts";
import { parseAnalyseRequest } from "../_shared/analyseRequest.ts";
import { bearerToken, checkCreator } from "../_shared/creatorGate.ts";
import { jwtSub, normalizeModeration, recordFlyerRead } from "../_shared/moderation.ts";
import { autofillMin, loadRoster, peopleFromFlyer, type Roster } from "../_shared/organizerMarks.ts";
import { cacheEnabled, cacheGet, cachePut, isCacheableAnalysis, promptVersion, requestFingerprint } from "../_shared/flyerCache.ts";

export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export interface Deps {
  fetch: typeof fetch;
  env: (name: string) => string | undefined;
  now: () => Date;
  /** Optional venue -> tz cache (e.g. backed by the venue_tz_cache table). Not wired by default. */
  cache?: TzCache;
  /** Override the geocoder (tests). */
  geocoder?: Geocoder;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } });

/** Google if GOOGLE_MAPS_API_KEY is set, else Nominatim. */
export function pickGeocoder(deps: Pick<Deps, "fetch" | "env">): Geocoder {
  const key = deps.env("GOOGLE_MAPS_API_KEY");
  if (key) return googleGeocoder({ apiKey: key, fetch: deps.fetch });
  return nominatimGeocoder({
    userAgent: deps.env("NOMINATIM_USER_AGENT") ?? "HighEnergyEvents/1.0 (analyse-flyer edge function)",
    fetch: deps.fetch,
  });
}

// Known-names roster (people table), cached per warm instance so a flyer upload does not pay for it every time.
let rosterCache: { at: number; roster: Roster | null } | null = null;
const ROSTER_TTL_MS = 10 * 60_000;
export function clearRosterCache() { rosterCache = null; }
async function cachedRoster(deps: Pick<Deps, "fetch" | "env" | "now">): Promise<Roster | null> {
  const t = deps.now().getTime();
  if (rosterCache && t - rosterCache.at < ROSTER_TTL_MS) return rosterCache.roster;
  const roster = await loadRoster(deps);
  if (roster) rosterCache = { at: t, roster };
  return roster;
}

// ---- Grok failure reasons (shown to the user as a short, specific message) --------------------------------------
// grok_auth: xAI refused the key (401, or 403 without a billing reason). grok_quota: out of credits / billing / spending
// limit (402, or 403 / 429 whose body says so). grok_rate_limit: other 429s. grok_unavailable: xAI 5xx, network, timeout.
export type GrokFailureCode = "grok_auth" | "grok_quota" | "grok_rate_limit" | "grok_unavailable";
const QUOTA_WORDS = /credit|billing|quota|spending[ _-]?limit|insufficient[ _-]?(funds|balance)|payment|balance/i;

export function classifyGrokFailure(status: number, body = ""): GrokFailureCode {
  const quota = QUOTA_WORDS.test(body || "");
  if (status === 402) return "grok_quota";
  if (status === 401) return "grok_auth";
  if (status === 403) return quota ? "grok_quota" : "grok_auth";
  if (status === 429) return quota ? "grok_quota" : "grok_rate_limit";
  return "grok_unavailable";
}

/** Text safe for logs and error bodies: key-like strings removed, cut to `max` chars. */
export function redactForLog(text: unknown, max = 300): string {
  return String(text ?? "")
    .replace(/Bearer\s+[^\s"',}]+/gi, "Bearer [redacted]")
    .replace(/\b(xai|sk|xox[abp]?|ghp|gho)-[A-Za-z0-9_\-]{6,}/gi, "[redacted]")
    .replace(/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-.]+/g, "[redacted]")
    .replace(/((?:api[_-]?key|token|secret|authorization)["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/\b[A-Za-z0-9_\-]{40,}\b/g, "[redacted]")
    .slice(0, max);
}

export function createHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const apiKey = deps.env("XAI_API_KEY") ?? deps.env("GROK_API_KEY");
    if (!apiKey) return json({ error: "Server misconfigured: XAI_API_KEY is not set" }, 500);

    // deno-lint-ignore no-explicit-any
    let body: any;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    const denied = await checkCreator(req, body, deps);
    if (denied) return json(denied.body, denied.status);
    const parsed = parseAnalyseRequest(body);
    if (!parsed.ok) return json({ error: parsed.error }, parsed.status);
    const { imageUrls, mediaKind } = parsed.value;

    const roster = await cachedRoster(deps);

    // ---- read cache: same bytes + same prompt/model version = reuse the stored raw answer, no Grok call ----
    const model = deps.env("GROK_MODEL") ?? "grok-4.3";
    const useCache = cacheEnabled(deps.env);
    const sha256 = useCache ? await requestFingerprint(imageUrls, mediaKind) : "";
    const version = useCache ? await promptVersion(model) : "";
    let flyer;
    let cached: { at: string | null } | null = null;
    if (useCache && body?.force_refresh !== true) {
      const hit = await cacheGet(deps, { sha256, promptVersion: version });
      if (hit) { flyer = hit.analysis; cached = { at: hit.cached_at }; }
    }

    // ---- single Grok vision call (a miss) ----
    let cachePutDone: Promise<unknown> = Promise.resolve();
    if (!cached) {
      try {
        const res = await deps.fetch("https://api.x.ai/v1/chat/completions", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify(buildGrokRequestBody({ imageUrls, model, hints: { knownNames: roster?.list } })),
          signal: AbortSignal.timeout(imageUrls.length > 1 ? 120_000 : 90_000),
        });
        const text = await res.text();
        if (!res.ok) {
          const code = classifyGrokFailure(res.status, text);
          console.error(`analyse-flyer: Grok API ${res.status} -> ${code}: ${redactForLog(text)}`);
          return json({ error: `Grok API error ${res.status}: ${redactForLog(text, 500)}`, code }, 502);
        }
        const content = JSON.parse(text)?.choices?.[0]?.message?.content;
        if (typeof content !== "string") {
          console.error("analyse-flyer: Grok returned no content -> grok_unavailable");
          return json({ error: "Grok returned no content", code: "grok_unavailable" }, 502);
        }
        flyer = JSON.parse(content);
      } catch (e) {
        // network failure, timeout, or an unreadable Grok answer
        console.error(`analyse-flyer: Grok call failed -> grok_unavailable: ${(e as Error)?.name ?? ""}: ${redactForLog((e as Error)?.message ?? String(e))}`);
        return json({ error: `Flyer analysis failed: ${redactForLog((e as Error).message, 500)}`, code: "grok_unavailable" }, 502);
      }
      // Store the paid answer right away (before any later step can fail), in parallel with the moderation record below.
      if (useCache && isCacheableAnalysis(flyer, normalizeModeration(flyer?.moderation).level)) {
        cachePutDone = cachePut(deps, { sha256, analysis: flyer, promptVersion: version, model, userId: jwtSub(bearerToken(req)) });
      }
    }

    // ---- content check (same call): record it for the caller, so submit_flyer can enforce it ----
    const mod = normalizeModeration(flyer?.moderation);
    const gateOff = (deps.env("ANALYSE_GATE") ?? "").toLowerCase() === "off";
    const eventId = typeof body?.event_id === "string" && /^[0-9a-f-]{36}$/i.test(body.event_id) ? body.event_id : null;
    const rec = gateOff
      ? { read_id: null, strikes: null, suspended: false, record_error: "gate_off" }
      : await recordFlyerRead(deps, { userId: jwtSub(bearerToken(req)), moderation: mod, frames: imageUrls.length, mediaKind, eventId }); // every read, cached or not, is recorded for this user
    await cachePutDone;
    const cacheInfo = { cached: !!cached, ...(cached?.at ? { cached_at: cached.at } : {}) };
    const moderation = { ...mod, read_id: rec.read_id, strikes: rec.strikes, suspended: rec.suspended, ...(rec.record_error ? { record_error: rec.record_error } : {}) };
    if (mod.level === "high") return json({ blocked: true, moderation, frames_analysed: imageUrls.length, media_kind: mediaKind, ...cacheInfo });

    // ---- organizers / entertainers from text AND logos: confidence gate + roster canonicalization ----
    const people = peopleFromFlyer(flyer, roster, autofillMin(deps.env));
    const flyerForMatch = { ...flyer, promoters: people.promoters, entertainers: people.entertainers, hosts: people.hosts, sponsors: people.sponsors };

    // ---- dates + timezone (deterministic post-processing) and venue/people matching, in parallel ----
    const [dates, match] = await Promise.all([
      processDateInfo(flyer, {
        refDate: deps.now(),
        defaultTz: deps.env("DEFAULT_TZ") ?? "America/New_York",
        geocoder: deps.geocoder ?? pickGeocoder(deps),
        cache: deps.cache,
      }),
      matchEntities(flyerForMatch, deps),
    ]);

    return json({ ...buildAnalyseResponse(flyer, dates, people, { frames: imageUrls.length, mediaKind }), matches: match.matches, match_error: match.match_error, moderation, ...cacheInfo });
  };
}
