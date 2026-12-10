/**
 * organizerMarks.ts — turns the model's `entities` (organizers / entertainers read from printed text AND logos) into
 * the form fields the Create Event page already uses, and decides what may be auto-filled.
 *
 * - Auto-fill: entities with confidence >= the threshold (default 0.7, env ORGANIZER_AUTOFILL_MIN) become `promoters`,
 *   `entertainers`, `hosts` and `sponsors` (the legacy contract the form and match_entities already read).
 * - Suggestions: entities between SUGGEST_FLOOR and the threshold are NOT filled in; they are returned in `suggestions`
 *   so the form can offer them as one-tap "Add" chips. This is what keeps the flow "just hit submit" without ever
 *   publishing a guess.
 * - Roster: names/aliases from `people` are given to the model as a spelling/identity aid (`known_match`). The model's
 *   claim is only trusted if the list really holds that name; a graphic-only match is capped below the threshold.
 * - Identity rules: only an EXACT name/alias match (same words, or the same letters smashed together) links an entity to a
 *   roster person. A key shared by two different people is ambiguous and never links. A name that merely contains another
 *   at a word boundary ("Buju Mental Supersonic" ~ "Buju Mental") is a weaker match: the printed name is kept and the
 *   possible match is flagged for review instead of linked.
 * - Prompt list: the roster is capped (14k chars). People are ranked by how often and how recently they appear on events
 *   (event_people) so the cap cuts the rarely-seen, not whoever sorts last alphabetically. The lookup map keeps everyone.
 */

// deno-lint-ignore no-explicit-any
type Flyer = Record<string, any>;

export const DEFAULT_AUTOFILL_MIN = 0.7;
export const SUGGEST_FLOOR = 0.4;
/** A mark recognised only by its look (no legible lettering) can never be auto-filled, whatever the model says. */
export const LOGO_ONLY_KNOWN_MATCH_CAP = 0.69;

export type EntityRole = "organizer" | "entertainer" | "host" | "sponsor" | "venue" | "designer" | "ticketing" | "other";
export type FieldKey = "promoters" | "entertainers" | "hosts" | "sponsors";

export interface Entity {
  name: string;
  role: EntityRole;
  source: "text" | "logo" | "both";
  placement: string;
  confidence: number;
  evidence: string;
  known_match: string | null;
}

/** How a read name relates to a roster person: exact = same name (links), contained = weaker, review only, ambiguous = >1 person. */
export type MatchStatus = "exact" | "contained" | "ambiguous";

export interface ResolvedEntity extends Entity {
  /** Canonical roster spelling when the model's known_match was verified against the roster, else null.
   *  Only set for an exact, unambiguous match; contained and ambiguous matches never link. */
  matched_name: string | null;
  /** null = no roster relation found. */
  match_status: MatchStatus | null;
  /** roster names behind a contained / ambiguous match, for the review note */
  match_candidates: string[];
  /** true when the entity cleared the auto-fill threshold */
  auto: boolean;
}

export interface Suggestion { name: string; source: Entity["source"]; confidence: number; evidence: string; placement: string }

export interface RosterEntry {
  /** people.id; identifies a person when two rows share a name. Falls back to the row position. */
  id?: string | null;
  name: string; aliases?: string[] | null; primary_type?: string | null; roles?: string[] | null;
  /** relevance for the capped prompt list (higher first); see rosterScores(). Unset = 0. */
  score?: number;
}
export interface Roster {
  /** normalized name/alias -> canonical name, ONLY for keys that belong to exactly one person */
  names: Map<string, string>;
  /** normalized name/alias claimed by more than one different person -> their canonical names. Never auto-links. */
  ambiguous: Map<string, string[]>;
  list: string;
}

const ROLE_TO_FIELD: Partial<Record<EntityRole, FieldKey>> = {
  organizer: "promoters", entertainer: "entertainers", host: "hosts", sponsor: "sponsors",
};

export const norm = (s: unknown) =>
  String(s ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();

/** Letters only, so "HIGHENERGYSOUND" matches "High Energy Sound". */
export const compact = (s: unknown) => norm(s).replace(/ /g, "");

/** Drop " (sound_system)" / " (promoter; also …)" the model sometimes copies from the roster list. */
export const stripRosterAnnotation = (s: string) => s.replace(/\s*\([^)]*\)\s*$/g, "").trim();

const STOP = new Set(["and", "the", "of", "for", "a", "an", "in", "at", "to"]);
/** Initials of significant words: "Caribbean Cultural & Carnival Organization" -> "ccco". */
export const initials = (s: unknown) =>
  norm(s).split(" ").filter((w) => w && !STOP.has(w)).map((w) => w[0]).join("");

