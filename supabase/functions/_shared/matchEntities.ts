/**
 * matchEntities.ts — after the flyer is read, ask the database which saved venue / people the flyer refers to.
 *
 * Calls the read-only `match_entities(p_venue jsonb, p_people jsonb)` RPC (migration 20261205000000_matching_on_he_schema.sql)
 * over PostgREST with the function's own SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (both are set automatically on
 * Supabase Edge Functions). Matching never blocks the analysis: on any failure the caller gets `matches: null` and a
 * `match_error` string, and the form simply treats every entity as "New".
 *
 * RPC result (passed through unchanged):
 *   { venue: {decision: link|choose|new, venue_id, score, reason, candidates[], default?, options?, confirm?, address_conflict?} | null,
 *     people: [{index, name, role, type, decision: link|choose|new, person_id, score, reason, candidates[], default?, options?}] }
 */

// deno-lint-ignore no-explicit-any
type Flyer = Record<string, any>;

export type PersonRole = "entertainer" | "host" | "promoter";

export interface MatchPersonInput {
  name: string;
  role: PersonRole;
  type?: string | null;
}

export interface MatchVenueInput {
  name: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
}

export interface MatchResult {
  matches: { venue: unknown; people: unknown[] } | null;
  match_error: string | null;
}

const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A flyer list entry may be a plain string or {name, type}. */
function personName(e: unknown): { name: string | null; type: string | null } {
  if (typeof e === "string") return { name: clean(e), type: null };
  if (e && typeof e === "object") {
    const o = e as Record<string, unknown>;
    return { name: clean(o.name), type: clean(o.type) };
  }
  return { name: null, type: null };
}

/**
 * People in the order the form publishes them (billing order): entertainers, then hosts, then promoters.
 * Sponsors are brands and stay in events.sponsors; they are not matched against people.
 */
export function flyerPeople(flyer: Flyer): MatchPersonInput[] {
  const out: MatchPersonInput[] = [];
  const add = (list: unknown, role: PersonRole) => {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      const { name, type } = personName(e);
      if (name) out.push(type ? { name, role, type } : { name, role });
    }
  };
  add(flyer.entertainers, "entertainer");
  add(flyer.hosts, "host");
  add(flyer.promoters, "promoter");
  return out;
}

export function flyerVenue(flyer: Flyer): MatchVenueInput | null {
  const v = { name: clean(flyer.venue), address: clean(flyer.address), city: clean(flyer.city), state: clean(flyer.state) };
  return v.name || v.address ? v : null;
}

export async function matchEntities(
  flyer: Flyer,
  deps: { fetch: typeof fetch; env: (name: string) => string | undefined },
): Promise<MatchResult> {
  const url = deps.env("SUPABASE_URL");
  const key = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? deps.env("SUPABASE_ANON_KEY");
  if (!url || !key) return { matches: null, match_error: "matching skipped: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set" };

  const venue = flyerVenue(flyer);
  const people = flyerPeople(flyer);
  if (!venue && people.length === 0) return { matches: { venue: null, people: [] }, match_error: null };

  try {
    const res = await deps.fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/match_entities`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: key, Authorization: `Bearer ${key}` },
      body: JSON.stringify({ p_venue: venue, p_people: people }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    if (!res.ok) return { matches: null, match_error: `match_entities ${res.status}: ${text.slice(0, 300)}` };
    const data = JSON.parse(text);
    if (!data || typeof data !== "object") return { matches: null, match_error: "match_entities returned no data" };
    return {
      matches: { venue: data.venue ?? null, people: Array.isArray(data.people) ? data.people : [] },
      match_error: null,
    };
  } catch (e) {
    return { matches: null, match_error: `match_entities failed: ${(e as Error).message}` };
  }
}
