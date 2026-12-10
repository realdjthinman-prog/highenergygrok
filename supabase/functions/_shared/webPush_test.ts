import { assert, assertEquals } from "jsr:@std/assert@1";
import { b64urlDecode, b64urlEncode, type Bytes, concat, encryptPayload, hkdf, vapidAuthorization } from "./webPush.ts";

const te = new TextEncoder();

// The browser side of RFC 8291, to prove the server's body decrypts.
async function decrypt(body: Bytes, uaKeys: CryptoKeyPair, authSecret: Bytes): Promise<string> {
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPublic = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const uaPublic = new Uint8Array(await crypto.subtle.exportKey("raw", uaKeys.publicKey));
  const asKey = await crypto.subtle.importKey("raw", asPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, uaKeys.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]);
  const pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, key, ct));
  assertEquals(pt[pt.length - 1], 2, "last-record delimiter");
  return new TextDecoder().decode(pt.slice(0, -1));
}

Deno.test("aes128gcm body round-trips and has the RFC 8291 header", async () => {
  const ua = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const p256dh = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey("raw", ua.publicKey)));
  const msg = JSON.stringify({ title: "High Energy Events", body: "DJ Traxtion was just added to Afro Plus Dancehall · Sat Dec 19" });
  const body = await encryptPayload(te.encode(msg), { p256dh, auth: b64urlEncode(auth) });
  assertEquals([...body.slice(16, 20)], [0, 0, 16, 0]);
  assertEquals(body[20], 65);
  assertEquals(await decrypt(body, ua, auth), msg);
});

Deno.test("VAPID header: ES256 JWT for the push origin, verifiable with the public key", async () => {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  const vapid = { publicKey: b64urlEncode(pub), privateKey: jwk.d!, subject: "mailto:alerts@highenergy.app" };
  const h = await vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", vapid, 1_000_000);
  const m = h.match(/^vapid t=([^,]+), k=(.+)$/)!;
  assert(m);
  assertEquals(m[2], vapid.publicKey);
  const [head, claims, sig] = m[1].split(".");
  const c = JSON.parse(new TextDecoder().decode(b64urlDecode(claims)));
  assertEquals(c, { aud: "https://fcm.googleapis.com", exp: 1_000_000 + 43200, sub: "mailto:alerts@highenergy.app" });
  assert(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, kp.publicKey, b64urlDecode(sig), te.encode(`${head}.${claims}`)));
});
