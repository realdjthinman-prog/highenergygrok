// Cloudflare R2 over its S3 API (aws4fetch signs the requests). Server-only: the keys come from Vercel env and are
// never logged, returned or sent to the browser.
//   R2_ACCOUNT_ID          32 hex (Cloudflare account id, not a URL)
//   R2_ACCESS_KEY_ID       32 hex S3 Access Key ID from R2 -> Manage R2 API Tokens (not a Cloudflare API token)
//   R2_SECRET_ACCESS_KEY   64 hex S3 Secret Access Key from the same page
//   R2_BUCKET              e.g. high-energy-media
//   R2_PUBLIC_BASE         e.g. https://pub-<hash>.r2.dev  (later https://media.highenergy.app); no trailing slash
//   MEDIA_STORAGE          'r2' to send new uploads to R2; anything else keeps them in the Supabase flyers bucket
import { AwsClient, AwsV4Signer } from 'aws4fetch'
import { isSafeKey, publicUrl } from '../../src/lib/mediaKeys.js'

const trim = v => (v == null ? '' : String(v).trim())

export function r2Config(env = process.env) {
  const c = {
    accountId: trim(env.R2_ACCOUNT_ID), accessKeyId: trim(env.R2_ACCESS_KEY_ID), secretAccessKey: trim(env.R2_SECRET_ACCESS_KEY),
    bucket: trim(env.R2_BUCKET), publicBase: trim(env.R2_PUBLIC_BASE).replace(/\/+$/, ''),
  }
  const missing = Object.entries({ R2_ACCOUNT_ID: c.accountId, R2_ACCESS_KEY_ID: c.accessKeyId, R2_SECRET_ACCESS_KEY: c.secretAccessKey, R2_BUCKET: c.bucket, R2_PUBLIC_BASE: c.publicBase })
    .filter(([, v]) => !v).map(([k]) => k)
  return { ...c, ok: missing.length === 0 && /^https:\/\/[a-z0-9.-]+$/i.test(c.publicBase), missing }
}

export function uploadsOnR2(env = process.env) {
  return String(env.MEDIA_STORAGE || '').toLowerCase() === 'r2' && r2Config(env).ok
}

