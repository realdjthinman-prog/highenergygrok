import { assert, assertEquals } from "jsr:@std/assert@1";
import { clearRosterCache, createHandler, type Deps } from "./handler.ts";

const REF = new Date("2026-12-02T12:00:00Z");

const flyer = {
  title: "Neon Nights", venue: "Club Nova", address: "100 Main St", city: "Austin", state: "TX", country: "US",
  description: null, ticket_url: null, ticket_price_raw: "GA $20",
  ticket_pricing_tiers: [{ name: "GA", price: 20, currency: "USD", notes: null }],
  entities: [
    { name: "Nova Crew", role: "organizer", source: "text", placement: "top", confidence: 0.95, evidence: "Nova Crew presents", known_match: null },
    { name: "DJ A", role: "entertainer", source: "text", placement: "lineup", confidence: 0.95, evidence: "bill", known_match: null },
  ],
  unresolved_marks: [],
  ig_tags: ["@clubnova"],
  age_restriction: "21+", dress_code: null, category: "nightlife", genre_tags: ["house"], table_reservation_info: null,
  date_info: {
    raw_date_text: "FRI DEC 11 | 10PM-3AM", dates: [{ month: 12, day: 11, year: null, weekday: "FRI" }], is_range: false,
    year_explicit: false, recurring: null, start_time: "22:00", end_time: "03:00",
  },
  confidence: { title: 0.9, date_info: 0.95 },
};

function deps(over: Partial<Deps> = {}): Deps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    now: () => REF,
    env: (n) => ({ XAI_API_KEY: "test-key", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string, _init: RequestInit) => {
      calls.push(String(url));
      if (String(url).includes("api.x.ai")) {
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] })));
      }
      // Nominatim: Austin, TX
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
    ...over,
  };
}

const post = (body: unknown) => new Request("http://x/analyse-flyer", { method: "POST", body: JSON.stringify(body) });

Deno.test("analyse-flyer: legacy + new fields, venue timezone via (mock) Nominatim", async () => {
  const d = deps();
  const res = await createHandler(d)(post({ imageBase64: "AAAA", mimeType: "image/png" }));
  assertEquals(res.status, 200);
  const out = await res.json();
  // legacy contract
  assertEquals(out.event_date, "2026-12-11");
  assertEquals(out.start_time, "22:00");
  assertEquals(out.end_time, "03:00");
  assertEquals(out.venue_address, "100 Main St");
  assertEquals(out.ig_tags, ["clubnova"]);
  assertEquals(out.ticket_pricing_tiers[0].quantity, undefined); // no invented quantity
  assertEquals(out.ticket_price_raw, "GA $20");
  assertEquals(out.ticket_pricing_tiers[0].name, "GA"); // label passed through untouched
  assertEquals(out._partial, false);
  // new fields
  assertEquals(out.raw_date_text, "FRI DEC 11 | 10PM-3AM");
  assertEquals(out.tz, "America/Chicago");
  assertEquals(out.tz_source, "geocoded");
  assertEquals(out.occurrences[0].startUtc, "2026-12-12T04:00:00Z");
  assertEquals(out.year_inferred, true);
  assertEquals(out.needs_review, false);
  assertEquals(out.confidence.title, 0.9);
  assert(out.date_info.dates.length === 1);
  assert(d.calls.some((u) => u.includes("nominatim")));
});

Deno.test("analyse-flyer: Google geocoder used when GOOGLE_MAPS_API_KEY is set", async () => {
  const calls: string[] = [];
  const d = deps({
    env: (n) => ({ XAI_API_KEY: "k", GOOGLE_MAPS_API_KEY: "g", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string) => {
      calls.push(String(url));
      if (String(url).includes("api.x.ai")) {
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] })));
      }
      return Promise.resolve(new Response(JSON.stringify({ status: "OK", results: [{ geometry: { location: { lat: 30.27, lng: -97.74 } } }] })));
    }) as unknown as typeof fetch,
  });
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA" }))).json();
  assertEquals(out.tz, "America/Chicago");
  assert(calls.some((u) => u.includes("maps.googleapis.com")));
  assert(!calls.some((u) => u.includes("nominatim")));
});

