import type { Db } from "../db.ts";

export type ToolContext = { db: Db; now: Date };

/** One MCP tool. v2 write tools (create_pass_link, toggle_pass_link, create_event) plug in here with readOnlyHint: false. */
export type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: unknown, ctx: ToolContext) => Promise<Record<string, unknown>>;
};
