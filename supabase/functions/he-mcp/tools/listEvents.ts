import { inList, PAGE_CAP } from "../db.ts";
import { asArgs, dayOf, detroitToday, eventUrl, optBool, optInt, optString, seatLive } from "../util.ts";
import type { Tool } from "./types.ts";

export const EVENT_COLUMNS =
  "id,title,event_date,end_date,start_time,end_time,event_tz,venue,venue_address,rsvp_enabled,rsvp_capacity,sell_tickets,flyer_url,status,is_hidden,main_page_status,moderation_status";

export function eventSummary(ev: Record<string, unknown>) {
  return {
    id: ev.id,
    title: ev.title ?? null,
    event_date: dayOf(ev.event_date) || null,
    end_date: ev.end_date ?? null,
    start_time: ev.start_time ?? null,
    end_time: ev.end_time ?? null,
    event_tz: ev.event_tz ?? null,
    venue: ev.venue ?? null,
    venue_address: ev.venue_address ?? null,
    rsvp_enabled: ev.rsvp_enabled ?? null,
    rsvp_cap: ev.rsvp_capacity ?? null,
    sell_tickets: ev.sell_tickets ?? null,
    flyer_url: ev.flyer_url ?? null,
    status: ev.status ?? null,
    visibility: { is_hidden: ev.is_hidden ?? null, main_page_status: ev.main_page_status ?? null, moderation_status: ev.moderation_status ?? null },
    event_url: eventUrl(String(ev.id)),
  };
}

/** Strip characters that mean something to PostgREST's ilike / filter syntax. */
const cleanSearch = (s: string) => s.replace(/[*%,()\\]/g, " ").replace(/\s+/g, " ").trim();

export const listEvents: Tool = {
  name: "list_events",
  title: "List events",
  description:
    "Upcoming High Energy events (America/Detroit dates), soonest first, with live ticket/RSVP counts and open pass links. " +
    "Set include_past to also see past events (newest first). Removed events are never listed.",
  inputSchema: {
    type: "object",
    properties: {
      include_past: { type: "boolean", default: false, description: "Include past events" },
      limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
      search: { type: "string", maxLength: 100, description: "Case-insensitive match on the title" },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const a = asArgs(raw);
    const includePast = optBool(a, "include_past", false);
    const limit = optInt(a, "limit", 20, 1, 50);
    const search = optString(a, "search", 100);
    const today = detroitToday(now);
    const q: Record<string, string | number> = {
      select: EVENT_COLUMNS,
      removed_at: "is.null",
      order: includePast ? "event_date.desc,start_time.desc" : "event_date.asc,start_time.asc",
      limit,
    };
    if (!includePast) q.or = `(event_date.gte.${today},end_date.gte.${today})`;
    const term = search ? cleanSearch(search) : "";
    if (term) q.title = `ilike.*${term}*`;
    const rows = await db.select("events", q);
    const ids = rows.map((r) => String(r.id));
    const live = new Map<string, number>();
    const openPasses = new Map<string, number>();
    let truncated = false;
    if (ids.length) {
      const [seats, passes] = await Promise.all([
        db.select("ticket_seats", { select: "event_id,status,hold_until", event_id: inList(ids), status: "in.(reserved,paid,free,comp,pending,issued)", limit: PAGE_CAP }),
        db.select("ticket_passes", { select: "event_id", event_id: inList(ids), status: "eq.open", limit: PAGE_CAP }),
      ]);
      truncated = seats.length >= PAGE_CAP;
      for (const s of seats) if (seatLive(s.status, s.hold_until, now)) live.set(String(s.event_id), (live.get(String(s.event_id)) ?? 0) + 1);
      for (const p of passes) openPasses.set(String(p.event_id), (openPasses.get(String(p.event_id)) ?? 0) + 1);
    }
    const events = rows.map((ev) => {
      const base = eventSummary(ev);
      const active = live.get(String(ev.id)) ?? 0;
      const cap = typeof ev.rsvp_capacity === "number" ? ev.rsvp_capacity : null;
      return { ...base, active_seats: active, remaining: cap === null ? null : Math.max(0, cap - active), open_pass_links: openPasses.get(String(ev.id)) ?? 0 };
    });
    return { today, count: events.length, events, ...(truncated ? { counts_truncated: true } : {}) };
  },
};