Deno.test("analyse-flyer: geocoder failure falls back to state tz and flags review", async () => {
  const d = deps({
    fetch: ((url: string) =>
      String(url).includes("api.x.ai")
        ? Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] })))
        : Promise.reject(new Error("offline"))) as unknown as typeof fetch,
  });
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA" }))).json();
  assertEquals(out.tz_source, "state_fallback");
  assertEquals(out.needs_review, true); // TX is a split state
  assertEquals(out.occurrences[0].startUtc, "2026-12-12T04:00:00Z");
});

Deno.test("analyse-flyer: input validation, CORS, upstream errors", async () => {
  const h = createHandler(deps());
  assertEquals((await h(new Request("http://x", { method: "OPTIONS" }))).status, 200);
  assertEquals((await h(new Request("http://x", { method: "GET" }))).status, 405);
  assertEquals((await h(post({}))).status, 400);
  assertEquals((await createHandler(deps({ env: () => undefined }))(post({ imageBase64: "A" }))).status, 500);
  const bad = deps({ fetch: (() => Promise.resolve(new Response("nope", { status: 429 }))) as unknown as typeof fetch });
  const r = await createHandler(bad)(post({ imageBase64: "A" }));
  assertEquals(r.status, 502);
  assert(r.headers.get("Access-Control-Allow-Origin") === "*");
});

// ---- venue / people matching (match_entities RPC) ----
const MATCH = {
  venue: { decision: "link", venue_id: "v-1", score: 1, reason: "address_exact", candidates: [{ id: "v-1", name: "Club Nova", score: 1 }] },
  people: [
    { index: 1, name: "DJ A", role: "entertainer", type: null, decision: "choose", person_id: null, score: 0.7, reason: "tie", default: "p-1",
      options: [{ id: "p-1", name: "DJ A1", score: 0.7 }, { id: "p-2", name: "DJ A2", score: 0.69 }], candidates: [] },
    { index: 2, name: "Nova Crew", role: "promoter", type: null, decision: "new", person_id: null, score: 0, reason: "no_match", candidates: [] },
  ],
};

function matchDeps(rpc: (init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: string; init: RequestInit }[] = [];
  const d = deps({
    env: (n) => ({ XAI_API_KEY: "k", SUPABASE_URL: "https://proj.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srk", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string, init: RequestInit) => {
      const u = String(url);
      if (u.includes("api.x.ai")) {
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] })));
      }
      if (u.includes("/rest/v1/rpc/match_entities")) {
        seen.push({ url: u, init });
        return Promise.resolve(rpc(init));
      }
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
  });
  return { d, seen };
}

Deno.test("analyse-flyer: calls match_entities and adds matches without changing the existing fields", async () => {
  const { d, seen } = matchDeps(() => new Response(JSON.stringify(MATCH)));
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA" }))).json();
  // request: service role key, venue + people in billing order (entertainers, hosts, promoters)
  assertEquals(seen.length, 1);
  assertEquals(seen[0].url, "https://proj.supabase.co/rest/v1/rpc/match_entities");
  const h = seen[0].init.headers as Record<string, string>;
  assertEquals(h.apikey, "srk");
  assertEquals(h.Authorization, "Bearer srk");
  assertEquals(JSON.parse(String(seen[0].init.body)), {
    p_venue: { name: "Club Nova", address: "100 Main St", city: "Austin", state: "TX" },
    p_people: [{ name: "DJ A", role: "entertainer" }, { name: "Nova Crew", role: "promoter" }],
  });
  // additive
  assertEquals(out.matches, MATCH);
  assertEquals(out.match_error, null);
  assertEquals(out.matches.venue.decision, "link");
  assertEquals(out.matches.people[0].decision, "choose");
  assertEquals(out.matches.people[0].options.length, 2);
  // existing contract unchanged
  assertEquals(out.event_date, "2026-12-11");
  assertEquals(out.entertainers, ["DJ A"]);
  assertEquals(out.promoters, ["Nova Crew"]);
  assertEquals(out.tz, "America/Chicago");
});

