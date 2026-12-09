import { assert, assertEquals } from "jsr:@std/assert@1";
import Ajv from "npm:ajv@8";
import { jwtSub, MODERATION_CATEGORIES, MODERATION_SCHEMA, normalizeModeration, recordFlyerRead } from "./moderation.ts";
import { ANALYSE_FLYER_JSON_SCHEMA, ANALYSE_FLYER_SYSTEM_PROMPT, buildGrokRequestBody } from "./analyse-flyer-prompt.ts";

const none = Object.fromEntries(MODERATION_CATEGORIES.map((c) => [c, { severity: "none", reason: "" }]));

Deno.test("moderation schema: every category required, severity none|low|high only", () => {
  const v = new Ajv.default({ strict: false }).compile(MODERATION_SCHEMA);
  assert(v(none), JSON.stringify(v.errors));
  assert(!v({ ...none, nudity_sexual: { severity: "medium", reason: "" } }));
  const { hate_symbols: _h, ...missing } = none;
  assert(!v(missing));
  assert(!v({ ...none, extra: { severity: "none", reason: "" } }));
});

Deno.test("moderation rides in the ONE flyer read: required in the analysis schema and described in the system prompt", () => {
  assert((ANALYSE_FLYER_JSON_SCHEMA.required as readonly string[]).includes("moderation"));
  assertEquals(ANALYSE_FLYER_JSON_SCHEMA.properties.moderation, MODERATION_SCHEMA);
  assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes("CONTENT CHECK (moderation)"));
  for (const c of MODERATION_CATEGORIES) assert(ANALYSE_FLYER_SYSTEM_PROMPT.includes(c), c);
  assert(/Funeral programs, memorial/.test(ANALYSE_FLYER_SYSTEM_PROMPT), "memorial programs are event material");
  // still one request, one schema
  const body = buildGrokRequestBody({ imageUrl: "data:image/jpeg;base64,AAAA" });
  assertEquals(body.response_format.json_schema.schema, ANALYSE_FLYER_JSON_SCHEMA);
  assertEquals(body.messages.length, 2);
});

Deno.test("normalizeModeration: level = worst category; caps the model cannot override", () => {
  assertEquals(normalizeModeration(none), { level: "none", flagged: [] });
  assertEquals(normalizeModeration(undefined), { level: "none", flagged: [] }, "missing (older prompt) = none");
  assertEquals(normalizeModeration("junk"), { level: "none", flagged: [] });
  const low = normalizeModeration({ ...none, nudity_sexual: { severity: "low", reason: " lingerie focus " } });
  assertEquals(low, { level: "low", flagged: [{ category: "nudity_sexual", severity: "low", reason: "lingerie focus" }] });
  // flag-only categories never block
  assertEquals(normalizeModeration({ ...none, drugs_weapons_promo: { severity: "high", reason: "pills" } }).level, "low");
  assertEquals(normalizeModeration({ ...none, not_an_event_flyer: { severity: "high", reason: "selfie" } }).level, "low");
  // minors: any signal is high
  assertEquals(normalizeModeration({ ...none, minors_sexual_context: { severity: "low", reason: "x" } }).level, "high");
  // worst first
  const mixed = normalizeModeration({ ...none, not_an_event_flyer: { severity: "low", reason: "meme" }, violence_gore: { severity: "high", reason: "gore" } });
  assertEquals(mixed.level, "high");
  assertEquals(mixed.flagged.map((f) => f.category), ["violence_gore", "not_an_event_flyer"]);
  // unknown severities are none; long reasons are cut
  assertEquals(normalizeModeration({ ...none, hate_symbols: { severity: "HIGH!", reason: "" } }).level, "none");
  assertEquals(normalizeModeration({ ...none, hate_symbols: { severity: "low", reason: "x".repeat(500) } }).flagged[0].reason.length, 120);
});

Deno.test("jwtSub: reads sub from a token PostgREST already accepted; junk -> null", () => {
  const payload = btoa(JSON.stringify({ sub: "aaaaaaaa-0000-4000-8000-000000000001", role: "authenticated" })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  assertEquals(jwtSub(`h.${payload}.s`), "aaaaaaaa-0000-4000-8000-000000000001");
  assertEquals(jwtSub("user-jwt"), null);
  assertEquals(jwtSub("a.!!!.b"), null);
  assertEquals(jwtSub(`h.${btoa(JSON.stringify({ sub: "not-a-uuid" }))}.s`), null);
});

Deno.test("recordFlyerRead: service-role RPC; never throws", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const env = (n: string) => ({ SUPABASE_URL: "https://p.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: "svc" } as Record<string, string>)[n];
  const ok = await recordFlyerRead({
    env,
    fetch: ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify({ read_id: "r1", level: "high", strikes: 2, suspended: false })));
    }) as unknown as typeof fetch,
  }, { userId: "u1", moderation: { level: "high", flagged: [] }, frames: 3, mediaKind: "video", eventId: null });
  assertEquals(ok, { read_id: "r1", strikes: 2, suspended: false, record_error: null });
  assertEquals(calls[0].url, "https://p.supabase.co/rest/v1/rpc/he_record_flyer_read");
  assertEquals((calls[0].init.headers as Record<string, string>).Authorization, "Bearer svc");
  assertEquals(JSON.parse(String(calls[0].init.body)), { p_user: "u1", p_moderation: { level: "high", flagged: [] }, p_frames: 3, p_media_kind: "video", p_event_id: null });
  const failing = { env, fetch: (() => Promise.resolve(new Response("{}", { status: 500 }))) as unknown as typeof fetch };
  assertEquals((await recordFlyerRead(failing, { userId: "u1", moderation: { level: "none", flagged: [] }, frames: 1, mediaKind: "image", eventId: null })).record_error, "rpc_500");
  const throwing = { env, fetch: (() => Promise.reject(new Error("down"))) as unknown as typeof fetch };
  assertEquals((await recordFlyerRead(throwing, { userId: "u1", moderation: { level: "none", flagged: [] }, frames: 1, mediaKind: "image", eventId: null })).record_error, "down");
  assertEquals((await recordFlyerRead(throwing, { userId: null, moderation: { level: "none", flagged: [] }, frames: 1, mediaKind: "image", eventId: null })).record_error, "no_user");
});
