import {
  asArgs,
  isPublicEvent,
  PUBLIC_EVENT_SELECT,
  publicVisibility,
  reqUuid,
  ToolInputError,
  toPublicDetail,
} from "../util.ts";
import type { Tool } from "./types.ts";

export const getEvent: Tool = {
  name: "get_event",
  title: "Get public event details",
  description:
    "Full public details for a single published Detroit event by UUID: title, dates, times, venue, address, entertainers, promoters, " +
    "printed price & tiers, age restriction, dress code, genres, description, flyer URL, official event link, and reserve link (only when RSVPs or tickets are enabled).",
  inputSchema: {
    type: "object",
    properties: {
      event_id: { type: "string", format: "uuid", description: "Event UUID" },
    },
    required: ["event_id"],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const id = reqUuid(asArgs(raw), "event_id");
    const rows = await db.select("events", {
      select: PUBLIC_EVENT_SELECT,
      id: `eq.${id}`,
      ...publicVisibility(now),
      limit: 1,
    });
    const row = rows[0];
    if (!row || !isPublicEvent(row, now)) {
      throw new ToolInputError("Event not found");
    }
    return { event: toPublicDetail(row) };
  },
};