Deno.test("analyse-flyer: a failing match_entities never fails the analysis", async () => {
  const { d } = matchDeps(() => new Response('{"message":"function match_entities does not exist"}', { status: 404 }));
  const res = await createHandler(d)(post({ imageBase64: "AAAA" }));
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(out.matches, null);
  assert(String(out.match_error).startsWith("match_entities 404"));
  assertEquals(out.event_date, "2026-12-11");

  const { d: d2 } = matchDeps(() => Promise.reject(new Error("network down")));
  const out2 = await (await createHandler(d2)(post({ imageBase64: "AAAA" }))).json();
  assertEquals(out2.matches, null);
  assert(String(out2.match_error).includes("network down"));
});

Deno.test("analyse-flyer: without SUPABASE_URL matching is skipped, not an error", async () => {
  const out = await (await createHandler(deps())(post({ imageBase64: "AAAA" }))).json();
  assertEquals(out.matches, null);
  assert(String(out.match_error).includes("matching skipped"));
  assertEquals(out.title, "Neon Nights");
});

// ---- video / animated flyers: several frames of one clip ----
function capture(content: unknown) {
  const sent: { body: any }[] = [];
  const d = deps({
    fetch: ((url: string, init: RequestInit) => {
      if (String(url).includes("api.x.ai")) {
        sent.push({ body: JSON.parse(String(init.body)) });
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] })));
      }
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
  });
  return { d, sent };
}

Deno.test("analyse-flyer: frames of one video go to Grok as several images with the frames prompt", async () => {
  const { d, sent } = capture(flyer);
  const frames = ["F1", "F2", "F3", "F4"].map((f) => ({ imageBase64: f, mimeType: "image/jpeg" }));
  const res = await createHandler(d)(post({ images: frames, mediaKind: "video", imageBase64: "F2", mimeType: "image/jpeg" }));
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(sent.length, 1, "exactly one Grok call for the whole clip");
  const msgs = sent[0].body.messages;
  const parts = msgs[1].content;
  assertEquals(parts.filter((p: any) => p.type === "image_url").map((p: any) => p.image_url.url),
    ["F1", "F2", "F3", "F4"].map((f) => `data:image/jpeg;base64,${f}`));
  assert(msgs[0].content.includes("VIDEO / ANIMATED FLYER INPUT"));
  assert(parts.at(-1).text.includes("4 images"));
  // same output contract + the additive fields
  assertEquals(out.title, "Neon Nights");
  assertEquals(out.event_date, "2026-12-11");
  assertEquals(out.frames_analysed, 4);
  assertEquals(out.media_kind, "video");
  assertEquals(out.no_event_info, false);
  assertEquals(out.confidence.title, 0.9);
});

Deno.test("analyse-flyer: single image keeps the single-image prompt and the old behaviour", async () => {
  const { d, sent } = capture(flyer);
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA", mimeType: "image/png" }))).json();
  const msgs = sent[0].body.messages;
  assertEquals(msgs[1].content.filter((p: any) => p.type === "image_url").length, 1);
  assert(!msgs[0].content.includes("VIDEO / ANIMATED FLYER INPUT"));
  assertEquals(out.frames_analysed, 1);
  assertEquals(out.media_kind, "image");
});

