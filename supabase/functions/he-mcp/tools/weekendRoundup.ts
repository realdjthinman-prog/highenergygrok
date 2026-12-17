import { addDays, asArgs, dayLabel, dayOf, detroitToday, eventUrl, optInt, priceText, publicVisibility, timeLabel } from "../util.ts";
import type { Tool } from "./types.ts";

export const weekendRoundup: Tool = {
  name: "weekend_roundup",
  title: "Weekend roundup",
  description:
    "Public upcoming events for the next N days (America/Detroit dates, today included) as structured items plus a ready-to-share text. " +
    "Prices are copied exactly as stored: no price is shown when none is printed, and 'Free' only appears when the event's own text says it.",
  inputSchema: {
    type: "object",
    properties: { days: { type: "integer", minimum: 1, maximum: 30, default: 7 } },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const days = optInt(asArgs(raw), "days", 7, 1, 30);
    const from = detroitToday(now);
    const until = addDays(from, days); // exclusive
    const rows = await db.select("events", {
      select: "id,title,event_date,start_time,end_time,venue,venue_address,flyer_url,ticket_price,ticket_price_raw,ticket_pricing_tiers",
      ...publicVisibility(now, [`event_date.gte.${from}`, `event_date.lt.${until}`]),
      order: "event_date.asc,start_time.asc",
      limit: 100,
    });
    // the window is checked again on the stored calendar date (first 10 characters), the same way the feed reads it
    const items = rows
      .filter((ev) => {
        const d = dayOf(ev.event_date);
        return d >= from && d < until;
      })
      .map((ev) => {
        const date = dayOf(ev.event_date);
        const start = ev.start_time ? timeLabel(ev.start_time) : "";
        const end = ev.end_time ? timeLabel(ev.end_time) : "";
        return {
          id: ev.id,
          title: ev.title ?? null,
          date,
          day_label: dayLabel(date),
          time: start ? (end ? `${start}–${end}` : start) : null,
          venue: ev.venue ?? null,
          venue_address: ev.venue_address ?? null,
          price: priceText(ev),
          flyer_url: ev.flyer_url ?? null,
          url: eventUrl(String(ev.id)),
        };
      });
    const header = `High Energy · ${dayLabel(from)} – ${dayLabel(addDays(until, -1))}`;
    const blocks = items.map((it) => {
      const line2 = [it.time, it.venue].filter(Boolean).join(" · ");
      return [`${it.day_label} · ${it.title ?? ""}`.trim(), line2, it.price, it.url.replace(/^https:\/\//, "")].filter(Boolean).join("\n");
    });
    const text = items.length ? [header, ...blocks].join("\n\n") : `${header}\n\nNo events listed yet.`;
    return { from, until_exclusive: until, days, count: items.length, items, text };
  },
};
