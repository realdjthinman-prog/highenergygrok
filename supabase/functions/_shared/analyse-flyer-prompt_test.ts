import { assert, assertEquals } from "jsr:@std/assert@1";
import Ajv from "npm:ajv@8";
import { ANALYSE_FLYER_JSON_SCHEMA, ANALYSE_FLYER_SYSTEM_PROMPT, buildFramesUserPrompt, buildGrokRequestBody, buildUserPrompt, MAX_FRAMES } from "./analyse-flyer-prompt.ts";
import { processDateInfo } from "./dateTz.ts";

const sample = {
  title: "Neon Nights", venue: "Club Nova", address: "100 Main St", city: "Austin", state: "TX", country: "US",
  description: null, ticket_url: null, ticket_price_raw: "GA $20",
  ticket_pricing_tiers: [{ name: "GA", price: 20, currency: "USD", notes: null }],
  entities: [
    { name: "Nova Crew", role: "organizer", source: "logo", placement: "top", confidence: 0.85, evidence: "wordmark above the title", known_match: null },
    { name: "DJ A", role: "entertainer", source: "text", placement: "lineup", confidence: 0.95, evidence: "first name in the bill", known_match: null },
  ],
  unresolved_marks: [{ description: "small red crest, bottom left", placement: "corner", likely_role: "unknown" }],
  ig_tags: ["@clubnova"],
  age_restriction: "21+", dress_code: null, category: "nightlife", genre_tags: ["house"], table_reservation_info: null,
  date_info: {
    raw_date_text: "FRI DEC 11", dates: [{ month: 12, day: 11, year: null, weekday: "FRI", start_time: "22:00", end_time: "03:00", label: null }], is_range: false,
    year_explicit: false, recurring: null, start_time: "22:00", end_time: "03:00",
  },
  confidence: Object.fromEntries(["title","date_info","venue","address","ticket_url","ticket_pricing_tiers","ig_tags","age_restriction","dress_code","category","table_reservation_info"].map((k) => [k, 0.9])),
  moderation: Object.fromEntries(["nudity_sexual", "violence_gore", "hate_symbols", "drugs_weapons_promo", "not_an_event_flyer", "minors_sexual_context"]
    .map((c) => [c, { severity: "none", reason: "" }])),
  is_ai_flyer: false,
};

Deno.test("schema validates a sample, rejects bad ones", () => {
  const validate = new Ajv.default({ strict: false }).compile(ANALYSE_FLYER_JSON_SCHEMA);
  assert(validate(sample), JSON.stringify(validate.errors));
  assert(!validate({ ...sample, state: "Texas" }));
  assert(!validate({ ...sample, date_info: { ...sample.date_info, start_time: "10pm" } }));
  const { title: _t, ...missing } = sample;
  assert(!validate(missing));
  // each date carries its own times and printed label
  const funeral = { ...sample, date_info: { ...sample.date_info, raw_date_text: "Monday, December 7th | Sunday, December 6th", dates: [
    { month: 12, day: 7, year: null, weekday: "Monday", start_time: "11:00", end_time: null, label: "Service" },
    { month: 12, day: 6, year: null, weekday: "Sunday", start_time: "16:00", end_time: "19:00", label: "Viewing" },
  ], start_time: "16:00", end_time: "19:00" } };
  assert(validate(funeral), JSON.stringify(validate.errors));
  assert(!validate({ ...funeral, date_info: { ...funeral.date_info, dates: [{ month: 12, day: 6, year: null, weekday: null }] } }), "a date without start_time / end_time / label is rejected (strict schema)");
  assert(!validate({ ...funeral, date_info: { ...funeral.date_info, dates: [{ ...funeral.date_info.dates[0], start_time: "11am" }] } }));
});

Deno.test("prompt: every date carries its own times and a printed-only label; the earliest date is the event's", () => {
  const t = ANALYSE_FLYER_SYSTEM_PROMPT;
  assert(t.includes("one object per printed OCCASION"));
  assert(t.includes("NEVER copy a time from another date"));
  assert(t.includes("NEVER invent a label"));
  assert(t.includes("EARLIEST date"));
  assert(t.includes("never mix one date's time with another date"));
  assert(!t.includes("use the main event's times"), "the old 'main event' rule that mixed dates is gone");
});

Deno.test("sample output flows through processDateInfo", async () => {
  const r = await processDateInfo(sample, { refDate: new Date("2026-12-02T12:00:00Z") });
  assertEquals(r.occurrences[0].startUtc, "2026-12-12T04:00:00Z");
});

Deno.test("request body + prompt pieces", () => {
  const b = buildGrokRequestBody({ imageUrl: "https://x/y.jpg" });
  assertEquals(b.response_format.type, "json_schema");
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("NEVER infer the year"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("free before 10pm"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("start_time MUST be null"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("never default to 9 PM"));
  assert(buildUserPrompt().includes("free before 10pm"));

  assert(buildUserPrompt({ venueHint: "Nova" }).includes("Nova"));
  // every schema property is required (strict mode)
  const s = ANALYSE_FLYER_JSON_SCHEMA;
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("WORD-FOR-WORD"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("NEVER invent a label"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("General Admission"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes('name MUST be "" (empty string)'));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("ticket_price_raw"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("MIMIC THE FLYER"));
  assertEquals([...s.required].sort(), Object.keys(s.properties).sort());
});

Deno.test("prompt never hard-codes today's date or a year to default to", () => {
  for (const text of [ANALYSE_FLYER_SYSTEM_PROMPT, buildUserPrompt()]) {
    assert(!/(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+20\d\d/i.test(text), "month + year found");
    assert(!/today\s+is|default\s+to\s+20\d\d/i.test(text), "hard-coded 'today'");
  }
});

// deno-lint-ignore no-explicit-any
const sys = (b: any): string => String(b.messages[0].content);
// deno-lint-ignore no-explicit-any
const parts = (b: any): { type: string }[] => b.messages[1].content;
Deno.test("frames request body: N image parts, addendum only for several frames", () => {
  const one = buildGrokRequestBody({ imageUrl: "https://x/y.jpg" });
  assertEquals(parts(one).filter((p) => p.type === "image_url").length, 1);
  assert(!sys(one).includes("VIDEO / ANIMATED"));
  const many = buildGrokRequestBody({ imageUrls: ["data:a", "data:b", "data:c"] });
  assertEquals(parts(many).filter((p) => p.type === "image_url").length, 3);
  assert(sys(many).startsWith(ANALYSE_FLYER_SYSTEM_PROMPT));
  assert(sys(many).includes("prefer the frame where that text is largest"));
  assert(sys(many).includes("at most 0.2"));
  assertEquals(parts(buildGrokRequestBody({ imageUrls: Array.from({ length: 20 }, (_, i) => `data:${i}`) })).length, MAX_FRAMES + 1);
  let threw = false;
  try { buildGrokRequestBody({}); } catch { threw = true; }
  assert(threw);
  for (const t of [sys(many), buildFramesUserPrompt(4)]) {
    assert(!/(?:january|february|march|april|may|june|july|august|september|october|november|december)\s+20\d\d/i.test(t));
  }
});

Deno.test("prompt: a printed first date next to 'and every Sunday' is a real date (listed once); a pure pattern still gets no invented dates", () => {
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("Do not invent concrete dates for a recurring pattern"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("DECEMBER 13 AND EVERY SUNDAY"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("MUST appear as ONE object in dates"));
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("never add the later repeats"));
});