Deno.test("analyse-flyer: a pure promo clip returns no_event_info and low confidence", async () => {
  const promo = {
    ...flyer, title: null, venue: null, address: null, city: null, state: null, country: null, entertainers: [], promoters: [],
    ig_tags: [], ticket_pricing_tiers: [], ticket_price_raw: null, category: "other", genre_tags: [],
    description: "The clip has no readable event details.",
    date_info: { raw_date_text: null, dates: [], is_range: false, year_explicit: false, recurring: null, start_time: null, end_time: null },
    confidence: { title: 0.9, date_info: 0.6, venue: 0 },
  };
  const { d } = capture(promo);
  const out = await (await createHandler(d)(post({ images: [{ imageBase64: "A" }, { imageBase64: "B" }], mediaKind: "video" }))).json();
  assertEquals(out.no_event_info, true);
  assertEquals(out._partial, true);
  assert(Object.values(out.confidence as Record<string, number>).every((v) => v <= 0.2), JSON.stringify(out.confidence));
  assertEquals(out.title, "");
});

Deno.test("analyse-flyer: bad frame requests are rejected before any Grok call", async () => {
  const { d, sent } = capture(flyer);
  const h = createHandler(d);
  assertEquals((await h(post({ images: [] }))).status, 400);
  assertEquals((await h(post({ images: Array.from({ length: 9 }, () => ({ imageBase64: "A" })) }))).status, 400);
  assertEquals(sent.length, 0);
});

Deno.test("analyse-flyer: organizer read from a logo is auto-filled, canonicalized from the people roster, and matched; weak ones are suggestions", async () => {
  const modelFlyer = { ...flyer, entities: [
    { name: "HIGH ENERGY SOUND", role: "organizer", source: "logo", placement: "top", confidence: 0.9, evidence: "wordmark above title", known_match: "High Energy Sound" },
    { name: "Jerk X Jollof", role: "organizer", source: "logo", placement: "footer", confidence: 0.5, evidence: "small crest", known_match: null },
    { name: "DJ A", role: "entertainer", source: "text", placement: "lineup", confidence: 0.95, evidence: "bill", known_match: null },
  ], unresolved_marks: [] };
  let grokBody = "";
  let matchBody = "";
  const d = deps({
    env: (n) => ({ XAI_API_KEY: "k", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("api.x.ai")) {
        grokBody = String(init?.body);
        return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelFlyer) } }] })));
      }
      if (u.includes("/rest/v1/people")) {
        return Promise.resolve(new Response(JSON.stringify([{ name: "High Energy Sound", aliases: ["High Energy"], primary_type: "sound_system", roles: ["promoter"] }])));
      }
      if (u.includes("rpc/match_entities")) {
        matchBody = String(init?.body);
        return Promise.resolve(new Response(JSON.stringify({ venue: null, people: [] })));
      }
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
  });
  clearRosterCache();
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA" }))).json();
  assert(grokBody.includes("Known names in our database"));
  assert(grokBody.includes("- High Energy Sound (sound_system; also High Energy)"));
  assertEquals(out.promoters, ["High Energy Sound"]);
  assertEquals(out.entertainers, ["DJ A"]);
  assertEquals(out.suggestions.promoters.map((s: { name: string }) => s.name), ["Jerk X Jollof"]);
  assertEquals(out.entity_details[0].source, "logo");
  // only auto-filled people are matched against the database
  assertEquals(JSON.parse(matchBody).p_people.map((p: { name: string; role: string }) => `${p.role}:${p.name}`), ["entertainer:DJ A", "promoter:High Energy Sound"]);
  clearRosterCache();
});