// Lengths and character classes only — never the values themselves.
export function r2CredentialShape(cfg = {}) {
  const issues = []
  const hex = (name, value, length) => {
    if (!value) { issues.push(`${name} is missing`); return }
    const isHex = /^[0-9a-f]+$/i.test(value)
    if (value.length === length && isHex) return
    const kind = isHex ? 'hex' : 'non-hex'
    issues.push(`${name} length is ${value.length} (${kind}), should be ${length} hex characters`)
  }
  if (cfg.accountId && (/^https?:\/\//i.test(cfg.accountId) || cfg.accountId.includes('.'))) {
    issues.push('R2_ACCOUNT_ID looks like a host or URL, should be a 32-character hex account id')
  } else {
    hex('R2_ACCOUNT_ID', cfg.accountId, 32)
  }
  hex('R2_ACCESS_KEY_ID', cfg.accessKeyId, 32)
  hex('R2_SECRET_ACCESS_KEY', cfg.secretAccessKey, 64)
  if (cfg.bucket && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(cfg.bucket)) {
    issues.push(`R2_BUCKET length is ${cfg.bucket.length} and is not a valid bucket name shape`)
  }
  return { ok: issues.length === 0, issues }
}

const MAX_ERR_CODE = 80
const MAX_ERR_MSG = 200

function decodeBasicXml(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

// Strip anything that looks like a credential, signature or long secret token. Never include values.
export function sanitizeR2Text(s, max = MAX_ERR_MSG) {
  let t = String(s || '')
  t = t.replace(/AWS4-HMAC-SHA256\s+Credential=[^\s<&]+/gi, 'AWS4-HMAC-SHA256 Credential=[redacted]')
  t = t.replace(/\bAuthorization:\s*[^\s<&]+/gi, 'Authorization: [redacted]')
  t = t.replace(/\b(?:X-Amz-)?(?:Credential|Signature|Security-Token)=[^\s<&]+/gi, m => `${m.split('=')[0]}=[redacted]`)
  t = t.replace(/\bAKIA[A-Z0-9]{16}\b/g, '[redacted]')
  t = t.replace(/\b[A-Fa-f0-9]{64}\b/g, '[64 hex chars]')
  t = t.replace(/\b[A-Fa-f0-9]{32}\b/g, '[32 hex chars]')
  t = t.replace(/\b[A-Za-z0-9_/+=-]{40,}\b/g, m => (/^[A-Fa-f0-9]+$/.test(m) ? `[${m.length} hex chars]` : `[${m.length} chars]`))
  t = t.replace(/\s+/g, ' ').trim()
  if (t.length > max) t = t.slice(0, max).trimEnd()
  return t
}

export function parseR2ErrorXml(text) {
  const xml = String(text || '')
  const field = name => {
    const m = new RegExp(`<${name}>\\s*([^<]*)\\s*</${name}>`, 'i').exec(xml)
    return m ? decodeBasicXml(m[1].trim()) : ''
  }
  return { code: sanitizeR2Text(field('Code'), MAX_ERR_CODE), message: sanitizeR2Text(field('Message'), MAX_ERR_MSG) }
}

export async function formatR2Error(method, r) {
  let body = ''
  try { body = await r.text() } catch { /* ignore */ }
  const { code, message } = parseR2ErrorXml(body)
  const fallback = !code && !message ? sanitizeR2Text(body.replace(/<[^>]+>/g, ' '), MAX_ERR_MSG) : ''
  if (code && message) return `R2 ${method} ${r.status} ${code}: ${message}`
  if (code) return `R2 ${method} ${r.status} ${code}`
  if (message || fallback) return `R2 ${method} ${r.status}: ${message || fallback}`
  return `R2 ${method} ${r.status}`
}

export function safeContentType(value) {
  const t = String(value || '').split(';')[0].trim().toLowerCase()
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(t) ? t : 'application/octet-stream'
}

export function safeAmzMeta(value) {
  const s = String(value || '')
  if (!s || s.length > 128 || /[^\x20-\x7E]/.test(s)) return ''
  return s
}

// Per-segment encoding. aws4fetch decodes the URL pathname and re-encodes once for the signature, so this does not double-encode.
export function encodeR2Key(key) {
  return String(key).split('/').map(encodeURIComponent).join('/')
}

export async function preflightR2(r2, now = Date.now()) {
  const key = `_preflight/${now}.txt`
  const body = new TextEncoder().encode('ok')
  try {
    await r2.put(key, body, { contentType: 'text/plain', length: body.byteLength, cacheControl: 'no-store' })
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 300) }
  }
  try { await r2.del(key) } catch { /* PUT worked; a tiny leftover is harmless */ }
  return { ok: true }
}

