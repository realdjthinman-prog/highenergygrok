// Pure WebCrypto Web Push sender (RFC 8291 aes128gcm + RFC 8292 VAPID ES256), zero npm dependencies.
// Mirrors supabase/functions/_shared/webPush.ts for Node 20+ Vercel Functions.
const te = new TextEncoder()

function b64uToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4)
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function bytesToB64u(b) {
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function concat(...parts) {
  const n = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(n)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

async function hkdf(salt, ikm, info, len) {
  const key = await crypto.subtle.importKey('raw', salt.length ? salt : new Uint8Array(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const prk = new Uint8Array(await crypto.subtle.sign('HMAC', key, ikm))
  const prkKey = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const t1 = new Uint8Array(await crypto.subtle.sign('HMAC', prkKey, concat(info, new Uint8Array([1]))))
  return t1.slice(0, len)
}

async function encryptPayload(payloadBytes, p256dhB64, authB64) {
  const uaPubBytes = b64uToBytes(p256dhB64)
  const authSecret = b64uToBytes(authB64)
  const uaPub = await crypto.subtle.importKey('raw', uaPubBytes, { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const asPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey))
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPub }, asKeys.privateKey, 256))
  const salt = crypto.getRandomValues(new Uint8Array(16))

  const keyInfo = concat(te.encode('WebPush: info\0'), uaPubBytes, asPubBytes)
  const ikm = await hkdf(authSecret, shared, keyInfo, 32)
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12)

  const plaintext = concat(payloadBytes, new Uint8Array([2]))
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt'])
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext))

  const rs = new Uint8Array(4)
  new DataView(rs.buffer).setUint32(0, 4096)
  const header = concat(salt, rs, new Uint8Array([asPubBytes.length]), asPubBytes)
  return concat(header, ciphertext)
}

async function vapidJwt(endpoint, vapid) {
  const pub = b64uToBytes(vapid.publicKey)
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('bad VAPID public key')
  const x = bytesToB64u(pub.slice(1, 33))
  const y = bytesToB64u(pub.slice(33, 65))
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d: vapid.privateKey, ext: false },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  )
  const aud = new URL(endpoint).origin
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600
  const hdr = bytesToB64u(te.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const pl = bytesToB64u(te.encode(JSON.stringify({ aud, exp, sub: vapid.subject || 'mailto:alerts@highenergy.app' })))
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(`${hdr}.${pl}`)))
  return `${hdr}.${pl}.${bytesToB64u(sig)}`
}

export async function sendWebPush(sub, payload, vapid, fetchImpl = fetch) {
  if (!vapid?.publicKey || !vapid?.privateKey || !sub?.endpoint || !sub?.p256dh || !sub?.auth) {
    return { ok: false, status: 0, skipped: true }
  }
  const body = await encryptPayload(te.encode(JSON.stringify(payload)), sub.p256dh, sub.auth)
  const jwt = await vapidJwt(sub.endpoint, vapid)
  const res = await fetchImpl(sub.endpoint, {
    method: 'POST',
    headers: {
      TTL: '86400',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
    },
    body,
    signal: AbortSignal.timeout(10_000),
  })
  return { ok: res.ok, status: res.status, gone: res.status === 404 || res.status === 410 }
}
