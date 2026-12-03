import { assert, assertEquals } from "jsr:@std/assert@1";
import { createHandler, type Deps } from "./handler.ts";

const REF = new Date("2026-12-02T12:00:00Z");

const flyer = {
  title: "Neon Nights", venue: "Club Nova", address: "100 Main St", city: "Austin", state: "TX", country: "US",
  description: null, ticket_url: null, ticket_price_raw: "GA $20",
  ticket_pricing_tiers: [{ name: "GA", price: 20, currency: "USD", notes: null }],
  promoters: ["Nova Crew"], hosts: [], entertainers: ["DJ A"], sponsors: [], ig_tags: ["@clubnova"],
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
    env: (n) => ({ XAI_API_KEY: "test-key" } as Record<string, string>)[n],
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
  assertEquals(out.ticket_pricing_tiers[0].quantity, 100);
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
    env: (n) => ({ XAI_API_KEY: "k", GOOGLE_MAPS_API_KEY: "g" } as Record<string, string>)[n],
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
