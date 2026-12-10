/**
 * Web Push with no dependencies (WebCrypto only): RFC 8291 payload encryption (aes128gcm) + RFC 8292 VAPID (ES256 JWT).
 * Works in Supabase Edge Functions, Deno and browsers. Keys are base64url: the VAPID public key is the 65-byte uncompressed
 * P-256 point, the private key the 32-byte scalar (the format `npx web-push generate-vapid-keys` prints).
 */
const te = new TextEncoder();
const newBytes = (n: number) => new Uint8Array(n);
/** Uint8Array backed by a plain ArrayBuffer (what WebCrypto accepts under every TypeScript version). */
export type Bytes = ReturnType<typeof newBytes>;

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function b64urlDecode(s: string): Bytes {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  const out = newBytes(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function concat(...parts: Uint8Array[]): Bytes {
  const out = newBytes(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}
/** HKDF-SHA256 with a single expand block (length <= 32). */
export async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, length);
}

export type PushKeys = { p256dh: string; auth: string };

/** RFC 8291 aes128gcm body for one subscription. `fixed` is for tests only (deterministic salt / sender key). */
export async function encryptPayload(
  payload: Bytes,
  keys: PushKeys,
  fixed?: { salt?: Bytes; senderKeys?: CryptoKeyPair },
): Promise<Bytes> {
  const uaPublic = b64urlDecode(keys.p256dh);
  const authSecret = b64urlDecode(keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error("bad p256dh");
  if (authSecret.length < 16) throw new Error("bad auth");
  const sender = fixed?.senderKeys ??
    (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", sender.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, sender.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = fixed?.salt ?? crypto.getRandomValues(newBytes(16));
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(payload, new Uint8Array([2]))));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, ct);
}

export type Vapid = { publicKey: string; privateKey: string; subject: string };

/** `Authorization: vapid t=<jwt>, k=<public key>` for one push service origin. */
export async function vapidAuthorization(endpoint: string, vapid: Vapid, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = b64urlDecode(vapid.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("bad VAPID public key");
  const jwk = { kty: "EC", crv: "P-256", x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33, 65)), d: vapid.privateKey, ext: true };
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64urlEncode(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: vapid.subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, te.encode(`${head}.${claims}`)));
  return `vapid t=${head}.${claims}.${b64urlEncode(sig)}, k=${vapid.publicKey}`;
}

export type PushSubscriptionRow = { endpoint: string; p256dh: string; auth: string };

/** Sends one push. Returns the push service's HTTP status (201 = queued; 404 / 410 = subscription gone). */
export async function sendWebPush(
  fetchFn: typeof fetch,
  sub: PushSubscriptionRow,
  payload: unknown,
  vapid: Vapid,
  opts: { ttl?: number; urgency?: string; topic?: string } = {},
): Promise<number> {
  const body = await encryptPayload(te.encode(JSON.stringify(payload)), { p256dh: sub.p256dh, auth: sub.auth });
  const headers: Record<string, string> = {
    "Content-Encoding": "aes128gcm",
    "Content-Type": "application/octet-stream",
    TTL: String(opts.ttl ?? 86400),
    Urgency: opts.urgency ?? "normal",
    Authorization: await vapidAuthorization(sub.endpoint, vapid),
  };
  if (opts.topic) headers.Topic = opts.topic.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32);
  const res = await fetchFn(sub.endpoint, { method: "POST", headers, body });
  try { await res.body?.cancel(); } catch { /* ignore */ }
  return res.status;
}