export type NameMatch = "exact" | "contained" | null;

/**
 * How two names relate.
 *  - "exact": same words, or the same letters smashed together ("HIGHENERGYSOUND" = "High Energy Sound"). Safe to link.
 *  - "contained": one name's words appear, in order and side by side, inside the other's ("Buju Mental" in
 *    "Buju Mental Supersonic"). Weaker: could be the same act or a different one, so it is for review, never auto-linked.
 *    Whole words only ("Smooth" is not in "Smoothie"), and the shorter name needs 6+ letters so "DJ K" never matches.
 *  - null: unrelated. "MC Smooth" and "DJ Smooth" are unrelated: the title is part of the name.
 */
export function nameMatch(a: string, b: string): NameMatch {
  const na = norm(a), nb = norm(b);
  if (!na || !nb) return null;
  if (na === nb || compact(a) === compact(b)) return "exact";
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  if (short.replace(/ /g, "").length < 6) return null;
  return ` ${long} `.includes(` ${short} `) ? "contained" : null;
}

/** True only when two strings are the same name (exact). Containment is a separate, weaker answer: see nameMatch(). */
export function namesAlign(a: string, b: string): boolean {
  return nameMatch(a, b) === "exact";
}

export function autofillMin(env: (n: string) => string | undefined): number {
  const n = Number(env("ORGANIZER_AUTOFILL_MIN"));
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : DEFAULT_AUTOFILL_MIN;
}

/**
 * Roster text for the prompt + lookups of every normalized name/alias.
 *  - `names` holds a key only when ONE person owns it. A key two different people share (same normalized name, or an alias
 *    that is also someone else's name/alias) goes to `ambiguous` instead of letting the first or last row win.
 *  - `list` is the prompt text, highest `score` first (ties keep the input order), cut at maxChars. `names`/`ambiguous`
 *    always cover EVERY row, so a known_match for someone who did not fit in the prompt still resolves.
 */
export function buildRoster(rows: RosterEntry[], maxChars = 14_000): Roster {
  type Item = { id: string; name: string; aliases: string[]; r: RosterEntry };
  const items: Item[] = [];
  rows.forEach((r, i) => {
    const name = String(r?.name ?? "").trim();
    if (!name || /^unnamed\b/i.test(name)) return;
    const aliases = (r.aliases ?? []).map((a) => String(a).trim()).filter((a) => a && norm(a) !== norm(name));
    items.push({ id: r.id ? String(r.id) : `#${i}`, name, aliases, r });
  });

  const owners = new Map<string, Map<string, string>>(); // key -> (person id -> canonical name)
  const claim = (key: string, id: string, name: string) => {
    if (!key) return;
    let m = owners.get(key);
    if (!m) owners.set(key, (m = new Map()));
    m.set(id, name);
  };
  for (const it of items) {
    claim(norm(it.name), it.id, it.name);
    for (const a of it.aliases) claim(norm(a), it.id, it.name);
  }
  const names = new Map<string, string>();
  const ambiguous = new Map<string, string[]>();
  for (const [key, m] of owners) {
    if (m.size === 1) names.set(key, [...m.values()][0]);
    else ambiguous.set(key, [...m.values()]);
  }

  const lines: string[] = [];
  let used = 0;
  const ranked = items.map((it, i) => ({ it, i })).sort((x, y) => (y.it.r.score ?? 0) - (x.it.r.score ?? 0) || x.i - y.i);
  for (const { it } of ranked) {
    const { name, aliases, r } = it;
    const kind = r.primary_type ? ` (${r.primary_type}${aliases.length ? `; also ${aliases.slice(0, 3).join(", ")}` : ""})` : aliases.length ? ` (also ${aliases.slice(0, 3).join(", ")})` : "";
    const line = `- ${name}${kind}`;
    if (used + line.length + 1 > maxChars) continue;
    lines.push(line);
    used += line.length + 1;
  }
  return { names, ambiguous, list: lines.join("\n") };
}

/** One person's appearance on a visible event. `at` is the event's date; a future date counts as recent. */
export interface Appearance { person_id: string | null; at?: string | null }

const DAY = 86_400_000;
/**
 * Relevance of each person for the capped prompt list: every appearance counts 1, 2 if within the last year, 3 if within
 * the last 180 days. People who appear often and recently come first; people with no appearances score 0 and are cut first.
 */
