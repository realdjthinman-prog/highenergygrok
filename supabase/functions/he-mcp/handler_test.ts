/**
 * he-mcp tests. Runs under both runtimes with no network:
 *   node supabase/functions/he-mcp/handler_test.ts      (wired into npm test; Node 22.18+ strips the types)
 *   cd supabase/functions && deno test -A he-mcp/       (the repo's Deno test convention)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./handler.ts";
import type { Deps } from "./handler.ts";
import { checkAuth, tokenMatches } from "./auth.ts";
import { addDays, dayLabel, detroitToday, priceText, timeLabel } from "./util.ts";

const TOKEN = "t".repeat(40);
const SUPA = "https://proj.supabase.co";
const SERVICE_KEY = "service-role-test-key";
const EV1 = "6a718b46-53f1-43d3-9efb-83a51376f364";
const EV2 = "9fc049cf-ee22-43af-9c8a-c61ebc38e6f3";
const P1 = "11111111-1111-4111-8111-111111111111";
const P2 = "22222222-2222-4222-8222-222222222222";
// 2026-12-18 03:30 UTC = Thu Dec 17, 10:30 PM in Detroit
const NOW = new Date("2026-12-18T03:30:00Z");
const FUTURE = "2027-01-01T00:00:00Z";
const PAST = "2026-12-01T00:00:00Z";

type Call = { table: string; params: URLSearchParams; headers: Headers };
type Tables = Record<string, ((p: URLSearchParams) => unknown) | unknown[]>;

function mockFetch(tables: Tables, calls: Call[]): typeof fetch {
  // deno-lint-ignore require-await -- must match fetch's async signature
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    assert.ok(u.pathname.startsWith("/rest/v1/"), "only PostgREST reads");
    assert.equal(init?.method ?? "GET", "GET", "read-only: GET only");
    const table = u.pathname.slice("/rest/v1/".length);
    calls.push({ table, params: u.searchParams, headers: new Headers(init?.headers) });
    const t = tables[table];
    if (t === undefined) return new Response(JSON.stringify({ code: "PGRST205", message: "Could not find the table" }), { status: 404 });
    const body = typeof t === "function" ? t(u.searchParams) : t;
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

function setup(tables: Tables = {}, env: Record<string, string | undefined> = {}) {
  const calls: Call[] = [];
  const e: Record<string, string | undefined> = { HE_MCP_TOKEN: TOKEN, SUPABASE_URL: SUPA, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY, ...env };
  const deps: Deps = { fetch: mockFetch(tables, calls), env: (k) => e[k], now: () => NOW };
  return { handler: createHandler(deps), calls };
}

function post(body: unknown, { token = TOKEN as string | null, headers = {} as Record<string, string> } = {}) {
  const h: Record<string, string> = { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers };
  if (token !== null) h.Authorization = `Bearer ${token}`;
  return new Request("http://localhost/he-mcp", { method: "POST", headers: h, body: typeof body === "string" ? body : JSON.stringify(body) });
}

async function rpc(handler: (r: Request) => Promise<Response>, method: string, params?: unknown, id: number | string = 1) {
  const res = await handler(post({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }));
  return { status: res.status, body: await res.json() };
}

async function call(handler: (r: Request) => Promise<Response>, name: string, args?: unknown) {
  const { status, body } = await rpc(handler, "tools/call", { name, ...(args === undefined ? {} : { arguments: args }) });
  assert.equal(status, 200);
  assert.ok(body.result, JSON.stringify(body));
  // deno-lint-ignore no-explicit-any -- test assertions read arbitrary result fields
  return body.result as { isError: boolean; structuredContent: any; content: { type: string; text: string }[]; resultType: string };
}

// ---------------- auth ----------------
test("auth: missing Authorization header -> 401", async () => {
  const { handler, calls } = setup();
  const res = await handler(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: null }));
  assert.equal(res.status, 401);
  assert.match(res.headers.get("www-authenticate") ?? "", /Bearer/);
  assert.equal(calls.length, 0);
});

test("auth: wrong token -> 401, and a non-Bearer scheme -> 401", async () => {
  const { handler } = setup();
  assert.equal((await handler(post({ jsonrpc: "2.0", id: 1, method: "ping" }, { token: "x".repeat(40) }))).status, 401);
  assert.equal((await handler(post({ jsonrpc: "2.0", id: 1, method: "ping" }, { token: TOKEN.slice(0, -1) }))).status, 401);
  const basic = new Request("http://localhost/he-mcp", { method: "POST", headers: { Authorization: `Basic ${TOKEN}` }, body: "{}" });
  assert.equal((await handler(basic)).status, 401);
});

test("auth: HE_MCP_TOKEN unset, empty or too short -> 503 (fail closed), even with a matching header", async () => {
  for (const v of [undefined, "", "   ", "short-token"]) {
    const { handler, calls } = setup({}, { HE_MCP_TOKEN: v });
    const res = await handler(post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { token: v || "anything" }));
    assert.equal(res.status, 503, `token=${JSON.stringify(v)}`);
    const body = await res.json();
    assert.ok(!JSON.stringify(body).includes(SERVICE_KEY));
    assert.equal(calls.length, 0);
  }
});

test("auth: correct token passes; tokenMatches is exact", async () => {
  assert.equal(await tokenMatches(TOKEN, TOKEN), true);
  assert.equal(await tokenMatches(TOKEN + "x", TOKEN), false);
  assert.equal(await tokenMatches("", TOKEN), false);
  assert.deepEqual(await checkAuth(`bearer ${TOKEN}`, TOKEN), { ok: true });
  const { handler } = setup();
  const { status, body } = await rpc(handler, "ping");
  assert.equal(status, 200);
  assert.deepEqual(body, { jsonrpc: "2.0", id: 1, result: {} });
});

test("http: GET -> 405, bad JSON -> 400 parse error, batch -> 400", async () => {
  const { handler } = setup();
  const g = await handler(new Request("http://localhost/he-mcp", { method: "GET", headers: { Authorization: `Bearer ${TOKEN}` } }));
  assert.equal(g.status, 405);
  assert.equal(g.headers.get("allow"), "POST");
  const bad = await handler(post("{not json"));
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error.code, -32700);
  const batch = await handler(post([{ jsonrpc: "2.0", id: 1, method: "ping" }]));
  assert.equal(batch.status, 400);
});

// ---------------- protocol ----------------
test("mcp: initialize negotiates a legacy version and advertises tools", async () => {
  const { handler, calls } = setup({}, { SUPABASE_URL: undefined, SUPABASE_SERVICE_ROLE_KEY: undefined });
  const { body } = await rpc(handler, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.equal(body.result.protocolVersion, "2025-06-18");
  assert.deepEqual(body.result.capabilities, { tools: { listChanged: false } });
  assert.equal(body.result.serverInfo.name, "high-energy-mcp");
  const odd = await rpc(handler, "initialize", { protocolVersion: "1999-01-01" });
  assert.equal(odd.body.result.protocolVersion, "2025-11-25");
  assert.equal(calls.length, 0, "no database needed");
});

test("mcp: notifications/initialized -> 202 with no body", async () => {
  const { handler } = setup();
  const res = await handler(post({ jsonrpc: "2.0", method: "notifications/initialized" }));
  assert.equal(res.status, 202);
  assert.equal(await res.text(), "");
});

test("mcp: tools/list returns the 4 read-only tools in a fixed order", async () => {
  const { handler } = setup();
  const { body } = await rpc(handler, "tools/list");
  const names = body.result.tools.map((t: { name: string }) => t.name);
  assert.deepEqual(names, ["list_events", "get_event_stats", "list_pass_links", "weekend_roundup"]);
  for (const t of body.result.tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(t.annotations.readOnlyHint, true);
  }
  assert.equal(body.result.resultType, "complete");
});

test("mcp: server/discover (2026-07-28) and unsupported versions", async () => {
  const { handler } = setup();
  const meta = { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } };
  const { body } = await rpc(handler, "server/discover", meta);
  assert.ok(body.result.supportedVersions.includes("2026-07-28"));
  assert.equal(body.result._meta["io.modelcontextprotocol/serverInfo"].name, "high-energy-mcp");
  const bad = await rpc(handler, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "1900-01-01" } });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, -32022);
  assert.equal(bad.body.error.data.requested, "1900-01-01");
  const hdr = await handler(post({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { headers: { "MCP-Protocol-Version": "1900-01-01" } }));
  assert.equal(hdr.status, 400);
});

test("mcp: unknown method -> -32601; unknown tool -> -32602; bad arguments -> isError result", async () => {
  const { handler } = setup();
  const m = await rpc(handler, "resources/list");
  assert.equal(m.body.error.code, -32601);
  const t = await rpc(handler, "tools/call", { name: "drop_tables", arguments: {} });
  assert.equal(t.body.error.code, -32602);
  const r = await call(handler, "get_event_stats", { event_id: "not-a-uuid" });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /UUID/);
  const l = await call(handler, "list_events", { limit: 51 });
  assert.equal(l.isError, true);
  const invalid = await rpc(handler, "x", undefined, 5);
  assert.equal(invalid.body.id, 5);
});

test("mcp: missing database secrets -> tool error, not a crash", async () => {
  const { handler } = setup({}, { SUPABASE_SERVICE_ROLE_KEY: undefined });
  const r = await call(handler, "list_events");
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /SUPABASE_SERVICE_ROLE_KEY/);
});

test("mcp: a database error is reported without leaking the service key", async () => {
  const { handler } = setup({ events: () => new Response(JSON.stringify({ code: "42501", message: "permission denied" }), { status: 401 }) });
  const r = await call(handler, "list_events");
  assert.equal(r.isError, true);
  assert.ok(!r.content[0].text.includes(SERVICE_KEY));
});

// ---------------- list_events ----------------
test("list_events: Detroit 'today', filters, counts and service-key headers", async () => {
  const { handler, calls } = setup({
    events: [
      { id: EV2, title: "AFROXMAS PARTY", event_date: "2026-12-18 00:00:00+00", start_time: "22:00", venue: "Club", rsvp_capacity: 30, flyer_url: "https://f/x.jpg", is_hidden: false },
      { id: EV1, title: "AFRO Plus Dancehall", event_date: "2027-01-07 00:00:00+00", start_time: "21:00", end_time: "02:00", rsvp_capacity: null },
    ],
    ticket_seats: [
      { event_id: EV2, status: "paid", hold_until: null },
      { event_id: EV2, status: "free", hold_until: null },
      { event_id: EV2, status: "pending", hold_until: FUTURE },
      { event_id: EV2, status: "pending", hold_until: PAST },
      { event_id: EV1, status: "issued", hold_until: FUTURE },
    ],
    ticket_passes: [{ event_id: EV1 }, { event_id: EV1 }],
  });
  const r = await call(handler, "list_events", { search: "afro*,(x)" });
  assert.equal(r.isError, false);
  const s = r.structuredContent;
  assert.equal(s.today, "2026-12-17");
  assert.equal(s.count, 2);
  const [a, b] = s.events;
  assert.equal(a.event_date, "2026-12-18");
  assert.equal(a.event_url, `https://highenergy.app/e/${EV2}`);
  assert.equal(a.active_seats, 3);
  assert.equal(a.remaining, 27);
  assert.equal(a.rsvp_cap, 30);
  assert.equal(b.active_seats, 1);
  assert.equal(b.remaining, null);
  assert.equal(b.open_pass_links, 2);
  const ev = calls.find((c) => c.table === "events")!;
  assert.equal(ev.params.get("or"), "(event_date.gte.2026-12-17,end_date.gte.2026-12-17)");
  assert.equal(ev.params.get("removed_at"), "is.null");
  assert.equal(ev.params.get("limit"), "20");
  assert.equal(ev.params.get("title"), "ilike.*afro x*");
  assert.equal(ev.headers.get("apikey"), SERVICE_KEY);
  assert.equal(ev.headers.get("authorization"), `Bearer ${SERVICE_KEY}`);
  assert.ok(!JSON.stringify(s).includes("@"), "no emails");
});

test("list_events: empty result skips the count queries; include_past drops the date filter", async () => {
  const { handler, calls } = setup({ events: [] });
  const r = await call(handler, "list_events", { include_past: true, limit: 50 });
  assert.deepEqual(r.structuredContent.events, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params.get("or"), null);
  assert.equal(calls[0].params.get("order"), "event_date.desc,start_time.desc");
  assert.equal(calls[0].params.get("limit"), "50");
});

// ---------------- get_event_stats ----------------
test("get_event_stats: seats, check-ins, tiers, money, passes and shares (no PII)", async () => {
  const { handler } = setup({
    events: [{ id: EV1, title: "AFRO Plus Dancehall", event_date: "2027-01-07 00:00:00+00", rsvp_capacity: 30 }],
    ticket_seats: [
      { status: "paid", tier_name: "Birthday Package", paid_cents: 12000, refunded_cents: 0, entry_state: "in", holder_id: "u1" },
      { status: "free", tier_name: "Free RSVP", paid_cents: 0, refunded_cents: 0, entry_state: "never", holder_id: "u2" },
      { status: "free", tier_name: null, entry_state: "never", pass_id: P1, holder_id: "u3" },
      { status: "pending", hold_until: FUTURE, entry_state: "never", pass_id: P1, holder_id: "u4" },
      { status: "issued", hold_until: FUTURE, entry_state: "never", pass_id: P1, holder_id: null },
      { status: "refunded", paid_cents: 5000, refunded_cents: 5000, entry_state: "never" },
      { status: "expired", hold_until: PAST, entry_state: "never" },
    ],
    ticket_passes: [{ id: P1, status: "open", qty: 30 }, { id: P2, status: "closed", qty: null }],
    share_touches: [{ source: "instagram", medium: "social" }, { source: "instagram", medium: "social" }, { source: null, medium: "sms" }],
  });
  const r = await call(handler, "get_event_stats", { event_id: EV1.toUpperCase() });
  assert.equal(r.isError, false);
  const s = r.structuredContent;
  assert.equal(s.event.id, EV1);
  assert.equal(s.seats.active, 5);
  assert.equal(s.seats.checked_in, 1);
  assert.equal(s.seats.remaining, 25);
  assert.equal(s.seats.collected_cents, 12000);
  assert.equal(s.seats.by_status.free, 2);
  assert.equal(s.seats.active_by_tier["(none)"], 3);
  assert.deepEqual(s.pass_links, { count: 2, open: 1, total_spots: 30, total_claimed: 2 });
  assert.equal(s.shares.total, 3);
  assert.equal(s.shares.by_source.instagram, 2);
  assert.ok(!JSON.stringify(s).includes("u1"), "holder ids are not returned");
});

test("get_event_stats: unknown event -> isError; missing share_touches table -> shares null", async () => {
  const empty = setup({ events: [] });
  const r = await call(empty.handler, "get_event_stats", { event_id: EV1 });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /No event/);
  const noShares = setup({ events: [{ id: EV1, title: "X", event_date: "2027-01-07", rsvp_capacity: null }], ticket_seats: [], ticket_passes: [] });
  const r2 = await call(noShares.handler, "get_event_stats", { event_id: EV1 });
  assert.equal(r2.isError, false);
  assert.equal(r2.structuredContent.shares, null);
  assert.equal(r2.structuredContent.seats.remaining, null);
  assert.equal(r2.structuredContent.seats.active, 0);
});

// ---------------- list_pass_links ----------------
test("list_pass_links: urls, claims, remaining and default open/paused filter", async () => {
  const { handler, calls } = setup({
    ticket_passes: [
      { id: P1, event_id: EV1, slug: "afro-jan7", view_token: "A".repeat(32), kind: "link", status: "open", qty: 30, due_cents: 0, face_cents: 0, expires_at: "2027-01-08 07:00:00+00" },
      { id: P2, event_id: EV1, slug: null, view_token: "B".repeat(32), kind: "person", status: "paused", qty: 2, due_cents: null, face_cents: null },
    ],
    events: [{ id: EV1, title: "AFRO Plus Dancehall" }],
    ticket_seats: [
      { pass_id: P1, status: "free", holder_id: "u1" },
      { pass_id: P1, status: "pending", hold_until: PAST, holder_id: "u2" },
      { pass_id: P2, status: "comp", holder_id: "u3" },
      { pass_id: P2, status: "paid", holder_id: "u4" },
      { pass_id: P2, status: "paid", holder_id: "u5" },
    ],
  });
  const r = await call(handler, "list_pass_links", { event_id: EV1 });
  const [a, b] = r.structuredContent.pass_links;
  assert.equal(a.url, "https://highenergy.app/afro-jan7");
  assert.equal(a.event_title, "AFRO Plus Dancehall");
  assert.equal(a.claimed_count, 1);
  assert.equal(a.remaining, 29);
  assert.equal(a.price_cents, 0);
  assert.equal(b.url, `https://highenergy.app/p/${"B".repeat(32)}`);
  assert.equal(b.price_cents, null);
  assert.equal(b.remaining, 0, "never negative");
  const q = calls.find((c) => c.table === "ticket_passes")!;
  assert.equal(q.params.get("status"), "in.(open,paused)");
  assert.equal(q.params.get("event_id"), `eq.${EV1}`);
});

test("list_pass_links: empty, include_closed and bad event_id", async () => {
  const { handler, calls } = setup({ ticket_passes: [] });
  const r = await call(handler, "list_pass_links", { include_closed: true });
  assert.deepEqual(r.structuredContent, { count: 0, pass_links: [] });
  assert.equal(calls[0].params.get("status"), null);
  assert.equal(calls.length, 1);
  assert.equal((await call(handler, "list_pass_links", { event_id: "nope" })).isError, true);
});

// ---------------- weekend_roundup ----------------
test("weekend_roundup: Detroit date window, public filters, exact prices and share text", async () => {
  const { handler, calls } = setup({
    events: [
      { id: EV2, title: "AFROXMAS PARTY", event_date: "2026-12-18 00:00:00+00", start_time: "22:00", venue: "THE VENUE", ticket_pricing_tiers: null, ticket_price: null },
      { id: "33333333-3333-4333-8333-333333333333", title: "UGLY SWEATER", event_date: "2026-12-19 00:00:00+00", start_time: "21:00", end_time: "02:00", venue: "SPOT",
        ticket_pricing_tiers: [{ name: "", notes: "AT THE DOOR", price: 5 }] },
      { id: "44444444-4444-4444-8444-444444444444", title: "ZERO TIER", event_date: "2026-12-20 00:00:00+00", ticket_pricing_tiers: [{ name: "", price: 0 }] },
      { id: "55555555-5555-4555-8555-555555555555", title: "OUTSIDE", event_date: "2026-12-24 00:00:00+00" },
      { id: "66666666-6666-4666-8666-666666666666", title: "YESTERDAY", event_date: "2026-12-16 00:00:00+00" },
    ],
  });
  const r = await call(handler, "weekend_roundup");
  const s = r.structuredContent;
  assert.equal(s.from, "2026-12-17");
  assert.equal(s.until_exclusive, "2026-12-24");
  assert.deepEqual(s.items.map((i: { title: string }) => i.title), ["AFROXMAS PARTY", "UGLY SWEATER", "ZERO TIER"]);
  assert.equal(s.items[0].price, null, "no price printed -> none shown");
  assert.equal(s.items[0].day_label, "Fri Dec 18");
  assert.equal(s.items[0].time, "10PM");
  assert.equal(s.items[1].price, "$5 AT THE DOOR");
  assert.equal(s.items[1].time, "9PM–2AM");
  assert.equal(s.items[2].price, null, "a $0 tier with no printed label never becomes 'Free'");
  assert.ok(!/free/i.test(s.text));
  assert.match(s.text, /^High Energy · Thu Dec 17 – Wed Dec 23/);
  assert.match(s.text, /highenergy\.app\/e\/9fc049cf/);
  const q = calls[0].params;
  assert.match(q.get("and") ?? "", /^\(event_date\.gte\.2026-12-17,event_date\.lt\.2026-12-24,/);
  assert.equal(q.get("main_page_status"), "eq.approved");
  assert.equal(q.get("moderation_status"), "eq.approved");
  assert.equal(q.get("removed_at"), "is.null");
});

test("weekend_roundup: empty window, days bounds", async () => {
  const { handler } = setup({ events: [] });
  const r = await call(handler, "weekend_roundup", { days: 1 });
  assert.equal(r.structuredContent.count, 0);
  assert.equal(r.structuredContent.until_exclusive, "2026-12-18");
  assert.match(r.structuredContent.text, /No events listed yet/);
  assert.equal((await call(handler, "weekend_roundup", { days: 31 })).isError, true);
  assert.equal((await call(handler, "weekend_roundup", { days: 0 })).isError, true);
});

// ---------------- helpers ----------------
test("helpers: Detroit date across UTC midnight and DST, labels, price text", () => {
  assert.equal(detroitToday(new Date("2026-12-18T04:59:00Z")), "2026-12-17");
  assert.equal(detroitToday(new Date("2026-12-18T05:00:00Z")), "2026-12-18");
  assert.equal(detroitToday(new Date("2026-07-04T03:59:00Z")), "2026-07-03"); // EDT, UTC-4
  assert.equal(addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(dayLabel("2027-01-07"), "Thu Jan 7");
  assert.equal(timeLabel("00:00"), "12AM");
  assert.equal(timeLabel("21:30"), "9:30PM");
  assert.equal(timeLabel("late"), "late");
  assert.equal(priceText({ ticket_price_raw: "  $5 AFTER 10 PM " }), "$5 AFTER 10 PM");
  assert.equal(priceText({ ticket_pricing_tiers: [{ name: "FREE ENTRY WITH RSVP", price: 0 }] }), "FREE ENTRY WITH RSVP");
  assert.equal(priceText({ ticket_pricing_tiers: [{ name: "GA", price: 20.5 }, { name: "VIP", price: "40" }] }), "GA $20.50 · VIP $40");
  assert.equal(priceText({ ticket_pricing_tiers: [], ticket_price: 0 }), null);
  assert.equal(priceText({ ticket_price: 15 }), "$15");
  assert.equal(priceText({}), null);
});
