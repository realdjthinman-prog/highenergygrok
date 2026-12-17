import type { Db } from "../db.ts";

export type ToolContext = { db: Db; now: Date };

export type Tool = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  run: (args: unknown, ctx: ToolContext) => Promise<Record<string, unknown>>;
};