Deno.test("analyse-flyer: the prompt roster is ranked by event appearances, so a late-alphabet regular beats unseen A-names under the 14k cap", async () => {
  const people = [
    ...Array.from({ length: 900 }, (_, i) => ({ id: `a${i}`, name: `Aaa Person ${String(i).padStart(4, "0")}`, aliases: [], primary_type: "dj", roles: [] })),
    { id: "z1", name: "Zed Zeppelin Sound", aliases: [], primary_type: "sound_system", roles: [] },
  ];
  const eventPeople = [{ person_id: "z1", event_id: "e1" }, { person_id: "z1", event_id: "e2" }, { person_id: "a899", event_id: "e1" }, { person_id: "z1", event_id: "hidden" }];
  const events = [{ id: "e1", event_date: "2026-11-30T00:00:00Z" }, { id: "e2", event_date: "2026-09-01T00:00:00Z" }];
  let grokBody = "";
  const d = deps({
    now: () => new Date("2026-12-10T12:00:00Z"),
    env: (n) => ({ XAI_API_KEY: "k", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("api.x.ai")) { grokBody = String(init?.body); return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] }))); }
      if (u.includes("/rest/v1/event_people")) return Promise.resolve(new Response(JSON.stringify(eventPeople)));
      if (u.includes("/rest/v1/events")) return Promise.resolve(new Response(JSON.stringify(events)));
      if (u.includes("/rest/v1/people")) return Promise.resolve(new Response(JSON.stringify(people)));
      if (u.includes("rpc/match_entities")) return Promise.resolve(new Response(JSON.stringify({ venue: null, people: [] })));
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
  });
  clearRosterCache();
  await createHandler(d)(post({ imageBase64: "AAAA" }));
  const prompt = JSON.parse(grokBody).messages.map((m: { content: unknown }) => JSON.stringify(m.content)).join("\n");
  assert(prompt.includes("- Zed Zeppelin Sound (sound_system)"));
  assert(prompt.indexOf("Zed Zeppelin Sound") < prompt.indexOf("Aaa Person 0899")); // most-seen first, then the seen A-name
  assert(prompt.includes("Aaa Person 0899"));
  const listed = prompt.split("- Aaa Person").length - 1;
  assert(listed > 100 && listed < 900); // the 14k roster cap still applies: not all 901 names fit
  assert(!prompt.includes("Aaa Person 0898")); // an unseen name from the same alphabetical stretch was cut instead
  clearRosterCache();
});

Deno.test("analyse-flyer: a read for a name two people share is not linked, and is flagged for review", async () => {
  const modelFlyer = { ...flyer, entities: [
    { name: "DJ SMOOTH", role: "entertainer", source: "text", placement: "lineup", confidence: 0.95, evidence: "bill", known_match: "DJ Smooth" },
  ], unresolved_marks: [] };
  const d = deps({
    env: (n) => ({ XAI_API_KEY: "k", SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "svc", ANALYSE_GATE: "off" } as Record<string, string>)[n],
    fetch: ((url: string) => {
      const u = String(url);
      if (u.includes("api.x.ai")) return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(modelFlyer) } }] })));
      if (u.includes("/rest/v1/event_people") || u.includes("/rest/v1/events")) return Promise.resolve(new Response("[]"));
      if (u.includes("/rest/v1/people")) return Promise.resolve(new Response(JSON.stringify([
        { id: "p1", name: "DJ Smooth", aliases: [], primary_type: "dj", roles: [] },
        { id: "p2", name: "Dj  smooth", aliases: [], primary_type: "dj", roles: [] },
      ])));
      if (u.includes("rpc/match_entities")) return Promise.resolve(new Response(JSON.stringify({ venue: null, people: [] })));
      return Promise.resolve(new Response(JSON.stringify([{ lat: "30.2672", lon: "-97.7431" }])));
    }) as unknown as typeof fetch,
  });
  clearRosterCache();
  const out = await (await createHandler(d)(post({ imageBase64: "AAAA" }))).json();
  assertEquals(out.entertainers, ["DJ SMOOTH"]);
  assertEquals(out.entity_details[0].matched_name, null);
  assertEquals(out.entity_details[0].match_status, "ambiguous");
  assert(JSON.stringify(out).includes("more than one person"));
  clearRosterCache();
});

