import { assert, assertEquals } from "jsr:@std/assert@1";
import { createHandler, deliver, emailFor, type Item } from "./handler.ts";
import { b64urlEncode } from "../_shared/webPush.ts";

const item = (over: Partial<Item> = {}): Item => ({
  id: 7, event_id: "e0000000-0000-0000-0000-000000000001", title: "DJ Traxtion was just added to Afro Plus Dancehall · Sat Dec 19 at Club Caribbean",
  body: "You follow DJ Traxtion.", url: "https://highenergy.app/e/e0000000-0000-0000-0000-000000000001", email: "a@example.test",
  unsubscribe_token: "11111111-2222-3333-4444-555555555555", push: null, email_pending: true, push_pending: false, ...over,
});
const envOf = (o: Record<string, string>) => (k: string) => o[k];

Deno.test("no RESEND_API_KEY: email skipped, nothing fetched", async () => {
  let calls = 0;
  const r = await deliver(item(), { fetch: (() => { calls++; return Promise.resolve(new Response("")); }) as typeof fetch, env: envOf({}) });
  assertEquals(r, { id: 7, email: "skipped", email_error: "no_provider" });
  assertEquals(calls, 0);
});

Deno.test("email: Resend request with one-click unsubscribe headers", async () => {
  let req: { url: string; init: RequestInit } | null = null;
  const fetchFn = ((url: string, init: RequestInit) => { req = { url, init }; return Promise.resolve(new Response('{"id":"x"}', { status: 200 })); }) as unknown as typeof fetch;
  const r = await deliver(item(), { fetch: fetchFn, env: envOf({ RESEND_API_KEY: "re_test", SUPABASE_URL: "https://ref.supabase.co" }) });
  assertEquals(r.email, "sent");
  assertEquals(req!.url, "https://api.resend.com/emails");
  const body = JSON.parse(String(req!.init.body));
  assertEquals(body.to, ["a@example.test"]);
  assertEquals(body.from, "High Energy Events <alerts@highenergy.app>");
  assertEquals(body.headers["List-Unsubscribe"], "<https://ref.supabase.co/functions/v1/follow-alerts/unsubscribe?t=11111111-2222-3333-4444-555555555555>");
  assertEquals(body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert(body.html.includes("https://highenergy.app/unsubscribe?t=11111111-2222-3333-4444-555555555555"));
});

Deno.test("email html escapes event text", () => {
  const e = emailFor(item({ title: "<b>x</b> & y" }), { from: "f", site: "https://s", supabaseUrl: "https://r" });
  assert(e.html.includes("&lt;b&gt;x&lt;/b&gt; &amp; y") && !e.html.includes("<b>x"));
});

Deno.test("resend 429 -> retry, 422 -> failed", async () => {
  const mk = (s: number) => (() => Promise.resolve(new Response("nope", { status: s }))) as unknown as typeof fetch;
  assertEquals((await deliver(item(), { fetch: mk(429), env: envOf({ RESEND_API_KEY: "k" }) })).email, "retry");
  assertEquals((await deliver(item(), { fetch: mk(422), env: envOf({ RESEND_API_KEY: "k" }) })).email, "failed");
});

Deno.test("push: sent / gone per endpoint; skipped without VAPID key", async () => {
  const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const p256dh = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const subs = [{ endpoint: "https://push.example/ok", p256dh, auth }, { endpoint: "https://push.example/gone", p256dh, auth }];
  const it = item({ email_pending: false, push_pending: true, push: subs });
  assertEquals((await deliver(it, { fetch: fetch, env: envOf({}) })).push, "skipped");
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]) as CryptoKeyPair;
  const pub = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
  const d = (await crypto.subtle.exportKey("jwk", kp.privateKey)).d!;
  const seen: Record<string, Headers> = {};
  const fetchFn = ((url: string, init: RequestInit) => { seen[url] = new Headers(init.headers); return Promise.resolve(new Response(null, { status: url.endsWith("gone") ? 410 : 201 })); }) as unknown as typeof fetch;
  const r = await deliver(it, { fetch: fetchFn, env: envOf({ VAPID_PRIVATE_KEY: d, VAPID_PUBLIC_KEY: pub }) });
  assertEquals(r.push, "sent");
  assertEquals(r.ok, ["https://push.example/ok"]);
  assertEquals(r.gone, ["https://push.example/gone"]);
  assertEquals(seen["https://push.example/ok"].get("content-encoding"), "aes128gcm");
  assert(seen["https://push.example/ok"].get("authorization")!.startsWith("vapid t="));
});

Deno.test("drain: claim -> deliver -> report; unsubscribe routes", async () => {
  const calls: string[] = [];
  let claimed = 0;
  let reported: unknown = null;
  const fetchFn = ((url: string, init: RequestInit) => {
    calls.push(url);
    if (url.endsWith("/rpc/alerts_claim")) return Promise.resolve(new Response(JSON.stringify(claimed++ ? [] : [item()]), { status: 200 }));
    if (url.endsWith("/rpc/alerts_report")) { reported = JSON.parse(String(init.body)); return Promise.resolve(new Response("1")); }
    if (url.endsWith("/rpc/alerts_unsubscribe")) return Promise.resolve(new Response("true"));
    return Promise.resolve(new Response("?", { status: 500 }));
  }) as unknown as typeof fetch;
  const h = createHandler({ fetch: fetchFn, env: envOf({ SUPABASE_URL: "https://ref.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "srk" }), sleep: () => Promise.resolve() });
  const res = await h(new Request("https://ref.supabase.co/follow-alerts", { method: "POST", body: "{}" }));
  assertEquals(await res.json(), { items: 1, emails_sent: 0 });
  assertEquals(reported, { p_results: [{ id: 7, email: "skipped", email_error: "no_provider" }] });
  const get = await h(new Request("https://ref.supabase.co/follow-alerts/unsubscribe?t=11111111-2222-3333-4444-555555555555"));
  assertEquals(get.status, 302);
  assertEquals(get.headers.get("location"), "https://highenergy.app/unsubscribe?t=11111111-2222-3333-4444-555555555555");
  const post = await h(new Request("https://ref.supabase.co/follow-alerts/unsubscribe?t=11111111-2222-3333-4444-555555555555", { method: "POST", body: "List-Unsubscribe=One-Click" }));
  assertEquals(await post.json(), { unsubscribed: true });
  assertEquals((await h(new Request("https://ref.supabase.co/follow-alerts/unsubscribe?t=bad", { method: "POST" }))).status, 400);
  assertEquals((await h(new Request("https://ref.supabase.co/follow-alerts"))).status, 405);
});
