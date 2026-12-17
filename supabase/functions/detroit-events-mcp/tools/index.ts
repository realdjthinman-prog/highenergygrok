import { browseLineupAndVenues } from "./browseLineupAndVenues.ts";
import { getEvent } from "./getEvent.ts";
import { searchEvents } from "./searchEvents.ts";
import { thisWeekend } from "./thisWeekend.ts";
import type { Tool } from "./types.ts";

/** Public discovery tool registry in fixed order. */
export const TOOLS: readonly Tool[] = Object.freeze([
  searchEvents,
  thisWeekend,
  getEvent,
  browseLineupAndVenues,
]);

export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);
