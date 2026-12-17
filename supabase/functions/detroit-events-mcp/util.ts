/**
 * Shared dates, strict public allow-list projection, exact-flyer price rules, and argument checks.
 * All local dates and weekend windows use America/Detroit.
 */
export const SITE = "https://highenergy.app";
export const TZ = "America/Detroit";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Explicit PostgREST column list for public event reads.
 * NEVER includes owner_id, user_id, rsvp_capacity, ticket_tier_quantities, ticket_link_code,
 * created_by, removed_by, moderated_by, payee_stripe_account, or share_count.
 */
export const PUBLIC_EVENT_SELECT = [
  "id",
  "title",
  "description",
  "flyer_url",
  "flyer_media_url",
  "venue",
  "venue_address",
  "event_date",
  "end_date",
  "event_dates",
  "start_time",
  "end_time",
  "event_tz",
  "ticket_price",
  "ticket_price_raw",
  "ticket_pricing_tiers",
  "ticket_url",
  "ticketing_mode",
  "category",
  "genres",
  "promoter",
  "performers",
  "special_details",
  "table_reservation_info",
  "rsvp_enabled",
  "rsvp_perk",
  "sell_tickets",
  "reserve_pay_later",
  "primary_extracted",
  "status",
  "status_changed_at",
  "is_hidden",
  "is_discontinued",
  "main_page_status",
  "moderation_status",
  "removed_at",
].join(",");

