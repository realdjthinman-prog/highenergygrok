import { PAGE_CAP } from "../db.ts";
import {
  addDays,
  asArgs,
  dayOf,
  detroitWeekendRange,
  eventMatchesDateRange,
  isPublicEvent,
  PUBLIC_EVENT_SELECT,
  publicVisibility,
  toPublicSummary,
} from "../util.ts";
import type { Tool } from "./types.ts";

export const thisWeekend: Tool = {
  name: "this_weekend",
  title: "Detroit this weekend",
  description:
    "Upcoming public Detroit events for the current/next weekend (Thu–Sun in America/Detroit local time: Mon–Wed returns upcoming Thu–Sun; Thu–Sun returns today through Sun). " +
    "Returns structured events plus a clean shareable summary with official highenergy.app links.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    asArgs(raw);
    const { today, from, to, range_label } = detroitWeekendRange(now);
    const untilExclusive = addDays(to, 1);

    const rows = await db.select("events", {
      select: PUBLIC_EVENT_SELECT,
      ...publicVisibility(now, [
        `or(event_date.gte.${from},end_date.gte.${from})`,
        `event_date.lt.${untilExclusive}`,
      ]),
      order: "event_date.asc,start_time.asc",
      limit: PAGE_CAP,
    });

    const matched = rows
      .filter((ev) => isPublicEvent(ev, now))
      .filter((ev) => eventMatchesDateRange(ev, from, to))
      .sort((x, y) => {
        const dx = dayOf(x.event_date);
        const dy = dayOf(y.event_date);
        if (dx !== dy) return dx.localeCompare(dy);
        return String(x.start_time ?? "").localeCompare(String(y.start_time ?? ""));
      });

    const events = matched.map(toPublicSummary);

    const header = `Detroit This Weekend · ${range_label}`;
    const blocks = events.map((ev) => {
      const line1 = [ev.day_label, ev.title].filter(Boolean).join(" · ");
      const line2 = [ev.time, ev.venue].filter(Boolean).join(" · ");
      return [line1, line2, ev.price, ev.event_url.replace(/^https:\/\//, "")].filter(Boolean).join("\n");
    });
    const summary = events.length ? [header, ...blocks].join("\n\n") : `${header}\n\nNo public events listed for this weekend yet.`;

    return {
      today,
      from,
      to,
      range_label,
      count: events.length,
      events,
      summary,
    };
  },
};
