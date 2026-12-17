/** Dates, labels and argument checks shared by the tools. Times and "today" are America/Detroit. */
export const SITE = "https://highenergy.app";
export const TZ = "America/Detroit";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,29}$/;

/** Today's calendar date in Detroit, YYYY-MM-DD. */
export function detroitToday(now: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

export function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** The stored calendar date (first 10 characters), never converted through a time zone (same rule as src/lib/feed.js). */
export const dayOf = (v: unknown) => (v ? String(v).slice(0, 10) : "");

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-01-07" -> "Thu Jan 7" */
export function dayLabel(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${WD[dt.getUTCDay()]} ${MO[m - 1]} ${d}`;
}

/** "21:00" -> "9PM", "21:30" -> "9:30PM", "00:00" -> "12AM". Anything else is returned as stored. */
export function timeLabel(t: unknown): string {
  const s = String(t ?? "").trim();
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(s);
  if (!m) return s;
  const h = Number(m[1]);
  const ap = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m[2] === "00" ? `${h12}${ap}` : `${h12}:${m[2]}${ap}`;
}

export const eventUrl = (id: string) => `${SITE}/e/${id}`;

/** Named pass -> highenergy.app/<name> (root short link); token pass -> highenergy.app/p/<token>. */
export function passUrl(slug: unknown, token: unknown): string | null {
  if (typeof slug === "string" && SLUG_RE.test(slug)) return `${SITE}/${slug}`;
  if (typeof token === "string" && token) return `${SITE}/p/${token}`;
  return null;
}

/** A seat that holds a spot right now (public.tkt_live). */
export function seatLive(status: unknown, holdUntil: unknown, now: Date): boolean {
  if (status === "reserved" || status === "paid" || status === "free" || status === "comp") return true;
  if (status === "pending" || status === "issued") return !!holdUntil && new Date(String(holdUntil)).getTime() > now.getTime();
  return false;
}

/** A pass seat that counts as claimed (tkt_pass_stats: someone holds it and it is paid/comp/free or a running checkout). */
export function passSeatClaimed(s: Record<string, unknown>, now: Date): boolean {
  if (!s.holder_id) return false;
  if (s.status === "paid" || s.status === "comp" || s.status === "free") return true;
  return s.status === "pending" && !!s.hold_until && new Date(String(s.hold_until)).getTime() > now.getTime();
}

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;

/**
 * Price text exactly as the event stores it. Standing rule: never invent a price and never print "Free" unless the
 * stored text itself says so. A tier with price 0 shows only its own printed label; a price shows only when > 0.
 * -> null when nothing is printed.
 */
export function priceText(ev: Record<string, unknown>): string | null {
  const raw = typeof ev.ticket_price_raw === "string" ? ev.ticket_price_raw.trim() : "";
  if (raw) return raw;
  const tiers = Array.isArray(ev.ticket_pricing_tiers) ? (ev.ticket_pricing_tiers as Record<string, unknown>[]) : [];
  const parts: string[] = [];
  for (const t of tiers) {
    if (!t || typeof t !== "object") continue;
    const name = typeof t.name === "string" ? t.name.trim() : "";
    const notes = typeof t.notes === "string" ? t.notes.trim() : "";
    const p = typeof t.price === "number" ? t.price : typeof t.price === "string" && t.price.trim() !== "" ? Number(t.price) : NaN;
    const bits = [name, Number.isFinite(p) && p > 0 ? money(p) : "", notes].filter(Boolean);
    if (bits.length) parts.push(bits.join(" "));
  }
  if (parts.length) return parts.join(" · ");
  const n = typeof ev.ticket_price === "number" ? ev.ticket_price : Number(ev.ticket_price ?? NaN);
  return ev.ticket_price !== null && ev.ticket_price !== undefined && Number.isFinite(n) && n > 0 ? money(n) : null;
}

// ---- argument checks (bad input is a tool error the model can correct, not a protocol error) ----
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
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new ToolInputError(`${k} must be a whole number from ${min} to ${max}`);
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
export function optUuid(a: Args, k: string): string | null {
  const v = a[k];
  if (v === undefined || v === null || v === "") return null;
  if (typeof v !== "string" || !UUID_RE.test(v)) throw new ToolInputError(`${k} must be a UUID`);
  return v.toLowerCase();
}
export function reqUuid(a: Args, k: string): string {
  const v = optUuid(a, k);
  if (!v) throw new ToolInputError(`${k} is required (a UUID)`);
  return v;
}

/** PostgREST visibility rules of the public feed (src/lib/feed.js visibilityFilters), as query params. */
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