/** Today's calendar date in America/Detroit, YYYY-MM-DD. */
export function detroitToday(now: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Day of week for a YYYY-MM-DD calendar date: 0=Sun, 1=Mon, ..., 6=Sat. */
export function weekdayOf(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Current/next Detroit weekend window (Thu–Sun in America/Detroit local time):
 *   Mon–Wed -> upcoming Thu through Sun
 *   Thu–Sun -> today through Sun
 */
export function detroitWeekendRange(now: Date): { today: string; from: string; to: string; range_label: string } {
  const today = detroitToday(now);
  const dow = weekdayOf(today);
  let from: string;
  let to: string;
  if (dow >= 1 && dow <= 3) {
    // Mon(1)->+3, Tue(2)->+2, Wed(3)->+1 => Thu; +3 => Sun
    from = addDays(today, 4 - dow);
    to = addDays(from, 3);
  } else {
    // Thu(4)->+3, Fri(5)->+2, Sat(6)->+1, Sun(0)->+0 => Sun
    from = today;
    to = dow === 0 ? today : addDays(today, 7 - dow);
  }
  const range_label = from === to ? dayLabel(from) : `${dayLabel(from)} – ${dayLabel(to)}`;
  return { today, from, to, range_label };
}

/** The stored calendar date (first 10 characters), never shifted across time zones. */
export const dayOf = (v: unknown): string => {
  if (!v) return "";
  const s = String(v).slice(0, 10);
  return DATE_RE.test(s) ? s : "";
};

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-07" -> "Thu Jan 7" */
export function dayLabel(ymd: string): string {
  if (!DATE_RE.test(ymd)) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WD[dt.getUTCDay()]} ${MO[m - 1]} ${d}`;
}

/** "21:00" -> "9PM", "21:30" -> "9:30PM", "00:00" -> "12AM". Anything else returned as stored. */
export function timeLabel(t: unknown): string {
  const s = String(t ?? "").trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return s;
  const h = Number(m[1]);
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m[2] === "00" ? `${h12}${ap}` : `${h12}:${m[2]}${ap}`;
}

export function timeRange(start: unknown, end: unknown): string | null {
  const s = start ? timeLabel(start) : "";
  const e = end ? timeLabel(end) : "";
  if (!s) return null;
  return e ? `${s}–${e}` : s;
}

export const eventUrl = (id: string) => `${SITE}/e/${id}`;
export const reserveUrl = (id: string) => `${SITE}/reserve/${id}`;

const strOrNull = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s || null;
};

// ---- Genres (aligned with src/lib/genres.js) ----
const GENRE_DEFS = [
  { slug: "afrobeats", name: "Afrobeats", match: /\bafro[\s-]*beats?\b|\bafro[\s-]*(?:fusion|pop|swing)\b|\bnaija\b/i, columnOnly: false },
  { slug: "dancehall", name: "Dancehall", match: /\bdance[\s-]*hall\b|\bbashment\b/i, columnOnly: false },
  { slug: "soca", name: "Soca", match: /\bsoca\b|\bcalypso\b/i, columnOnly: false },
  { slug: "reggae", name: "Reggae", match: /\breggae\b|\blovers[\s-]+rock\b|\broots[\s-]+(?:and|&|n)[\s-]+culture\b/i, columnOnly: false },
  { slug: "amapiano", name: "Amapiano", match: /\bama[\s-]*piano\b/i, columnOnly: false },
  { slug: "hip-hop", name: "Hip-Hop", match: null, columnOnly: true },
  { slug: "rnb", name: "R&B", match: null, columnOnly: true },
  { slug: "old-school", name: "Old School", match: null, columnOnly: true },
] as const;

const GENRE_BY_SLUG = new Map<string, { slug: string; name: string }>(
  GENRE_DEFS.map((g) => [g.slug, { slug: g.slug, name: g.name }]),
);

const slugify = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

export function eventGenres(ev: Record<string, unknown>): { slug: string; name: string }[] {
  const col = ev.genres ?? ev.genre_tags;
  if (Array.isArray(col)) {
    const out: { slug: string; name: string }[] = [];
    const seen = new Set<string>();
    for (const raw of col) {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!s) continue;
      const slug = slugify(s);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const known = GENRE_BY_SLUG.get(slug);
      out.push(known ?? { slug, name: s });
    }
    return out;
  }
  // Fallback keyword detection over title/category/special_details/description (never performers)
  const text = [ev.title, ev.category, ev.special_details, ev.description].map((x) => String(x ?? "")).join(" \n ");
  const hits: { slug: string; name: string; at: number }[] = [];
  for (const g of GENRE_DEFS) {
    if (g.columnOnly || !g.match) continue;
    const m = g.match.exec(text);
    if (m) hits.push({ slug: g.slug, name: g.name, at: m.index });
  }
  hits.sort((a, b) => a.at - b.at);
  return hits.map(({ slug, name }) => ({ slug, name }));
}

// ---- Lineup / Promoters (aligned with src/lib/lineup.js) ----
const isPlaceholderName = (n: string) => /^unnamed\s+(promoter|entertainer|host|sponsor|person)\b/i.test(n.trim());

export function parseNames(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof raw === "string") {
    const s = raw.trim();
    if (!s) return [];
    if (s.startsWith("[")) {
      try {
        const j = JSON.parse(s);
        if (Array.isArray(j)) raw = j;
      } catch { /* plain text */ }
    }
    if (typeof raw === "string") raw = s.split(/[,;\n|]+/);
  }
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of raw) {
    const name = String(typeof p === "string" ? p : (p as Record<string, unknown> | null)?.name ?? "").trim();
    if (!name || isPlaceholderName(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

// ---- Exact-flyer price rules ----
const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const FREE_RE = /\b(free|no\s+cover|complimentary)\b/i;

export type PublicTier = { name: string | null; price: number | null; notes: string | null };

export function publicPricingTiers(raw: unknown): PublicTier[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicTier[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const t = item as Record<string, unknown>;
    const name = strOrNull(t.name);
    const notes = strOrNull(t.notes);
    const p = typeof t.price === "number" ? t.price : typeof t.price === "string" && t.price.trim() !== "" ? Number(t.price) : NaN;
    const price = Number.isFinite(p) && p > 0 ? p : null;
    if (!name && price === null && !notes) continue;
    out.push({ name, price, notes });
  }
  return out;
}

/**
 * Price text copied exactly as stored.
 * Standing rule: never invent prices or tier labels, and never print "Free" unless the event's own
 * printed price text or tier explicitly says so. A $0 tier shows only its printed label; price > 0 shows $N.
 */
export function priceText(ev: Record<string, unknown>): string | null {
  const raw = strOrNull(ev.ticket_price_raw);
  if (raw) return raw;
  const tiers = publicPricingTiers(ev.ticket_pricing_tiers);
  const parts: string[] = [];
  for (const t of tiers) {
    const bits = [t.name ?? "", t.price !== null ? money(t.price) : "", t.notes ?? ""].filter(Boolean);
    if (bits.length) parts.push(bits.join(" "));
  }
  if (parts.length) return parts.join(" · ");
  const n = typeof ev.ticket_price === "number" ? ev.ticket_price : Number(ev.ticket_price ?? NaN);
  return ev.ticket_price !== null && ev.ticket_price !== undefined && Number.isFinite(n) && n > 0 ? money(n) : null;
}

/** True ONLY when the event's printed price text or tier explicitly says free / no cover / complimentary. */
export function isExplicitlyFree(ev: Record<string, unknown>): boolean {
  const raw = strOrNull(ev.ticket_price_raw);
  if (raw && FREE_RE.test(raw)) return true;
  if (Array.isArray(ev.ticket_pricing_tiers)) {
    for (const item of ev.ticket_pricing_tiers) {
      if (!item || typeof item !== "object") continue;
      const t = item as Record<string, unknown>;
      const name = strOrNull(t.name) ?? "";
      const notes = strOrNull(t.notes) ?? "";
      if (FREE_RE.test(name) || FREE_RE.test(notes)) return true;
    }
  }
  return false;
}

// ---- Public visibility (PostgREST query + in-code defense in depth) ----
export function publicVisibility(now: Date, extraAnd: string[] = []): Record<string, string> {
  const since = new Date(now.getTime() - 48 * 3600 * 1000).toISOString();
  const parts = [
    ...extraAnd,
    "or(is_hidden.is.null,is_hidden.eq.false)",
    "or(is_discontinued.is.null,is_discontinued.eq.false)",
    `or(status.is.null,status.eq.active,and(status.in.(cancelled,postponed),status_changed_at.gte.${since}))`,
  ];
  return { removed_at: "is.null", main_page_status: "eq.approved", moderation_status: "eq.approved", and: `(${parts.join(",")})` };
}

/** In-code check matching publicVisibility so unpublished/hidden/archived/removed rows can never leak. */
export function isPublicEvent(ev: Record<string, unknown>, now: Date): boolean {
  if (!ev || typeof ev !== "object") return false;
  if (ev.removed_at !== null && ev.removed_at !== undefined && ev.removed_at !== "") return false;
  if (ev.is_hidden === true) return false;
  if (ev.is_discontinued === true) return false;
  if (ev.main_page_status !== "approved") return false;
  if (ev.moderation_status !== "approved") return false;
  const status = ev.status ?? null;
  if (status === null || status === "" || status === "active") return true;
  if (status === "cancelled" || status === "postponed") {
    const changed = ev.status_changed_at ? new Date(String(ev.status_changed_at)).getTime() : NaN;
    return Number.isFinite(changed) && changed >= now.getTime() - 48 * 3600 * 1000;
  }
  return false;
}

// ---- Dates overlap helpers ----
export function eventDatesList(ev: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const d0 = dayOf(ev.event_date);
  if (d0) out.add(d0);
  if (Array.isArray(ev.event_dates)) {
    for (const item of ev.event_dates) {
      const d = dayOf(typeof item === "string" ? item : (item as Record<string, unknown> | null)?.date);
      if (d) out.add(d);
    }
  }
  return [...out].sort();
}

export function eventMatchesDateRange(ev: Record<string, unknown>, from: string | null, to: string | null): boolean {
  const start = dayOf(ev.event_date);
  const end = dayOf(ev.end_date) || start;
  const dates = eventDatesList(ev);
  if (!start && dates.length === 0) return false;
  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
  if (dates.some(inRange)) return true;
  if (start && end) {
    if (from && end < from) return false;
    if (to && start > to) return false;
    return true;
  }
  return false;
}

// ---- Strict allow-listed public projections ----
export function acceptsReserve(ev: Record<string, unknown>): boolean {
  if (ev.status === "cancelled") return false;
  return ev.rsvp_enabled === true || ev.sell_tickets === true;
}

const flyerOf = (ev: Record<string, unknown>): string | null =>
  strOrNull(ev.flyer_url) ?? strOrNull(ev.flyer_media_url);

export function toPublicSummary(ev: Record<string, unknown>) {
  const id = String(ev.id);
  const date = dayOf(ev.event_date) || null;
  const endDate = dayOf(ev.end_date) || null;
  const startTime = strOrNull(ev.start_time);
  const endTime = strOrNull(ev.end_time);
  return {
    id,
    title: strOrNull(ev.title),
    date,
    end_date: endDate,
    day_label: date ? dayLabel(date) : null,
    start_time: startTime,
    end_time: endTime,
    time: timeRange(startTime, endTime),
    event_tz: strOrNull(ev.event_tz) ?? TZ,
    venue: strOrNull(ev.venue),
    venue_address: strOrNull(ev.venue_address),
    genres: eventGenres(ev).map((g) => g.name),
    entertainers: parseNames(ev.performers),
    promoters: parseNames(ev.promoter),
    price: priceText(ev),
    free_explicit: isExplicitlyFree(ev),
    flyer_url: flyerOf(ev),
    status: strOrNull(ev.status) ?? "active",
    event_url: eventUrl(id),
    reserve_url: acceptsReserve(ev) ? reserveUrl(id) : null,
  };
}

export function toPublicDetail(ev: Record<string, unknown>) {
  const id = String(ev.id);
  const date = dayOf(ev.event_date) || null;
  const endDate = dayOf(ev.end_date) || null;
  const startTime = strOrNull(ev.start_time);
  const endTime = strOrNull(ev.end_time);
  const extracted = (ev.primary_extracted && typeof ev.primary_extracted === "object" && !Array.isArray(ev.primary_extracted))
    ? (ev.primary_extracted as Record<string, unknown>)
    : null;
  return {
    id,
    title: strOrNull(ev.title),
    date,
    end_date: endDate,
    event_dates: eventDatesList(ev),
    day_label: date ? dayLabel(date) : null,
    start_time: startTime,
    end_time: endTime,
    time: timeRange(startTime, endTime),
    event_tz: strOrNull(ev.event_tz) ?? TZ,
    venue: strOrNull(ev.venue),
    venue_address: strOrNull(ev.venue_address),
    entertainers: parseNames(ev.performers),
    promoters: parseNames(ev.promoter),
    price: priceText(ev),
    pricing_tiers: publicPricingTiers(ev.ticket_pricing_tiers),
    ticket_url: strOrNull(ev.ticket_url),
    free_explicit: isExplicitlyFree(ev),
    age_restriction: strOrNull(ev.age_restriction) ?? strOrNull(extracted?.age_restriction),
    dress_code: strOrNull(ev.dress_code) ?? strOrNull(extracted?.dress_code),
    special_details: strOrNull(ev.special_details),
    table_reservation_info: strOrNull(ev.table_reservation_info),
    genres: eventGenres(ev).map((g) => g.name),
    description: strOrNull(ev.description),
    flyer_url: flyerOf(ev),
    status: strOrNull(ev.status) ?? "active",
    rsvp_perk: strOrNull(ev.rsvp_perk),
    event_url: eventUrl(id),
    reserve_url: acceptsReserve(ev) ? reserveUrl(id) : null,
  };
}

// ---- Argument validation ----
export class ToolInputError extends Error {}

export type Args = Record<string, unknown>;
export function asArgs(v: unknown): Args {
  if (v === undefined || v === null) return {};
  if (typeof v !== "object" || Array.isArray(v)) throw new ToolInputError("arguments must be an object");
  return v as Args;
}
export function optBool(a: Args, k: string, dflt: boolean): boolean {
  const v = a[k];
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "boolean") throw new ToolInputError(`${k} must be true or false`);
  return v;
}
export function optInt(a: Args, k: string, dflt: number, min: number, max: number): number {
  const v = a[k];
  if (v === undefined || v === null) return dflt;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new ToolInputError(`${k} must be a whole number from ${min} to ${max}`);
  }
  return v;
}
export function optString(a: Args, k: string, max: number): string | null {
  const v = a[k];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw new ToolInputError(`${k} must be a string`);
  const s = v.trim();
  if (s.length > max) throw new ToolInputError(`${k} must be at most ${max} characters`);
  return s || null;
}
export function optDate(a: Args, k: string): string | null {
  const s = optString(a, k, 10);
  if (s === null) return null;
  if (!DATE_RE.test(s)) throw new ToolInputError(`${k} must be YYYY-MM-DD`);
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new ToolInputError(`${k} is not a valid calendar date`);
  }
  return s;
}
export function reqUuid(a: Args, k: string): string {
  const v = a[k];
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new ToolInputError(`${k} is required (a UUID)`);
  return v.toLowerCase();
}
