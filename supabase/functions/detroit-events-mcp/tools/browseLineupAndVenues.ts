import { PAGE_CAP } from "../db.ts";
import {
  asArgs,
  detroitToday,
  eventGenres,
  eventMatchesDateRange,
  isPublicEvent,
  optInt,
  parseNames,
  PUBLIC_EVENT_SELECT,
  publicVisibility,
} from "../util.ts";
import type { Tool } from "./types.ts";

export const browseLineupAndVenues: Tool = {
  name: "browse_lineup_and_venues",
  title: "Browse Detroit genres, venues, and entertainers",
  description:
    "Deduplicated upcoming public genres, venues, and entertainers in Detroit with event counts so you can discover what's happening before calling search_events.",
  inputSchema: {
    type: "object",
    properties: {
      limit: { type: "integer", minimum: 1, maximum: 100, default: 50, description: "Max items per list (genres, venues, entertainers). Default 50." },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const limit = optInt(asArgs(raw), "limit", 50, 1, 100);
    const today = detroitToday(now);

    const rows = await db.select("events", {
      select: PUBLIC_EVENT_SELECT,
      ...publicVisibility(now, [`or(event_date.gte.${today},end_date.gte.${today})`]),
      order: "event_date.asc",
      limit: PAGE_CAP,
    });

    const events = rows.filter((ev) => isPublicEvent(ev, now) && eventMatchesDateRange(ev, today, null));

    const genreMap = new Map<string, { slug: string; name: string; event_count: number }>();
    const venueMap = new Map<string, { name: string; address: string | null; event_count: number }>();
    const entMap = new Map<string, { name: string; event_count: number }>();

    for (const ev of events) {
      // Genres (deduped per event)
      for (const g of eventGenres(ev)) {
        const cur = genreMap.get(g.slug);
        if (cur) cur.event_count += 1;
        else genreMap.set(g.slug, { slug: g.slug, name: g.name, event_count: 1 });
      }

      // Venue
      const venueName = typeof ev.venue === "string" ? ev.venue.trim() : "";
      if (venueName) {
        const key = venueName.toLowerCase();
        const addr = typeof ev.venue_address === "string" && ev.venue_address.trim() ? ev.venue_address.trim() : null;
        const cur = venueMap.get(key);
        if (cur) {
          cur.event_count += 1;
          if (!cur.address && addr) cur.address = addr;
        } else {
          venueMap.set(key, { name: venueName, address: addr, event_count: 1 });
        }
      }

      // Entertainers (parseNames already deduplicates within an event)
      for (const name of parseNames(ev.performers)) {
        const key = name.toLowerCase();
        const cur = entMap.get(key);
        if (cur) cur.event_count += 1;
        else entMap.set(key, { name, event_count: 1 });
      }
    }

    const byCountThenName = <T extends { name: string; event_count: number }>(a: T, b: T) =>
      b.event_count - a.event_count || a.name.localeCompare(b.name);

    return {
      as_of: today,
      upcoming_event_count: events.length,
      truncated: rows.length >= PAGE_CAP,
      genres: [...genreMap.values()].sort(byCountThenName).slice(0, limit),
      venues: [...venueMap.values()].sort(byCountThenName).slice(0, limit),
      entertainers: [...entMap.values()].sort(byCountThenName).slice(0, limit),
    };
  },
};
