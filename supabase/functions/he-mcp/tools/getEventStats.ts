import { isMissingTable, PAGE_CAP } from "../db.ts";
import { asArgs, passSeatClaimed, reqUuid, seatLive, ToolInputError } from "../util.ts";
import { EVENT_COLUMNS, eventSummary } from "./listEvents.ts";
import type { Tool } from "./types.ts";

const inc = (m: Record<string, number>, k: unknown) => {
  const key = k === null || k === undefined || k === "" ? "(none)" : String(k);
  m[key] = (m[key] ?? 0) + 1;
};

export const getEventStats: Tool = {
  name: "get_event_stats",
  title: "Event stats",
  description:
    "Ticket and RSVP numbers for one event: active seats vs the cap, check-ins, status and tier breakdown, money collected, " +
    "pass link totals and share-link touches. Counts only, no guest names or emails.",
  inputSchema: {
    type: "object",
    properties: { event_id: { type: "string", format: "uuid", description: "The event's id (from list_events)" } },
    required: ["event_id"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const id = reqUuid(asArgs(raw), "event_id");
    const evs = await db.select("events", { select: EVENT_COLUMNS, id: `eq.${id}`, removed_at: "is.null", limit: 1 });
    if (!evs.length) throw new ToolInputError(`No event with id ${id}`);
    const ev = evs[0];
    const [seats, passes, touches] = await Promise.all([
      db.select("ticket_seats", {
        select: "status,hold_until,entry_state,tier_name,paid_cents,refunded_cents,pass_id,holder_id",
        event_id: `eq.${id}`,
        limit: PAGE_CAP,
      }),
      db.select("ticket_passes", { select: "id,status,qty", event_id: `eq.${id}`, limit: PAGE_CAP }),
      db.select("share_touches", { select: "source,medium", event_id: `eq.${id}`, limit: PAGE_CAP }).catch((e) => {
        if (isMissingTable(e)) return null;
        throw e;
      }),
    ]);

    const byStatus: Record<string, number> = {};
    const byTier: Record<string, number> = {};
    let active = 0, checkedIn = 0, collected = 0, passClaimed = 0;
    for (const s of seats) {
      inc(byStatus, s.status);
      const isLive = seatLive(s.status, s.hold_until, now);
      if (isLive) {
        active++;
        inc(byTier, s.tier_name);
      }
      if (s.entry_state === "in") checkedIn++;
      if (s.status === "paid" || s.status === "refunded") collected += Number(s.paid_cents ?? 0) - Number(s.refunded_cents ?? 0);
      if (s.pass_id && passSeatClaimed(s, now)) passClaimed++;
    }
    const cap = typeof ev.rsvp_capacity === "number" ? ev.rsvp_capacity : null;

    let shares: Record<string, unknown> | null = null;
    if (touches) {
      const bySource: Record<string, number> = {};
      const byMedium: Record<string, number> = {};
      for (const t of touches) {
        inc(bySource, t.source);
        inc(byMedium, t.medium);
      }
      shares = { total: touches.length, by_source: bySource, by_medium: byMedium, ...(touches.length >= PAGE_CAP ? { truncated: true } : {}) };
    }

    return {
      event: eventSummary(ev),
      seats: {
        active,
        checked_in: checkedIn,
        cap,
        remaining: cap === null ? null : Math.max(0, cap - active),
        total_rows: seats.length,
        by_status: byStatus,
        active_by_tier: byTier,
        collected_cents: collected,
        ...(seats.length >= PAGE_CAP ? { truncated: true } : {}),
      },
      pass_links: {
        count: passes.length,
        open: passes.filter((p) => p.status === "open").length,
        total_spots: passes.reduce((n, p) => n + (typeof p.qty === "number" ? p.qty : 0), 0),
        total_claimed: passClaimed,
      },
      shares,
    };
  },
};
