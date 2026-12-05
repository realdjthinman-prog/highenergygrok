// Cloudflare R2 over its S3 API (aws4fetch signs the requests). Server-only: the keys come from Vercel env and are
// never logged, returned or sent to the browser.
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY  (secret: R2 API token, Object Read & Write on one bucket)
//   R2_BUCKET        e.g. high-energy-media
//   R2_PUBLIC_BASE   e.g. https://pub-<hash>.r2.dev  (later https://media.highenergy.app); no trailing slash
//   MEDIA_STORAGE    'r2' to send new uploads to R2; anything else keeps them in the Supabase flyers bucket
import { AwsClient, AwsV4Signer } from 'aws4fetch'
import { isSafeKey, publicUrl } from '../../src/lib/mediaKeys.js'

export function r2Config(env = process.env) {
  const c = {
    accountId: env.R2_ACCOUNT_ID, accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    bucket: env.R2_BUCKET, publicBase: String(env.R2_PUBLIC_BASE || '').replace(/\/+$/, ''),
  }
  const missing = Object.entries({ R2_ACCOUNT_ID: c.accountId, R2_ACCESS_KEY_ID: c.accessKeyId, R2_SECRET_ACCESS_KEY: c.secretAccessKey, R2_BUCKET: c.bucket, R2_PUBLIC_BASE: c.publicBase })
    .filter(([, v]) => !v).map(([k]) => k)
  return { ...c, ok: missing.length === 0 && /^https:\/\/[a-z0-9.-]+$/i.test(c.publicBase), missing }
}

export function uploadsOnR2(env = process.env) {
  return String(env.MEDIA_STORAGE || '').toLowerCase() === 'r2' && r2Config(env).ok
}

const encKey = key => key.split('/').map(encodeURIComponent).join('/')

export function makeR2(cfg, fetchImpl = fetch) {
  if (!cfg?.ok) throw new Error('R2 is not configured')
  const aws = new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: 'auto' })
  const endpoint = `https://${cfg.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(cfg.bucket)}`
  const objUrl = key => { if (!isSafeKey(key)) throw new Error('unsafe key'); return `${endpoint}/${encKey(key)}` }
  const send = async (url, init) => fetchImpl(await aws.sign(url, init))

  return {
    endpoint,
    publicUrl: key => publicUrl(cfg.publicBase, key),
    // body: Buffer / Uint8Array / ReadableStream (stream needs `length`). Streams are sent with UNSIGNED-PAYLOAD.
    async put(key, body, { contentType, length, cacheControl = 'public, max-age=31536000, immutable', sha256 } = {}) {
      const headers = { 'content-type': contentType || 'application/octet-stream', 'cache-control': cacheControl }
      if (length != null) headers['content-length'] = String(length)
      if (sha256) headers['x-amz-meta-sha256'] = sha256
      const stream = typeof body?.getReader === 'function'
      if (stream) headers['x-amz-content-sha256'] = 'UNSIGNED-PAYLOAD'
      const r = await send(objUrl(key), { method: 'PUT', headers, body, ...(stream ? { duplex: 'half' } : {}) })
      if (!r.ok) throw new Error(`R2 PUT ${r.status}`)
      return { etag: (r.headers.get('etag') || '').replace(/"/g, '') }
    },
    async head(key) {
      const r = await send(objUrl(key), { method: 'HEAD' })
      if (r.status === 404) return null
      if (!r.ok) throw new Error(`R2 HEAD ${r.status}`)
      return { bytes: Number(r.headers.get('content-length') || 0), etag: (r.headers.get('etag') || '').replace(/"/g, ''), contentType: r.headers.get('content-type') || '', sha256: r.headers.get('x-amz-meta-sha256') || '' }
    },
    async get(key) {
      const r = await send(objUrl(key), { method: 'GET' })
      if (!r.ok) throw new Error(`R2 GET ${r.status}`)
      return r
    },
    async del(key) {
      const r = await send(objUrl(key), { method: 'DELETE' })
      if (!r.ok && r.status !== 404) throw new Error(`R2 DELETE ${r.status}`)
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
  }
}
