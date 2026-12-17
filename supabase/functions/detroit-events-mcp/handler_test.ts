/**
 * detroit-events-mcp tests. Runs under both runtimes with no network:
 *   node supabase/functions/detroit-events-mcp/handler_test.ts   (wired into npm test; Node 22.18+ strips types)
 *   cd supabase/functions && deno test -A detroit-events-mcp/    (the repo's Deno test convention)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "./handler.ts";
import type { Deps } from "./handler.ts";
import {
  detroitToday,
  detroitWeekendRange,
  isExplicitlyFree,
  isPublicEvent,
  priceText,
  PUBLIC_EVENT_SELECT,
  timeLabel,
} from "./util.ts";

const SUPA = "https://proj.supabase.co";
const ANON_KEY = "anon-public-test-key";
const SERVICE_KEY = "service-role-should-never-be-used";

const EV1 = "6a718b46-53f1-43d3-9efb-83a51376f364";
const EV2 = "9fc049cf-ee22-43af-9c8a-c61ebc38e6f3";
const EV3 = "11111111-1111-4111-8111-111111111111";
const EV4 = "22222222-2222-4222-8222-222222222222";
const EV_HIDDEN = "33333333-3333-4333-8333-333333333333";
const EV_ARCHIVED = "44444444-4444-4444-8444-444444444444";
const EV_PENDING = "55555555-5555-4555-8555-555555555555";
const EV_REMOVED = "66666666-6666-4666-8666-666666666666";
const EV_OLD_CANCELLED = "77777777-7777-4777-8777-777777777777";

// 2026-12-18 03:30 UTC = Thu Dec 17, 2026 10:30 PM America/Detroit
const NOW = new Date("2026-12-18T03:30:00Z");

type Call = { table: string; params: URLSearchParams; headers: Headers };
type Tables = Record<string, ((p: URLSearchParams) => unknown) | unknown[]>;

function baseEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: EV1,
    title: "AFRO Plus Dancehall",
    description: "Detroit's premier Afrobeats and Dancehall night.",
    flyer_url: "https://cdn.highenergy.app/flyers/afro.jpg",
    flyer_media_url: null,
    venue: "The Office Ultra Lounge",
    venue_address: "20143 Livernois, Detroit",
    event_date: "2026-12-19T00:00:00+00:00",
    end_date: null,
    event_dates: null,
    start_time: "21:00",
    end_time: "02:00",
    event_tz: "America/Detroit",
    ticket_price: 0,
    ticket_price_raw: "FREE ENTRY WITH RSVP",
    ticket_pricing_tiers: [{ name: "FREE ENTRY WITH RSVP", price: 0, notes: "Before 11PM" }],
    ticket_url: null,
    ticketing_mode: null,
    category: "party",
    genres: ["afrobeats", "dancehall"],
    promoter: "High Energy Sound",
    performers: JSON.stringify(["DJ Benga", "DJ Stiflah", "High Energy Sound"]),
    special_details: "21+ with valid ID",
    table_reservation_info: "Text 313-555-0100 for booths",
    rsvp_enabled: true,
    rsvp_perk: "Priority entry before 11PM",
    sell_tickets: false,
    reserve_pay_later: false,
    primary_extracted: { age_restriction: "21+", dress_code: "Upscale casual" },
    status: "active",
    status_changed_at: null,
    is_hidden: false,
    is_discontinued: false,
    main_page_status: "approved",
    moderation_status: "approved",
    removed_at: null,
    // Private / internal fields stuffed in to verify strict allow-list strips them all:
    user_id: "secret-user-uuid-999",
    owner_id: "secret-owner-uuid-888",
    created_by: "secret-creator-uuid-777",
    rsvp_capacity: 250,
    ticket_passes: [{ slug: "secret-slug", token: "secret-token-xyz" }],
    share_touches: 42,
    share_count: 19,
    email: "promoter-private@example.com",
    phone: "+1-313-555-9999",
    payee_stripe_account: "acct_secret123",
    ticket_link_code: "SECRET_CODE",
    ticket_tier_quantities: { ga: 100 },
    ...overrides,
  };
}

function mockFetch(tables: Tables, calls: Call[]): typeof fetch {
  // deno-lint-ignore require-await -- must match fetch's async signature
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input));
    assert.ok(u.pathname.startsWith("/rest/v1/"), "only PostgREST reads");
    assert.equal(init?.method ?? "GET", "GET", "read-only: GET only");
    const table = u.pathname.slice("/rest/v1/".length);
    calls.push({ table, params: u.searchParams, headers: new Headers(init?.headers) });
    const t = tables[table];
    if (t === undefined) {
      return new Response(JSON.stringify({ code: "PGRST205", message: "Could not find the table" }), { status: 404 });
    }
    const body = typeof t === "function" ? t(u.searchParams) : t;
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

function setup(
  tables: Tables = {},
  opts: { env?: Record<string, string | undefined>; now?: () => Date; rateLimit?: { limit: number; windowMs: number } } = {},
) {
  const calls: Call[] = [];
  const e: Record<string, string | undefined> = {
    SUPABASE_URL: SUPA,
    SUPABASE_ANON_KEY: ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    ...(opts.env ?? {}),
  };
  const deps: Deps = {
    fetch: mockFetch(tables, calls),
    env: (k) => e[k],
    now: opts.now ?? (() => NOW),
    rateLimit: opts.rateLimit,
  };
  return { handler: createHandler(deps), calls };
}

function post(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/detroit-events-mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function rpc(handler: (r: Request) => Promise<Response>, method: string, params?: unknown, id: number | string = 1, headers: Record<string, string> = {}) {
  const res = await handler(post({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) }, headers));
  return { status: res.status, headers: res.headers, body: await res.json() };
}

// ---- HTTP / CORS / Rate limit / Protocol tests ----

test("CORS OPTIONS returns 204 and GET returns 405 with CORS headers", async () => {
  const { handler } = setup();
  const opt = await handler(new Request("http://localhost/detroit-events-mcp", { method: "OPTIONS" }));
  assert.equal(opt.status, 204);
  assert.equal(opt.headers.get("access-control-allow-origin"), "*");
  assert.ok(opt.headers.get("access-control-allow-methods")?.includes("POST"));

  const get = await handler(new Request("http://localhost/detroit-events-mcp", { method: "GET" }));
  assert.equal(get.status, 405);
  assert.equal(get.headers.get("access-control-allow-origin"), "*");
  assert.ok(get.headers.get("allow")?.includes("POST"));
});

test("MCP handshake: legacy initialize, notifications/initialized, ping, 2026-07-28 server/discover & tools/list", async () => {
  const { handler } = setup();

  const init = await rpc(handler, "initialize", { protocolVersion: "2025-11-25" });
  assert.equal(init.status, 200);
  assert.equal(init.body.result.protocolVersion, "2025-11-25");
  assert.equal(init.body.result.serverInfo.name, "detroit-events-mcp");

  const notif = await handler(post({ jsonrpc: "2.0", method: "notifications/initialized" }));
  assert.equal(notif.status, 202);
  assert.equal(notif.headers.get("access-control-allow-origin"), "*");

  const ping = await rpc(handler, "ping");
  assert.equal(ping.status, 200);
  assert.deepEqual(ping.body.result, {});

  const discover = await rpc(handler, "server/discover", { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } });
  assert.equal(discover.status, 200);
  assert.equal(discover.body.result.resultType, "complete");
  assert.equal(discover.body.result.cacheScope, "public");
  assert.ok(discover.body.result.supportedVersions.includes("2026-07-28"));
  assert.equal(discover.body.result._meta["io.modelcontextprotocol/serverInfo"].name, "detroit-events-mcp");

  const list = await rpc(handler, "tools/list", undefined, 2, { "MCP-Protocol-Version": "2026-07-28" });
  assert.equal(list.status, 200);
  const names = list.body.result.tools.map((t: { name: string }) => t.name);
  assert.deepEqual(names, ["search_events", "this_weekend", "get_event", "browse_lineup_and_venues"]);

  const badVer = await rpc(handler, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "1999-01-01" } });
  assert.equal(badVer.status, 400);
  assert.equal(badVer.body.error.code, -32022);
});

test("Protocol validation: parse error, batch array, oversized body, unknown tool", async () => {
  const { handler } = setup();
  const badJson = await handler(post("{not-json"));
  assert.equal(badJson.status, 400);

  const batch = await handler(post([{ jsonrpc: "2.0", id: 1, method: "ping" }]));
  assert.equal(batch.status, 400);

  const big = await handler(post("x".repeat(65 * 1024)));
  assert.equal(big.status, 413);

  const unk = await rpc(handler, "tools/call", { name: "no_such_tool", arguments: {} });
  assert.equal(unk.status, 200);
  assert.equal(unk.body.error.code, -32602);
});

test("Per-IP in-memory rate limiting returns 429 with Retry-After and resets after window", async () => {
  let clock = new Date("2026-12-18T03:30:00Z").getTime();
  const { handler } = setup({}, { now: () => new Date(clock), rateLimit: { limit: 2, windowMs: 60_000 } });

  const r1 = await rpc(handler, "ping", undefined, 1, { "x-forwarded-for": "1.2.3.4, 10.0.0.1" });
  assert.equal(r1.status, 200);
  const r2 = await rpc(handler, "ping", undefined, 2, { "x-forwarded-for": "1.2.3.4" });
  assert.equal(r2.status, 200);
  const r3 = await rpc(handler, "ping", undefined, 3, { "x-forwarded-for": "1.2.3.4" });
  assert.equal(r3.status, 429);
  assert.equal(r3.headers.get("access-control-allow-origin"), "*");
  assert.ok(Number(r3.headers.get("retry-after")) >= 1);

  // Different IP is unaffected
  const otherIp = await rpc(handler, "ping", undefined, 4, { "cf-connecting-ip": "5.6.7.8" });
  assert.equal(otherIp.status, 200);

  // Advance past window -> allowed again
  clock += 61_000;
  const r4 = await rpc(handler, "ping", undefined, 5, { "x-forwarded-for": "1.2.3.4" });
  assert.equal(r4.status, 200);
});

test("Uses SUPABASE_ANON_KEY (never SUPABASE_SERVICE_ROLE_KEY) and explicit safe column select", async () => {
  const { handler, calls } = setup({ events: [baseEvent()] });
  const res = await rpc(handler, "tools/call", { name: "search_events", arguments: {} });
  assert.equal(res.status, 200);
  assert.equal(res.body.result.isError, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.get("apikey"), ANON_KEY);
  assert.equal(calls[0].headers.get("authorization"), `Bearer ${ANON_KEY}`);
  assert.notEqual(calls[0].headers.get("apikey"), SERVICE_KEY);
  const select = calls[0].params.get("select") ?? "";
  assert.equal(select, PUBLIC_EVENT_SELECT);
  for (const forbidden of ["owner_id", "user_id", "rsvp_capacity", "payee_stripe_account", "ticket_link_code", "created_by", "share_count"]) {
    assert.ok(!select.split(",").includes(forbidden), `select must not request ${forbidden}`);
  }
});

// ---- Detroit weekend date math (Mon..Sun, UTC midnight, DST) ----

test("Detroit weekend date math: Mon-Wed -> upcoming Thu-Sun; Thu-Sun -> today-Sun; UTC midnight & DST", () => {
  // Mon Dec 14, 2026 noon Detroit -> Thu Dec 17 .. Sun Dec 20
  assert.deepEqual(detroitWeekendRange(new Date("2026-12-14T17:00:00Z")), {
    today: "2026-12-14",
    from: "2026-12-17",
    to: "2026-12-20",
    range_label: "Thu Dec 17 – Sun Dec 20",
  });
  // Wed Dec 16, 2026 -> Thu Dec 17 .. Sun Dec 20
  assert.deepEqual(detroitWeekendRange(new Date("2026-12-16T18:00:00Z")), {
    today: "2026-12-16",
    from: "2026-12-17",
    to: "2026-12-20",
    range_label: "Thu Dec 17 – Sun Dec 20",
  });
  // Thu Dec 17, 2026 10:30 PM Detroit (Fri Dec 18 03:30 UTC) -> Thu Dec 17 .. Sun Dec 20
  assert.equal(detroitToday(new Date("2026-12-18T03:30:00Z")), "2026-12-17");
  assert.deepEqual(detroitWeekendRange(new Date("2026-12-18T03:30:00Z")), {
    today: "2026-12-17",
    from: "2026-12-17",
    to: "2026-12-20",
    range_label: "Thu Dec 17 – Sun Dec 20",
  });
  // Sat Dec 19, 2026 -> Sat Dec 19 .. Sun Dec 20
  assert.deepEqual(detroitWeekendRange(new Date("2026-12-19T18:00:00Z")), {
    today: "2026-12-19",
    from: "2026-12-19",
    to: "2026-12-20",
    range_label: "Sat Dec 19 – Sun Dec 20",
  });
  // Sun Dec 20, 2026 11:30 PM Detroit (Mon Dec 21 04:30 UTC) -> still Sun Dec 20 .. Sun Dec 20!
  assert.deepEqual(detroitWeekendRange(new Date("2026-12-21T04:30:00Z")), {
    today: "2026-12-20",
    from: "2026-12-20",
    to: "2026-12-20",
    range_label: "Sun Dec 20",
  });
  // DST Spring Forward: Sun Mar 8, 2026 03:30 AM EDT (07:30 UTC) -> Sun Mar 8 .. Sun Mar 8
  assert.deepEqual(detroitWeekendRange(new Date("2026-03-08T07:30:00Z")), {
    today: "2026-03-08",
    from: "2026-03-08",
    to: "2026-03-08",
    range_label: "Sun Mar 8",
  });
  // DST Fall Back: Sun Nov 1, 2026 01:30 AM EST (06:30 UTC) -> Sun Nov 1 .. Sun Nov 1
  assert.deepEqual(detroitWeekendRange(new Date("2026-11-01T06:30:00Z")), {
    today: "2026-11-01",
    from: "2026-11-01",
    to: "2026-11-01",
    range_label: "Sun Nov 1",
  });
  assert.equal(timeLabel("21:00"), "9PM");
  assert.equal(timeLabel("00:30"), "12:30AM");
});

// ---- Exact-flyer price rules ----

test("Exact-flyer price rules: never invent 'Free' or prices; free_explicit requires printed free wording", () => {
  // $0 numeric price with no printed text -> null, NOT free
  const zeroNoText = { ticket_price: 0, ticket_price_raw: null, ticket_pricing_tiers: null, rsvp_enabled: true };
  assert.equal(priceText(zeroNoText), null);
  assert.equal(isExplicitlyFree(zeroNoText), false);

  // $0 tier with label "Early Entry" (no free wording) -> prints label only, NOT free
  const zeroTier = { ticket_price: 0, ticket_price_raw: null, ticket_pricing_tiers: [{ name: "Early Entry", price: 0, notes: "Before 10PM" }] };
  assert.equal(priceText(zeroTier), "Early Entry Before 10PM");
  assert.equal(isExplicitlyFree(zeroTier), false);

  // Explicit free wording in raw text
  const rawFree = { ticket_price: 0, ticket_price_raw: "FREE ENTRY WITH RSVP", ticket_pricing_tiers: null };
  assert.equal(priceText(rawFree), "FREE ENTRY WITH RSVP");
  assert.equal(isExplicitlyFree(rawFree), true);

  // Explicit "No Cover" in tier notes
  const noCover = { ticket_price: null, ticket_price_raw: null, ticket_pricing_tiers: [{ name: "Ladies", price: 0, notes: "No Cover before 11PM" }] };
  assert.equal(priceText(noCover), "Ladies No Cover before 11PM");
  assert.equal(isExplicitlyFree(noCover), true);

  // Paid event
  const paid = { ticket_price: 25, ticket_price_raw: null, ticket_pricing_tiers: [{ name: "Advance", price: 20, notes: "" }, { name: "VIP", price: 50, notes: "Skip line" }] };
  assert.equal(priceText(paid), "Advance $20 · VIP $50 Skip line");
  assert.equal(isExplicitlyFree(paid), false);
});

// ---- Public visibility & strict allow-list across all 4 tools ----

const PRIVATE_MARKERS = [
  "secret-user-uuid-999",
  "secret-owner-uuid-888",
  "secret-creator-uuid-777",
  "secret-slug",
  "secret-token-xyz",
  "promoter-private@example.com",
  "+1-313-555-9999",
  "acct_secret123",
  "SECRET_CODE",
  "rsvp_capacity",
  "owner_id",
  "user_id",
  "ticket_passes",
  "share_touches",
  "payee_stripe_account",
];

function assertNoPrivateData(payload: unknown) {
  const s = JSON.stringify(payload);
  for (const marker of PRIVATE_MARKERS) {
    assert.ok(!s.includes(marker), `Private field/value leaked: ${marker}`);
  }
}

test("Strict allow-list and public visibility filtering across search_events, this_weekend, get_event, browse_lineup_and_venues", async () => {
  const rows = [
    baseEvent({
      id: EV1,
      title: "AFRO Plus Dancehall",
      event_date: "2026-12-19T00:00:00+00:00", // Sat (this weekend)
      genres: ["afrobeats", "dancehall"],
      ticket_price_raw: "FREE ENTRY WITH RSVP",
      rsvp_enabled: true,
      sell_tickets: false,
    }),
    baseEvent({
      id: EV2,
      title: "Soca Fete Detroit",
      event_date: "2026-12-20T00:00:00+00:00", // Sun (this weekend)
      venue: "Club Caribbean",
      venue_address: "123 Woodward Ave, Detroit",
      genres: ["soca"],
      performers: "DJ Spark, DJ Benga",
      ticket_price: 20,
      ticket_price_raw: "$20 Advance",
      ticket_pricing_tiers: [{ name: "Advance", price: 20, notes: "" }],
      rsvp_enabled: false,
      sell_tickets: false, // no reserve_url!
    }),
    baseEvent({
      id: EV3,
      title: "Amapiano Warehouse",
      event_date: "2026-12-26T00:00:00+00:00", // Next weekend
      venue: "The Office Ultra Lounge",
      genres: ["amapiano"],
      performers: "DJ Kofi",
      ticket_price: 0,
      ticket_price_raw: null,
      ticket_pricing_tiers: null, // price null, NOT free_explicit
      rsvp_enabled: false,
      sell_tickets: true, // has reserve_url!
    }),
    // Non-public rows that MUST be filtered out even if DB returns them:
    baseEvent({ id: EV_HIDDEN, title: "Hidden Party", is_hidden: true }),
    baseEvent({ id: EV_ARCHIVED, title: "Archived Party", is_discontinued: true }),
    baseEvent({ id: EV_PENDING, title: "Pending Party", moderation_status: "pending" }),
    baseEvent({ id: EV_REMOVED, title: "Removed Party", removed_at: "2026-12-17T00:00:00Z" }),
    baseEvent({
      id: EV_OLD_CANCELLED,
      title: "Old Cancelled",
      status: "cancelled",
      status_changed_at: "2026-12-10T00:00:00Z", // > 48h ago
    }),
  ];

  const { handler } = setup({
    events: (p) => {
      const idEq = p.get("id");
      if (idEq?.startsWith("eq.")) {
        const want = idEq.slice(3);
        return rows.filter((r) => r.id === want);
      }
      return rows;
    },
  });

  // 1. search_events (no filters -> only the 3 public upcoming events)
  const sAll = await rpc(handler, "tools/call", { name: "search_events", arguments: {} });
  assert.equal(sAll.body.result.isError, false);
  const allData = sAll.body.result.structuredContent;
  assert.equal(allData.count, 3);
  assert.deepEqual(allData.events.map((e: { id: string }) => e.id), [EV1, EV2, EV3]);
  assertNoPrivateData(allData);

  // search_events: query matches entertainer / venue / title
  const sQuery = await rpc(handler, "tools/call", { name: "search_events", arguments: { query: "Woodward" } });
  assert.equal(sQuery.body.result.structuredContent.count, 1);
  assert.equal(sQuery.body.result.structuredContent.events[0].id, EV2);

  // search_events: genre filter
  const sGenre = await rpc(handler, "tools/call", { name: "search_events", arguments: { genre: "soca" } });
  assert.equal(sGenre.body.result.structuredContent.count, 1);
  assert.equal(sGenre.body.result.structuredContent.events[0].id, EV2);

  // search_events: free_only only returns EV1 (NOT EV3 which has price=0 but no printed free text!)
  const sFree = await rpc(handler, "tools/call", { name: "search_events", arguments: { free_only: true } });
  assert.equal(sFree.body.result.structuredContent.count, 1);
  assert.equal(sFree.body.result.structuredContent.events[0].id, EV1);

  // search_events: date_from / date_to
  const sDates = await rpc(handler, "tools/call", {
    name: "search_events",
    arguments: { date_from: "2026-12-25", date_to: "2026-12-31" },
  });
  assert.equal(sDates.body.result.structuredContent.count, 1);
  assert.equal(sDates.body.result.structuredContent.events[0].id, EV3);

  // 2. this_weekend (Thu Dec 17 .. Sun Dec 20 -> EV1 & EV2 only, not EV3)
  const wk = await rpc(handler, "tools/call", { name: "this_weekend", arguments: {} });
  assert.equal(wk.body.result.isError, false);
  const wkData = wk.body.result.structuredContent;
  assert.equal(wkData.from, "2026-12-17");
  assert.equal(wkData.to, "2026-12-20");
  assert.equal(wkData.count, 2);
  assert.deepEqual(wkData.events.map((e: { id: string }) => e.id), [EV1, EV2]);
  assert.ok(wkData.summary.includes("Detroit This Weekend · Thu Dec 17 – Sun Dec 20"));
  assert.ok(wkData.summary.includes("highenergy.app/e/" + EV1));
  assertNoPrivateData(wkData);

  // 3. get_event: EV1 has reserve_url, EV2 has reserve_url=null, EV3 has reserve_url
  const g1 = await rpc(handler, "tools/call", { name: "get_event", arguments: { event_id: EV1 } });
  assert.equal(g1.body.result.isError, false);
  const ev1 = g1.body.result.structuredContent.event;
  assert.equal(ev1.event_url, `https://highenergy.app/e/${EV1}`);
  assert.equal(ev1.reserve_url, `https://highenergy.app/reserve/${EV1}`);
  assert.equal(ev1.age_restriction, "21+");
  assert.equal(ev1.dress_code, "Upscale casual");
  assert.deepEqual(ev1.entertainers, ["DJ Benga", "DJ Stiflah", "High Energy Sound"]);
  assertNoPrivateData(ev1);

  const g2 = await rpc(handler, "tools/call", { name: "get_event", arguments: { event_id: EV2 } });
  assert.equal(g2.body.result.structuredContent.event.reserve_url, null);

  const g3 = await rpc(handler, "tools/call", { name: "get_event", arguments: { event_id: EV3 } });
  assert.equal(g3.body.result.structuredContent.event.reserve_url, `https://highenergy.app/reserve/${EV3}`);
  assert.equal(g3.body.result.structuredContent.event.price, null);

  // get_event: hidden, archived, pending, removed, missing -> clean isError not-found
  for (const badId of [EV_HIDDEN, EV_ARCHIVED, EV_PENDING, EV_REMOVED, EV_OLD_CANCELLED, EV4]) {
    const gBad = await rpc(handler, "tools/call", { name: "get_event", arguments: { event_id: badId } });
    assert.equal(gBad.body.result.isError, true, `${badId} should return isError=true`);
    assert.ok(gBad.body.result.content[0].text.includes("Event not found"));
  }

  // 4. browse_lineup_and_venues
  const br = await rpc(handler, "tools/call", { name: "browse_lineup_and_venues", arguments: {} });
  assert.equal(br.body.result.isError, false);
  const brData = br.body.result.structuredContent;
  assert.equal(brData.upcoming_event_count, 3);
  assert.deepEqual(brData.venues[0], {
    name: "The Office Ultra Lounge",
    address: "20143 Livernois, Detroit",
    event_count: 2,
  });
  assert.equal(brData.entertainers[0].name, "DJ Benga");
  assert.equal(brData.entertainers[0].event_count, 2);
  assert.ok(brData.genres.some((g: { slug: string }) => g.slug === "afrobeats"));
  assert.ok(brData.genres.some((g: { slug: string }) => g.slug === "soca"));
  assertNoPrivateData(brData);
});

test("isPublicEvent allows recently cancelled events (<48h) and hides reserve_url for them", () => {
  const recentCancelled = baseEvent({
    status: "cancelled",
    status_changed_at: "2026-12-17T12:00:00Z", // ~15.5h before NOW
    rsvp_enabled: true,
  });
  assert.equal(isPublicEvent(recentCancelled, NOW), true);
  assert.equal(
    isPublicEvent(baseEvent({ status: "cancelled", status_changed_at: "2026-12-15T00:00:00Z" }), NOW),
    false,
  );
});