// ---- posting access (role-gated create): checked before any Grok call ----
function gated(may: boolean | number, extraEnv: Record<string, string> = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const env = { XAI_API_KEY: "k", SUPABASE_URL: "https://p.supabase.co", SUPABASE_ANON_KEY: "anon-key", ...extraEnv } as Record<string, string>;
  const d = deps({
    env: (n) => env[n],
    fetch: ((url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/rpc/he_may_analyse")) {
        return Promise.resolve(typeof may === "number" ? new Response("{}", { status: may }) : new Response(JSON.stringify(may)));
      }
      if (String(url).includes("api.x.ai")) return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(flyer) } }] })));
      return Promise.resolve(new Response("[]"));
    }) as unknown as typeof fetch,
  });
  return { d, calls };
}
const authed = (body: unknown, token = "user-jwt") =>
  new Request("http://x/analyse-flyer", { method: "POST", body: JSON.stringify(body), headers: token ? { Authorization: `Bearer ${token}` } : {} });

Deno.test("analyse-flyer gate: no token / anon key -> 401 sign_in, no Grok call", async () => {
  for (const token of ["", "anon-key"]) {
    const { d, calls } = gated(true);
    const res = await createHandler(d)(authed({ imageBase64: "AAAA" }, token));
    assertEquals(res.status, 401);
    assertEquals((await res.json()).code, "sign_in");
    assert(!calls.some((c) => c.url.includes("api.x.ai")));
  }
});

Deno.test("analyse-flyer gate: signed in without access -> 403 he_cannot_create, no Grok call", async () => {
  const { d, calls } = gated(false);
  const res = await createHandler(d)(authed({ imageBase64: "AAAA" }));
  assertEquals(res.status, 403);
  const out = await res.json();
  assertEquals(out.code, "he_cannot_create");
  assert(typeof out.error === "string" && out.error.length > 0);
  assert(!calls.some((c) => c.url.includes("api.x.ai")));
  const check = calls.find((c) => c.url === "https://p.supabase.co/rest/v1/rpc/he_may_analyse")!;
  assertEquals((check.init!.headers as Record<string, string>).Authorization, "Bearer user-jwt", "asks as the caller");
  assertEquals(JSON.parse(String(check.init!.body)), { p_event_id: null });
});

Deno.test("analyse-flyer gate: creator -> 200; event_id passed through for an owner's re-read", async () => {
  const { d, calls } = gated(true);
  const id = "cccccccc-0000-4000-8000-000000000005";
  const res = await createHandler(d)(authed({ imageBase64: "AAAA", event_id: id }));
  assertEquals(res.status, 200);
  assertEquals(JSON.parse(String(calls.find((c) => c.url.includes("he_may_analyse"))!.init!.body)), { p_event_id: id });
  assert(calls.some((c) => c.url.includes("api.x.ai")));
  const bad = gated(true);
  await createHandler(bad.d)(authed({ imageBase64: "AAAA", event_id: "1; drop" }));
  assertEquals(JSON.parse(String(bad.calls.find((c) => c.url.includes("he_may_analyse"))!.init!.body)), { p_event_id: null }, "non-uuid ignored");
});

Deno.test("analyse-flyer gate: expired JWT -> 401; check failing or not configured -> 503 (fails closed); ANALYSE_GATE=off skips", async () => {
  let g = gated(401);
  let res = await createHandler(g.d)(authed({ imageBase64: "AAAA" }));
  assertEquals(res.status, 401);
  g = gated(500);
  res = await createHandler(g.d)(authed({ imageBase64: "AAAA" }));
  assertEquals(res.status, 503);
  assertEquals((await res.json()).code, "gate_unavailable");
  assert(!g.calls.some((c) => c.url.includes("api.x.ai")));
  g = gated(true, { SUPABASE_ANON_KEY: "" });
  res = await createHandler(g.d)(authed({ imageBase64: "AAAA" }));
  assertEquals(res.status, 503);
  g = gated(false, { ANALYSE_GATE: "off" });
  res = await createHandler(g.d)(authed({ imageBase64: "AAAA" }));
  assertEquals(res.status, 200);
});