export function makeR2(cfg, fetchImpl = fetch) {
  if (!cfg?.ok) throw new Error('R2 is not configured')
  const aws = new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: 'auto' })
  const endpoint = `https://${cfg.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(cfg.bucket)}`
  const objUrl = key => { if (!isSafeKey(key)) throw new Error('unsafe key'); return `${endpoint}/${encodeR2Key(key)}` }
  const send = async (url, init) => fetchImpl(await aws.sign(url, init))

  return {
    endpoint,
    publicUrl: key => publicUrl(cfg.publicBase, key),
    // Prefer a buffered body (Buffer / Uint8Array / ArrayBuffer) with Content-Length set. Streams are accepted only
    // when `length` is given; they are sent with UNSIGNED-PAYLOAD. Migration copies are always buffered.
    async put(key, body, { contentType, length, cacheControl = 'public, max-age=31536000, immutable', sha256 } = {}) {
      const headers = { 'content-type': safeContentType(contentType), 'cache-control': cacheControl }
      let payload = body
      if (payload instanceof ArrayBuffer) payload = new Uint8Array(payload)
      const buffered = payload && typeof payload.byteLength === 'number' && typeof payload.getReader !== 'function'
      if (buffered) {
        headers['content-length'] = String(payload.byteLength)
      } else if (typeof payload?.getReader === 'function') {
        if (length == null) {
          payload = Buffer.from(await new Response(payload).arrayBuffer())
          headers['content-length'] = String(payload.byteLength)
        } else {
          headers['content-length'] = String(length)
          headers['x-amz-content-sha256'] = 'UNSIGNED-PAYLOAD'
        }
      } else if (length != null) {
        headers['content-length'] = String(length)
      }
      const meta = safeAmzMeta(sha256)
      if (meta) headers['x-amz-meta-sha256'] = meta
      const stream = typeof payload?.getReader === 'function'
      const r = await send(objUrl(key), { method: 'PUT', headers, body: payload, ...(stream ? { duplex: 'half' } : {}) })
      if (!r.ok) throw new Error(await formatR2Error('PUT', r))
      return { etag: (r.headers.get('etag') || '').replace(/"/g, '') }
    },
    async head(key) {
      const r = await send(objUrl(key), { method: 'HEAD' })
      if (r.status === 404) return null
      if (!r.ok) throw new Error(await formatR2Error('HEAD', r))
      return { bytes: Number(r.headers.get('content-length') || 0), etag: (r.headers.get('etag') || '').replace(/"/g, ''), contentType: r.headers.get('content-type') || '', sha256: r.headers.get('x-amz-meta-sha256') || '' }
    },
    async get(key) {
      const r = await send(objUrl(key), { method: 'GET' })
      if (!r.ok) throw new Error(await formatR2Error('GET', r))
      return r
    },
    // Keys under a prefix (ListObjectsV2, first `max` only). Used to clear one person's avatars/<user id>/ folder.
    async list(prefix, max = 200) {
      if (!isSafeKey(String(prefix || '').replace(/\/$/, '') + '/x')) throw new Error('unsafe prefix')
      const u = new URL(endpoint)
      u.searchParams.set('list-type', '2'); u.searchParams.set('prefix', prefix); u.searchParams.set('max-keys', String(Math.max(1, Math.min(1000, max))))
      const r = await send(u.toString(), { method: 'GET' })
      if (!r.ok) throw new Error(await formatR2Error('LIST', r))
      const xml = await r.text()
      return [...xml.matchAll(/<Key>([^<]{1,1024})<\/Key>/g)].map(m => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'"))
    },
    async del(key) {
      const r = await send(objUrl(key), { method: 'DELETE' })
      if (!r.ok && r.status !== 404) throw new Error(await formatR2Error('DELETE', r))
      return true
    },
    // Presigned PUT the browser uses directly. Content-Type and Content-Length are signed, so the upload must send
    // exactly that type and exactly that many bytes (this is how the 50 MB cap is enforced; R2 has no POST policy).
    // If-None-Match: * is signed too, so an existing file can never be overwritten (same as upsert: false).
    async presignPut(key, { contentType, length, expires = 600 } = {}) {
      const u = new URL(objUrl(key))
      u.searchParams.set('X-Amz-Expires', String(expires))
      const signer = new AwsV4Signer({ method: 'PUT', url: u.toString(), headers: { 'content-type': contentType, 'content-length': String(length), 'if-none-match': '*' },
        accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: 'auto', signQuery: true, allHeaders: true })
      return (await signer.sign()).url.toString()
    },
    // Presigned GET for a PRIVATE bucket (the guest photo): valid for `expires` seconds (default 5 minutes). With a filename the browser saves it
    // as an attachment with that name. Nothing is public: without this link the object cannot be read.
    async presignGet(key, { expires = 300, filename = '' } = {}) {
      const u = new URL(objUrl(key))
      u.searchParams.set('X-Amz-Expires', String(Math.max(1, Math.min(3600, Number(expires) || 300))))
      const name = String(filename || '').replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 100)
      if (name) u.searchParams.set('response-content-disposition', `attachment; filename="${name}"`)
      const signer = new AwsV4Signer({ method: 'GET', url: u.toString(), accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: 'auto', signQuery: true })
      return (await signer.sign()).url.toString()
    },
  }
}
