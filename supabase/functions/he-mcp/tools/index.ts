import { getEventStats } from "./getEventStats.ts";
import { listEvents } from "./listEvents.ts";
import { listPassLinks } from "./listPassLinks.ts";
import type { Tool } from "./types.ts";
import { weekendRoundup } from "./weekendRoundup.ts";

/** The tool registry, in the fixed order tools/list returns. Add v2 write tools here. */
export const TOOLS: readonly Tool[] = Object.freeze([listEvents, getEventStats, listPassLinks, weekendRoundup]);
export const toolByName = (name: string) => TOOLS.find((t) => t.name === name);