// ---- content check (moderation) ----
const SUB = "aaaaaaaa-0000-4000-8000-0000000000a1";
const userJwt = `h.${btoa(JSON.stringify({ sub: SUB, role: "authenticated" })).replace(/=+$/, "")}.s`;
function moderated(level: "none" | "low" | "high", extraEnv: Record<string, string> = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const mod = { nudity_sexual: { severity: level, reason: level === "none" ? "" : "explicit" } };
  const env = { XAI_API_KEY: "k", SUPABASE_URL: "https://p.supabase.co", SUPABASE_ANON_KEY: "anon-key", SUPABASE_SERVICE_ROLE_KEY: "svc", ...extraEnv } as Record<string, string>;
  const d = deps({
    env: (n) => env[n],
    fetch: ((url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes("/rpc/he_may_analyse")) return Promise.resolve(new Response("true"));
      if (String(url).includes("/rpc/he_record_flyer_read")) {
        return Promise.resolve(new Response(JSON.stringify({ read_id: "11111111-0000-4000-8000-000000000001", level, strikes: level === "high" ? 1 : 0, suspended: false })));
      }
      if (String(url).includes("api.x.ai")) return Promise.resolve(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ ...flyer, moderation: mod }) } }] })));
      return Promise.resolve(new Response("[]"));
    }) as unknown as typeof fetch,
  });
  return { d, calls };
}

Deno.test("moderation: clean read is recorded for the caller and returned with its read_id", async () => {
  const { d, calls } = moderated("none");
  const res = await createHandler(d)(authed({ imageBase64: "AAAA" }, userJwt));
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(out.moderation.level, "none");
  assertEquals(out.moderation.read_id, "11111111-0000-4000-8000-000000000001");
  assertEquals(out.title, "Neon Nights");
  const rec = calls.find((c) => c.url.includes("he_record_flyer_read"))!;
  assertEquals((rec.init!.headers as Record<string, string>).Authorization, "Bearer svc", "service role");
  assertEquals(JSON.parse(String(rec.init!.body)).p_user, SUB, "the caller's own id (from the token PostgREST accepted)");
  assertEquals(calls.filter((c) => c.url.includes("api.x.ai")).length, 1, "one Grok call");
});

Deno.test("moderation: low -> full analysis + moderation.level low", async () => {
  const { d } = moderated("low");
  const out = await (await createHandler(d)(authed({ imageBase64: "AAAA" }, userJwt))).json();
  assertEquals(out.moderation.level, "low");
  assertEquals(out.moderation.flagged[0].category, "nudity_sexual");
  assertEquals(out.event_date, "2026-12-11");
});

Deno.test("moderation: high -> {blocked, moderation} only; no event details, no geocoding / matching", async () => {
  const { d, calls } = moderated("high");
  const res = await createHandler(d)(authed({ imageBase64: "AAAA" }, userJwt));
  assertEquals(res.status, 200);
  const out = await res.json();
  assertEquals(out.blocked, true);
  assertEquals(out.moderation.level, "high");
  assertEquals(out.moderation.strikes, 1);
  assertEquals(out.title, undefined);
  assert(!calls.some((c) => c.url.includes("nominatim") || c.url.includes("match_entities")));
});

Deno.test("moderation: ANALYSE_GATE=off never records (no verified user)", async () => {
  const { d, calls } = moderated("low", { ANALYSE_GATE: "off" });
  const out = await (await createHandler(d)(authed({ imageBase64: "AAAA" }, userJwt))).json();
  assertEquals(out.moderation.level, "low");
  assertEquals(out.moderation.read_id, null);
  assert(!calls.some((c) => c.url.includes("he_record_flyer_read")));
});