export function rosterScores(appearances: Appearance[], now: Date): Map<string, number> {
  const out = new Map<string, number>();
  for (const a of appearances) {
    if (!a?.person_id) continue;
    const t = a.at ? Date.parse(a.at) : NaN;
    const age = Number.isFinite(t) ? now.getTime() - t : Infinity;
    out.set(a.person_id, (out.get(a.person_id) ?? 0) + (age <= 180 * DAY ? 3 : age <= 365 * DAY ? 2 : 1));
  }
  return out;
}

/** Fetch every page of a PostgREST list (the server caps one response at its max-rows, often 1000). */
async function fetchPages(deps: { fetch: typeof fetch }, base: string, headers: Record<string, string>, maxPages = 5): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let page = 0; page < maxPages; page++) {
    const res = await deps.fetch(`${base}&limit=1000&offset=${page * 1000}`, { headers, signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error("not a list");
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

export async function loadRoster(
  deps: { fetch: typeof fetch; env: (n: string) => string | undefined; now?: () => Date },
): Promise<Roster | null> {
  const url = deps.env("SUPABASE_URL");
  const key = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? deps.env("SUPABASE_ANON_KEY");
  if (!url || !key) return null;
  const root = `${url.replace(/\/+$/, "")}/rest/v1`;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    // Ranking is a nicety: if the appearance reads fail the roster still loads, in name order.
    const soft = (p: Promise<unknown[]>) => p.catch(() => [] as unknown[]);
    const [people, links, events] = await Promise.all([
      fetchPages(deps, `${root}/people?select=id,name,aliases,primary_type,roles&order=name.asc`, headers),
      soft(fetchPages(deps, `${root}/event_people?select=person_id,event_id&or=(status.is.null,status.neq.removed)&order=id.asc`, headers)),
      soft(fetchPages(deps, `${root}/events?select=id,event_date&is_hidden=eq.false&order=id.asc`, headers)),
    ]);
    // event_people.created_at is the import time for legacy rows, so recency comes from the event's own date.
    const dates = new Map((events as Array<{ id: string; event_date: string | null }>).map((e) => [e.id, e.event_date]));
    const seen = (links as Array<{ person_id: string | null; event_id: string | null }>)
      .filter((l) => l?.event_id && dates.has(l.event_id))
      .map((l) => ({ person_id: l.person_id, at: dates.get(l.event_id as string) }));
    const scores = rosterScores(seen, deps.now?.() ?? new Date());
    const rows = (people as RosterEntry[]).map((p) => ({ ...p, score: p.id ? scores.get(String(p.id)) ?? 0 : 0 }));
    return buildRoster(rows);
  } catch {
    return null;
  }
}

const clamp01 = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const ROLES = new Set(["organizer", "entertainer", "host", "sponsor", "venue", "designer", "ticketing", "other"]);

export type RosterLookup =
  | { status: "exact"; name: string }
  | { status: "ambiguous"; candidates: string[] }
  | { status: "none" };

/**
 * Look up a name or alias in the roster, stripping annotations and allowing smashed lettering.
 * Exact only: a key shared by two different people comes back "ambiguous" and must not link to either of them.
 */
export function rosterResolve(roster: Roster, raw: string): RosterLookup {
  const cleaned = stripRosterAnnotation(raw);
  if (!cleaned) return { status: "none" };
  const key = norm(cleaned);
  const amb = roster.ambiguous?.get(key);
  if (amb) return { status: "ambiguous", candidates: amb };
  const exact = roster.names.get(key);
  if (exact) return { status: "exact", name: exact };
  const c = compact(cleaned);
  if (c.length < 8) return { status: "none" }; // short compact keys are too collision-prone
  const hits = new Set<string>();
  for (const [k, canon] of roster.names) if (compact(k) === c) hits.add(canon);
  for (const [k, cands] of roster.ambiguous ?? []) if (compact(k) === c) cands.forEach((n) => hits.add(n));
  if (hits.size === 1) return { status: "exact", name: [...hits][0] };
  if (hits.size > 1) return { status: "ambiguous", candidates: [...hits] };
  return { status: "none" };
}

/** Exact, unambiguous roster name or null. */
export function rosterLookup(roster: Roster, raw: string): string | null {
  const r = rosterResolve(roster, raw);
  return r.status === "exact" ? r.name : null;
}

/**
 * Drop a short all-caps acronym (CCCO) when the same role already has a longer name whose initials match it.
 * The acronym is the logo of that organization, not a second organizer.
 */
export function dropAcronymDuplicates(entities: ResolvedEntity[], min = DEFAULT_AUTOFILL_MIN): ResolvedEntity[] {
  const out: ResolvedEntity[] = [];
  for (const e of entities) {
    const c = compact(e.name);
    const isAcronym = /^[A-Z]{2,6}$/.test(e.name.trim());
    if (isAcronym) {
      const host = entities.find((o) => o !== e && o.role === e.role && initials(o.name) === c && compact(o.name).length > c.length);
      if (host) {
        if (e.source !== "text" && host.source === "text") host.source = "both";
        if (e.confidence > host.confidence) host.confidence = e.confidence;
        host.auto = host.confidence >= min;
        continue;
      }
    }
    out.push(e);
  }
  return out;
}

/** Clean, validate and score the model's entities. Never throws on odd model output. */
export function resolveEntities(flyer: Flyer, roster: Roster | null, min = DEFAULT_AUTOFILL_MIN): ResolvedEntity[] {
  const raw = Array.isArray(flyer?.entities) ? flyer.entities : [];
  const out: ResolvedEntity[] = [];
  const seen = new Set<string>();
  for (const e of raw) {
    const name = String(e?.name ?? "").trim().replace(/\s+/g, " ");
    const role = String(e?.role ?? "") as EntityRole;
    if (!name || !ROLES.has(role)) continue;
    if (/^@/.test(name)) continue; // Instagram handles are ig_tags, never people
    const source = e?.source === "logo" || e?.source === "both" ? e.source : "text";
    let confidence = clamp01(e?.confidence);

    // known_match is trusted only if the roster really holds it (ignore trailing "(type)" annotations).
    // Only an exact, single-owner match links. Two people sharing the name -> ambiguous, never linked.
    let matched: string | null = null;
    let status: MatchStatus | null = null;
    let candidates: string[] = [];
    const km = typeof e?.known_match === "string" ? e.known_match.trim() : "";
    const byName = roster ? rosterResolve(roster, name) : ({ status: "none" } as RosterLookup);
    const byKm = roster && km ? rosterResolve(roster, km) : ({ status: "none" } as RosterLookup);
    // What is printed wins: a name that is itself a roster name/alias is that person, whatever known_match says.
    if (byName.status === "exact") matched = byName.name;
    else if (byKm.status === "exact") matched = byKm.name;
    else if (byKm.status === "ambiguous") { status = "ambiguous"; candidates = byKm.candidates; }
    else if (byName.status === "ambiguous") { status = "ambiguous"; candidates = byName.candidates; }
    if (matched) {
      // The model's known_match may only CONTAIN the printed name or be contained by it ("BUJU MENTAL" vs "BUJU MENTAL
      // SUPERSONIC"). That is a different, possibly separate act: keep what is printed, flag it, do not link.
      const rel = nameMatch(name, matched);
      if (rel === "contained") { status = "contained"; candidates = [matched]; matched = null; }
      else if (rel === "exact") status = "exact";
    }
    // Looks-only match: the read name is NOT the roster name, so the model identified a graphic by appearance.
    const lookOnly = !!matched && source === "logo" && nameMatch(name, matched) === null && byName.status !== "exact";
    // An ambiguous claim made from a graphic alone is the same guess with no name to adopt: cap it as well.
    const ambiguousLook = status === "ambiguous" && source === "logo" && byName.status !== "exact";
    if (lookOnly || ambiguousLook) confidence = Math.min(confidence, LOGO_ONLY_KNOWN_MATCH_CAP);

    // Logos (and smashed lettering like HIGHENERGYSOUND) adopt the roster spelling when it is the SAME name.
    // A longer flyer form is kept as printed ("BUJU MENTAL SUPERSONIC"). Aliases with different wording stay as printed ("ONE TRAXTION").
    let finalName = name;
    if (matched && source !== "text") {
      if (lookOnly) finalName = matched; // no lettering: roster name is the only usable name
      else if (norm(name) === norm(matched) || compact(name) === compact(matched)) finalName = matched;
    } else if (matched && compact(name) === compact(matched) && norm(name) !== norm(matched)) {
      finalName = matched; // text with no spaces still gets the roster spelling
    }
    const key = `${role}|${norm(finalName)}`;
    if (seen.has(key)) {
      // same entity twice in the same role: keep the more confident one
      const i = out.findIndex((o) => `${o.role}|${norm(o.name)}` === key);
      if (i >= 0 && confidence > out[i].confidence) out[i] = { ...out[i], confidence, auto: confidence >= min };
      continue;
    }
    seen.add(key);
    out.push({
      name: finalName, role, source, placement: String(e?.placement ?? "other"), confidence,
      evidence: String(e?.evidence ?? "").slice(0, 240), known_match: km || null,
      matched_name: matched, match_status: status, match_candidates: candidates, auto: confidence >= min,
    });
  }
  return dropAcronymDuplicates(out, min);
}

export interface PeopleResult {
  promoters: string[]; entertainers: string[]; hosts: string[]; sponsors: string[];
  /** every entity with source / confidence / evidence, for the form and for audit */
  entity_details: ResolvedEntity[];
  /** below the auto-fill threshold: offered as one-tap chips, never published automatically */
  suggestions: Record<FieldKey, Suggestion[]>;
  unresolved_marks: Array<{ description: string; placement: string; likely_role: string }>;
  /** per-field confidence for the review banner: the weakest auto-filled entry, or 1 when nothing was found */
  confidence: Partial<Record<FieldKey, number>>;
  review_notes: string[];
}

export function peopleFromFlyer(flyer: Flyer, roster: Roster | null, min = DEFAULT_AUTOFILL_MIN): PeopleResult {
  const hasEntities = Array.isArray(flyer?.entities);
  const details = resolveEntities(flyer, roster, min);
  const res: PeopleResult = {
    promoters: [], entertainers: [], hosts: [], sponsors: [],
    entity_details: details,
    suggestions: { promoters: [], entertainers: [], hosts: [], sponsors: [] },
    unresolved_marks: [],
    confidence: {},
    review_notes: [],
  };

  if (!hasEntities) {
    // older model output / tests using the legacy arrays: pass them through untouched
    for (const k of ["promoters", "entertainers", "hosts", "sponsors"] as FieldKey[]) {
      res[k] = Array.isArray(flyer?.[k]) ? flyer[k] : [];
    }
    return res;
  }

  for (const e of details) {
    const field = ROLE_TO_FIELD[e.role];
    if (!field) continue;
    if (e.auto) {
      if (!res[field].some((n) => norm(n) === norm(e.name))) res[field].push(e.name);
      res.confidence[field] = Math.min(res.confidence[field] ?? 1, e.confidence);
    } else if (e.confidence >= SUGGEST_FLOOR) {
      res.suggestions[field].push({ name: e.name, source: e.source, confidence: e.confidence, evidence: e.evidence, placement: e.placement });
    }
  }
  for (const k of ["promoters", "entertainers", "hosts", "sponsors"] as FieldKey[]) res.confidence[k] ??= 1; // nothing found = nothing to doubt
  // A name that is both a suggestion and already auto-filled in the same field is not a suggestion.
  for (const k of Object.keys(res.suggestions) as FieldKey[]) {
    res.suggestions[k] = res.suggestions[k].filter((s) => !res[k].some((n) => norm(n) === norm(s.name)));
  }

  const marks = Array.isArray(flyer?.unresolved_marks) ? flyer.unresolved_marks : [];
  res.unresolved_marks = marks
    .map((m: Flyer) => ({ description: String(m?.description ?? "").slice(0, 240), placement: String(m?.placement ?? "other"), likely_role: String(m?.likely_role ?? "unknown") }))
    .filter((m: { description: string }) => m.description);

  if (res.promoters.length === 0) {
    if (res.suggestions.promoters.length) res.review_notes.push(`Possible organizer: ${res.suggestions.promoters.map((s) => s.name).join(", ")} (tap to add)`);
    else if (res.unresolved_marks.some((m) => m.likely_role === "organizer" || /^(top|upper|corner|footer)$/.test(m.placement))) {
      res.review_notes.push("There is a logo in the presenter spot that couldn't be read. Check the organizer.");
    }
  }
  // Weak or ambiguous roster relations are never linked; say so, so a person decides.
  for (const e of details) {
    if (!ROLE_TO_FIELD[e.role] || (!e.auto && e.confidence < SUGGEST_FLOOR)) continue;
    if (e.match_status === "contained") res.review_notes.push(`"${e.name}" may be the same as "${e.match_candidates[0]}" in our people list, but the names differ. Check before treating them as one.`);
    else if (e.match_status === "ambiguous") res.review_notes.push(`"${e.name}" matches more than one person in our people list (${e.match_candidates.slice(0, 4).join(", ")}). Pick the right one.`);
  }
  if (res.suggestions.entertainers.length) res.review_notes.push(`Possible entertainers: ${res.suggestions.entertainers.map((s) => s.name).join(", ")} (tap to add)`);
  return res;
}
