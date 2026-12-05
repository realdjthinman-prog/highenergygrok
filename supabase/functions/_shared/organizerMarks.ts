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

export interface ResolvedEntity extends Entity {
  /** Canonical roster spelling when the model's known_match was verified against the roster, else null. */
  matched_name: string | null;
  /** true when the entity cleared the auto-fill threshold */
  auto: boolean;
}

export interface Suggestion { name: string; source: Entity["source"]; confidence: number; evidence: string; placement: string }

export interface RosterEntry { name: string; aliases?: string[] | null; primary_type?: string | null; roles?: string[] | null }
export interface Roster { names: Map<string, string>; list: string }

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

/** True when two strings are the same name, smashed or one is a longer form of the other (BUJU MENTAL SUPERSONIC ~ BUJU MENTAL). */
export function namesAlign(a: string, b: string): boolean {
  if (norm(a) === norm(b) || compact(a) === compact(b)) return true;
  const ca = compact(a), cb = compact(b);
  return ca.length >= 6 && cb.length >= 6 && (ca.includes(cb) || cb.includes(ca));
}

export function autofillMin(env: (n: string) => string | undefined): number {
  const n = Number(env("ORGANIZER_AUTOFILL_MIN"));
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : DEFAULT_AUTOFILL_MIN;
}

/** Roster text for the prompt + a lookup of every normalized name/alias -> canonical name. Capped so the prompt stays small. */
export function buildRoster(rows: RosterEntry[], maxChars = 14_000): Roster {
  const names = new Map<string, string>();
  const lines: string[] = [];
  let used = 0;
  for (const r of rows) {
    const name = String(r?.name ?? "").trim();
    if (!name || /^unnamed\b/i.test(name)) continue;
    const aliases = (r.aliases ?? []).map((a) => String(a).trim()).filter((a) => a && norm(a) !== norm(name));
    names.set(norm(name), name);
    for (const a of aliases) if (!names.has(norm(a))) names.set(norm(a), name);
    const kind = r.primary_type ? ` (${r.primary_type}${aliases.length ? `; also ${aliases.slice(0, 3).join(", ")}` : ""})` : aliases.length ? ` (also ${aliases.slice(0, 3).join(", ")})` : "";
    const line = `- ${name}${kind}`;
    if (used + line.length + 1 > maxChars) continue;
    lines.push(line);
    used += line.length + 1;
  }
  return { names, list: lines.join("\n") };
}

export async function loadRoster(
  deps: { fetch: typeof fetch; env: (n: string) => string | undefined },
): Promise<Roster | null> {
  const url = deps.env("SUPABASE_URL");
  const key = deps.env("SUPABASE_SERVICE_ROLE_KEY") ?? deps.env("SUPABASE_ANON_KEY");
  if (!url || !key) return null;
  try {
    const res = await deps.fetch(
      `${url.replace(/\/+$/, "")}/rest/v1/people?select=name,aliases,primary_type,roles&order=name.asc&limit=2000`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5_000) },
    );
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) ? buildRoster(rows) : null;
  } catch {
    return null;
  }
}

const clamp01 = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const ROLES = new Set(["organizer", "entertainer", "host", "sponsor", "venue", "designer", "ticketing", "other"]);

/** Look up a name or alias in the roster, stripping annotations and allowing smashed lettering. */
export function rosterLookup(roster: Roster, raw: string): string | null {
  const cleaned = stripRosterAnnotation(raw);
  if (!cleaned) return null;
  const exact = roster.names.get(norm(cleaned));
  if (exact) return exact;
  const c = compact(cleaned);
  if (c.length < 8) return null; // short compact keys are too collision-prone
  for (const [key, canon] of roster.names) {
    if (compact(key) === c) return canon;
  }
  return null;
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

    // known_match is trusted only if the roster really holds it (ignore trailing "(type)" annotations)
    let matched: string | null = null;
    const km = typeof e?.known_match === "string" ? e.known_match.trim() : "";
    if (km && roster) matched = rosterLookup(roster, km);
    if (!matched && roster) matched = rosterLookup(roster, name);
    // Looks-only match: the read name is NOT the roster name, so the model identified a graphic by appearance.
    const lookOnly = !!matched && source === "logo" && !namesAlign(name, matched) && !(roster && rosterLookup(roster, name));
    if (lookOnly) confidence = Math.min(confidence, LOGO_ONLY_KNOWN_MATCH_CAP);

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
      matched_name: matched, auto: confidence >= min,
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
  if (res.suggestions.entertainers.length) res.review_notes.push(`Possible entertainers: ${res.suggestions.entertainers.map((s) => s.name).join(", ")} (tap to add)`);
  return res;
}
