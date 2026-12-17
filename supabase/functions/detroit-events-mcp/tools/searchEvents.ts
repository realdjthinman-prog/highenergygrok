import { PAGE_CAP } from "../db.ts";
import {
  asArgs,
  dayOf,
  detroitToday,
  eventGenres,
  eventMatchesDateRange,
  isExplicitlyFree,
  isPublicEvent,
  optBool,
  optDate,
  optInt,
  optString,
  parseNames,
  PUBLIC_EVENT_SELECT,
  publicVisibility,
  ToolInputError,
  toPublicSummary,
} from "../util.ts";
import type { Tool } from "./types.ts";

function matchesQuery(ev: Record<string, unknown>, q: string): boolean {
  const needle = q.toLowerCase();
  const hay = [
    ev.title,
    ev.venue,
    ev.venue_address,
    parseNames(ev.performers).join(" "),
    typeof ev.performers === "string" ? ev.performers : "",
    ev.description,
  ]
    .map((v) => String(v ?? "").toLowerCase())
    .join(" ");
  return hay.includes(needle);
}

function matchesGenre(ev: Record<string, unknown>, genre: string): boolean {
  const needle = genre.toLowerCase().trim();
  const slugNeedle = needle.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const genres = eventGenres(ev);
  if (genres.some((g) => g.slug === slugNeedle || g.name.toLowerCase().includes(needle) || g.slug.includes(slugNeedle))) {
    return true;
  }
  const title = String(ev.title ?? "").toLowerCase();
  return title.includes(needle);
}

export const searchEvents: Tool = {
  name: "search_events",
  title: "Search Detroit public events",
  description:
    "Search upcoming public Detroit events on highenergy.app (America/Detroit dates). Filter by text query (title, venue, address, entertainers, description), " +
    "genre, date_from/date_to (YYYY-MM-DD), or free_only (only events whose printed price/tier explicitly says free). " +
    "Prices are copied verbatim; never invent prices or assume free.",
  inputSchema: {
    type: "object",
    properties: {
      query: { type: "string", maxLength: 100, description: "Case-insensitive search across title, venue, address, entertainers, and description" },
      genre: { type: "string", maxLength: 50, description: "Genre filter (e.g. Afrobeats, Dancehall, Soca, Reggae, Amapiano, Hip-Hop, R&B)" },
      date_from: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Start date inclusive (YYYY-MM-DD, America/Detroit). Defaults to today." },
      date_to: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "End date inclusive (YYYY-MM-DD, America/Detroit)." },
      free_only: { type: "boolean", default: false, description: "If true, return only events whose printed price text or tier explicitly says free / no cover / complimentary." },
      limit: { type: "integer", minimum: 1, maximum: 30, default: 15, description: "Maximum number of events to return (default 15, max 30)." },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const a = asArgs(raw);
    const query = optString(a, "query", 100);
    const genre = optString(a, "genre", 50);
    const dateFrom = optDate(a, "date_from");
    const dateTo = optDate(a, "date_to");
    const freeOnly = optBool(a, "free_only", false);
    const limit = optInt(a, "limit", 15, 1, 30);

    const today = detroitToday(now);
    const effectiveFrom = dateFrom && dateFrom > today ? dateFrom : today;
    if (dateTo && dateTo < effectiveFrom) {
      throw new ToolInputError("date_to must be on or after the effective start date");
    }

    const extraAnd = [`or(event_date.gte.${effectiveFrom},end_date.gte.${effectiveFrom})`];
    if (dateTo) extraAnd.push(`event_date.lte.${dateTo}T23:59:59Z`);

    const rows = await db.select("events", {
      select: PUBLIC_EVENT_SELECT,
      ...publicVisibility(now, extraAnd),
      order: "event_date.asc,start_time.asc",
      limit: PAGE_CAP,
    });

    const filtered = rows
      .filter((ev) => isPublicEvent(ev, now))
      .filter((ev) => eventMatchesDateRange(ev, effectiveFrom, dateTo))
      .filter((ev) => !query || matchesQuery(ev, query))
      .filter((ev) => !genre || matchesGenre(ev, genre))
      .filter((ev) => !freeOnly || isExplicitlyFree(ev))
      .sort((x, y) => {
        const dx = dayOf(x.event_date);
        const dy = dayOf(y.event_date);
        if (dx !== dy) return dx.localeCompare(dy);
        return String(x.start_time ?? "").localeCompare(String(y.start_time ?? ""));
      });

    const events = filtered.slice(0, limit).map(toPublicSummary);
    return {
      today,
      filters: {
        query,
        genre,
        date_from: effectiveFrom,
        date_to: dateTo,
        free_only: freeOnly,
        limit,
      },
      count: events.length,
      total_matching: filtered.length,
      truncated: filtered.length > limit || rows.length >= PAGE_CAP,
      events,
    };
  },
};
