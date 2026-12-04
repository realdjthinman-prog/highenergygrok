/**
 * analyse-flyer request handler (kept separate from index.ts so it can be tested with mocks).
 *
 * POST { imageBase64, mimeType }  ->  one xAI Grok vision call (structured JSON output)
 *   -> processDateInfo() (year inference + venue timezone + UTC instants) -> JSON for the React form.
 *
 * Env vars:
 *   XAI_API_KEY (or GROK_API_KEY)   required
 *   GROK_MODEL                      optional, default "grok-4.3"
 *   GOOGLE_MAPS_API_KEY             optional; if set Google Geocoding is used, otherwise Nominatim
 *   NOMINATIM_USER_AGENT            optional; set to "AppName/1.0 (contact@email)" per Nominatim policy
 *   DEFAULT_TZ                      optional, default "America/New_York"
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   set automatically by Supabase; used for the match_entities RPC
 *
 * After the AI call the venue and people are matched against the database (match_entities RPC). The response keeps
 * every existing field and adds `matches` ({venue, people[]}, each with decision / candidates / reason) and `match_error`.
 */
import { buildGrokRequestBody } from "../_shared/analyse-flyer-prompt.ts";
import { type Geocoder, googleGeocoder, nominatimGeocoder, processDateInfo, type TzCache } from "../_shared/dateTz.ts";
import { buildAnalyseResponse } from "../_shared/flyerResponse.ts";
import { matchEntities } from "../_shared/matchEntities.ts";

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

export function createHandler(deps: Deps) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const apiKey = deps.env("XAI_API_KEY") ?? deps.env("GROK_API_KEY");
    if (!apiKey) return json({ error: "Server misconfigured: XAI_API_KEY is not set" }, 500);

    let body: { imageBase64?: string; mimeType?: string };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON body" }, 400);
    }
    if (!body?.imageBase64) return json({ error: "imageBase64 is required" }, 400);
    const imageUrl = body.imageBase64.startsWith("data:")
      ? body.imageBase64
      : `data:${body.mimeType || "image/jpeg"};base64,${body.imageBase64}`;

    // ---- single Grok vision call ----
    let flyer;
    try {
      const res = await deps.fetch("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(buildGrokRequestBody({ imageUrl, model: deps.env("GROK_MODEL") ?? "grok-4.3" })),
        signal: AbortSignal.timeout(90_000),
      });
      const text = await res.text();
      if (!res.ok) return json({ error: `Grok API error ${res.status}: ${text.slice(0, 500)}` }, 502);
      const content = JSON.parse(text)?.choices?.[0]?.message?.content;
      if (typeof content !== "string") return json({ error: "Grok returned no content" }, 502);
      flyer = JSON.parse(content);
    } catch (e) {
      return json({ error: `Flyer analysis failed: ${(e as Error).message}` }, 502);
    }

    // ---- dates + timezone (deterministic post-processing) and venue/people matching, in parallel ----
    const [dates, match] = await Promise.all([
      processDateInfo(flyer, {
        refDate: deps.now(),
        defaultTz: deps.env("DEFAULT_TZ") ?? "America/New_York",
        geocoder: deps.geocoder ?? pickGeocoder(deps),
        cache: deps.cache,
      }),
      matchEntities(flyer, deps),
    ]);

    return json({ ...buildAnalyseResponse(flyer, dates), matches: match.matches, match_error: match.match_error });
  };
}
