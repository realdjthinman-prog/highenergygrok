import { inList, PAGE_CAP } from "../db.ts";
import { asArgs, optBool, optUuid, passSeatClaimed, passUrl } from "../util.ts";
import type { Tool } from "./types.ts";

export const listPassLinks: Tool = {
  name: "list_pass_links",
  title: "List pass links",
  description:
    "Promoter pass links (highenergy.app/<name> or /p/<token>) with spots, claims and what's left. Open and paused links by default; " +
    "set include_closed for closed ones too. Optionally limit to one event.",
  inputSchema: {
    type: "object",
    properties: {
      event_id: { type: "string", format: "uuid" },
      include_closed: { type: "boolean", default: false },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run(raw, { db, now }) {
    const a = asArgs(raw);
    const eventId = optUuid(a, "event_id");
    const includeClosed = optBool(a, "include_closed", false);
    const q: Record<string, string | number> = {
      select: "id,event_id,slug,view_token,label,from_name,kind,status,tier_name,face_cents,due_cents,qty,per_account,hold,expires_at,created_at,closed_at",
      order: "created_at.desc",
      limit: 100,
    };
    if (eventId) q.event_id = `eq.${eventId}`;
    if (!includeClosed) q.status = "in.(open,paused)";
    const passes = await db.select("ticket_passes", q);
    if (!passes.length) return { count: 0, pass_links: [] };

    const passIds = passes.map((p) => String(p.id));
    const eventIds = [...new Set(passes.map((p) => String(p.event_id)))];
    const [events, seats] = await Promise.all([
      db.select("events", { select: "id,title", id: inList(eventIds) }),
      db.select("ticket_seats", { select: "pass_id,status,hold_until,holder_id", pass_id: inList(passIds), holder_id: "not.is.null", limit: PAGE_CAP }),
    ]);
    const titles = new Map(events.map((e) => [String(e.id), e.title ?? null]));
    const claimed = new Map<string, number>();
    for (const s of seats) if (passSeatClaimed(s, now)) claimed.set(String(s.pass_id), (claimed.get(String(s.pass_id)) ?? 0) + 1);

    const pass_links = passes.map((p) => {
      const qty = typeof p.qty === "number" ? p.qty : null;
      const c = claimed.get(String(p.id)) ?? 0;
      return {
        id: p.id,
        event_id: p.event_id,
        event_title: titles.get(String(p.event_id)) ?? null,
        slug: p.slug ?? null,
        label: p.label ?? null,
        from_name: p.from_name ?? null,
        url: passUrl(p.slug, p.view_token),
        kind: p.kind ?? null,
        status: p.status ?? null,
        tier_name: p.tier_name ?? null,
        price_cents: typeof p.due_cents === "number" ? p.due_cents : null,
        face_cents: typeof p.face_cents === "number" ? p.face_cents : null,
        quantity: qty,
        claimed_count: c,
        remaining: qty === null ? null : Math.max(0, qty - c),
        per_account: p.per_account ?? null,
        expires_at: p.expires_at ?? null,
        created_at: p.created_at ?? null,
      };
    });
    return { count: pass_links.length, pass_links, ...(seats.length >= PAGE_CAP ? { counts_truncated: true } : {}) };
  },
};
