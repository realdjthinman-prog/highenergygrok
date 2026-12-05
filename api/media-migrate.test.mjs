import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import handler, { copyOne, verifyOne, runBatch, MAX_COPY_BYTES } from './media-migrate.js'
import { makeR2, r2Config } from './_lib/r2.js'

const ENV = { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'AKID', R2_SECRET_ACCESS_KEY: 'SECRET', R2_BUCKET: 'high-energy-media',
  R2_PUBLIC_BASE: 'https://pub-0123456789abcdef0123456789abcdef.r2.dev', SUPABASE_SERVICE_ROLE_KEY: 'service', MIGRATE_SECRET: 'migrate-secret-123' }
const sha = b => createHash('sha256').update(b).digest('hex')
const IMG = Buffer.alloc(300_000, 7); const VID = Buffer.alloc(2_000_000, 3)

// A fake internet: source hosts + the R2 S3 endpoint (objects kept in a Map, like a mocked S3).
function world({ corrupt = false } = {}) {
  const store = new Map(); const log = []
  const files = {
    'https://highenergy.app/storage/flyers/a.jpeg': { body: IMG, type: 'image/jpeg' },
    'https://highenergy.app/objects/uploads/vid1': { body: VID, type: 'video/quicktime' },
    'https://highenergy.app/objects/uploads/dev1': { body: IMG, type: 'image/jpeg' },
    'https://highenergy.app/objects/uploads/nolen': { body: IMG, type: 'image/png', noLength: true },
    'https://highenergy.app/objects/uploads/page': { body: Buffer.from('<html>'), type: 'text/html' },
    'https://highenergy.app/objects/uploads/huge': { body: Buffer.alloc(10), type: 'video/mp4', fakeLength: MAX_COPY_BYTES + 1 },
  }
  const fetchImpl = async (input, init = {}) => {
    const req = input instanceof Request ? input : new Request(input, init)
    const url = req.url; log.push(`${req.method} ${url.split('?')[0]}`)
    if (url.startsWith('https://acct.r2.cloudflarestorage.com/high-energy-media/')) {
      assert.match(req.headers.get('authorization') || '', /^AWS4-HMAC-SHA256 Credential=AKID\//, 'R2 requests are signed')
      const key = decodeURIComponent(new URL(url).pathname.replace('/high-energy-media/', ''))
      if (req.method === 'PUT') {
        const b = Buffer.from(await req.arrayBuffer())
        assert.equal(Number(req.headers.get('content-length') ?? b.length), b.length)
        store.set(key, { body: corrupt ? Buffer.concat([b, Buffer.from('x')]) : b, type: req.headers.get('content-type') })
        return new Response(null, { status: 200, headers: { etag: `"${sha(b).slice(0, 32)}"` } })
      }
      if (req.method === 'GET') { const o = store.get(key); return o ? new Response(o.body, { status: 200 }) : new Response('', { status: 404 }) }
      if (req.method === 'DELETE') { store.delete(key); return new Response(null, { status: 204 }) }
    }
    const f = files[url]
    if (!f) return new Response('not found', { status: 404, headers: { 'content-type': 'application/json' } })
    const headers = { 'content-type': f.type }
    if (!f.noLength) headers['content-length'] = String(f.fakeLength || f.body.length)
    const body = f.noLength ? new ReadableStream({ start(c) { c.enqueue(new Uint8Array(f.body)); c.close() } }) : f.body
    return new Response(body, { status: 200, headers })
  }
  return { store, log, fetchImpl }
}

const w = world()
const r2 = makeR2(r2Config(ENV), w.fetchImpl)

let out = await copyOne({ key: 'legacy/storage/flyers/a.jpeg', src: 'https://highenergy.app/storage/flyers/a.jpeg' }, r2, w.fetchImpl)
assert.equal(out.ok, true); assert.equal(out.info.sha256, sha(IMG)); assert.equal(out.info.bytes, IMG.length); assert.equal(out.info.content_type, 'image/jpeg')
assert.ok(w.store.get('legacy/storage/flyers/a.jpeg').body.equals(IMG), 'bytes land in R2 unchanged, original name kept')
assert.equal(w.store.get('legacy/storage/flyers/a.jpeg').type, 'image/jpeg')
// extensionless video keeps its type
out = await copyOne({ key: 'legacy/objects/uploads/vid1', src: 'https://highenergy.app/objects/uploads/vid1' }, r2, w.fetchImpl)
assert.equal(out.ok, true); assert.equal(w.store.get('legacy/objects/uploads/vid1').type, 'video/quicktime')
// dead Replit dev preview -> highenergy.app
out = await copyOne({ key: 'legacy/objects/uploads/dev1', src: 'https://x-00-y.kirk.replit.dev/objects/uploads/dev1', alt: 'https://highenergy.app/objects/uploads/dev1' }, r2, w.fetchImpl)
assert.equal(out.ok, true); assert.equal(out.info.used_src, 'https://highenergy.app/objects/uploads/dev1')
// no Content-Length: buffered
out = await copyOne({ key: 'legacy/objects/uploads/nolen', src: 'https://highenergy.app/objects/uploads/nolen' }, r2, w.fetchImpl)
assert.equal(out.ok, true); assert.equal(out.info.sha256, sha(IMG))
// gone everywhere -> dead; html page -> dead; too big -> too_large
out = await copyOne({ key: 'legacy/objects/uploads/x-thumb.webp', src: 'https://highenergy.app/objects/uploads/x-thumb.webp' }, r2, w.fetchImpl)
assert.equal(out.ok, false); assert.equal(out.info.dead, true)
out = await copyOne({ key: 'legacy/objects/uploads/page', src: 'https://highenergy.app/objects/uploads/page' }, r2, w.fetchImpl)
assert.equal(out.info.dead, true)
out = await copyOne({ key: 'legacy/objects/uploads/huge', src: 'https://highenergy.app/objects/uploads/huge' }, r2, w.fetchImpl)
assert.equal(out.info.too_large, true)
assert.ok(!w.store.has('legacy/objects/uploads/huge'))

// verify reads back from R2 over the S3 API
let v = await verifyOne({ key: 'legacy/storage/flyers/a.jpeg', sha256: sha(IMG), bytes: IMG.length }, r2)
assert.equal(v.ok, true); assert.equal(v.info.r2_sha256, sha(IMG))
v = await verifyOne({ key: 'legacy/storage/flyers/a.jpeg', sha256: sha(VID), bytes: IMG.length }, r2)
assert.equal(v.ok, false); assert.match(v.info.error, /checksum/)
v = await verifyOne({ key: 'legacy/missing', sha256: 'x', bytes: 1 }, r2); assert.equal(v.ok, false)
const wc = world({ corrupt: true }); const r2c = makeR2(r2Config(ENV), wc.fetchImpl)
const cc = await copyOne({ key: 'legacy/storage/flyers/a.jpeg', src: 'https://highenergy.app/storage/flyers/a.jpeg' }, r2c, wc.fetchImpl)
v = await verifyOne({ key: 'legacy/storage/flyers/a.jpeg', sha256: cc.info.sha256, bytes: cc.info.bytes }, r2c)
assert.equal(v.ok, false, 'a copy that differs in R2 is caught by verify')

// runBatch against a fake manifest: resumable, idempotent, stops when nothing is left
function fakeDb(rows) {
  const db = rows.map((r, i) => ({ id: i + 1, status: 'pending', attempts: 0, ...r }))
  const calls = []
  const rpc = async (fn, body) => {
    calls.push(fn)
    if (fn === 'media_migration_claim') {
      const pick = db.filter(r => (body.p_mode === 'copy' ? (r.status === 'pending' || (r.status === 'failed' && r.attempts < 5)) : r.status === 'copied') && !r.claimed).slice(0, body.p_limit)
      pick.forEach(r => { r.claimed = true; if (body.p_mode === 'copy') r.attempts++ })
      return pick.map(({ id, key, src, alt, bytes, sha256 }) => ({ id, key, src, alt, bytes, sha256 }))
    }
    if (fn === 'media_migration_record') {
      const r = db.find(x => x.id === body.p_id); r.claimed = false
      if (body.p_mode === 'copy') { if (body.p_ok) Object.assign(r, { status: 'copied', ...body.p_info }); else r.status = body.p_info.dead ? 'dead' : body.p_info.too_large ? 'too_large' : 'failed' }
      else r.status = body.p_ok ? 'verified' : 'failed'
      return r.status
    }
    throw new Error('unexpected ' + fn)
  }
  return { db, rpc, calls }
}
const w2 = world(); const r22 = makeR2(r2Config(ENV), w2.fetchImpl)
const fdb = fakeDb([
  { key: 'legacy/storage/flyers/a.jpeg', src: 'https://highenergy.app/storage/flyers/a.jpeg' },
  { key: 'legacy/objects/uploads/vid1', src: 'https://highenergy.app/objects/uploads/vid1' },
  { key: 'legacy/objects/uploads/dev1', src: 'https://dead.kirk.replit.dev/objects/uploads/dev1', alt: 'https://highenergy.app/objects/uploads/dev1' },
  { key: 'legacy/objects/uploads/gone-thumb.webp', src: 'https://highenergy.app/objects/uploads/gone-thumb.webp' },
])
let b = await runBatch({ action: 'copy', rpc: fdb.rpc, r2: r22, fetchImpl: w2.fetchImpl })
assert.deepEqual(b, { processed: 4, results: { copied: 3, dead: 1 } })
b = await runBatch({ action: 'copy', rpc: fdb.rpc, r2: r22, fetchImpl: w2.fetchImpl })
assert.deepEqual(b, { processed: 0, results: {} }, 'second run copies nothing again')
const puts = w2.log.filter(l => l.startsWith('PUT')).length
b = await runBatch({ action: 'verify', rpc: fdb.rpc, r2: r22, fetchImpl: w2.fetchImpl })
assert.deepEqual(b, { processed: 3, results: { verified: 3 } })
assert.equal(w2.log.filter(l => l.startsWith('PUT')).length, puts, 'verify never writes')
// time budget: stops between batches
let t = 0; const fdb2 = fakeDb(Array.from({ length: 9 }, (_, i) => ({ key: 'legacy/storage/flyers/a.jpeg', src: 'https://highenergy.app/storage/flyers/a.jpeg' })))
b = await runBatch({ action: 'copy', rpc: fdb2.rpc, r2: r22, fetchImpl: w2.fetchImpl, now: () => (t += 20_000), budget: 40_000, concurrency: 3 })
assert.ok(b.processed > 0 && b.processed < 9, 'stops after the time budget; the next call continues')

// handler: who may call
const res = () => ({ statusCode: 0, setHeader() {}, end(x) { this.body = JSON.parse(x) } })
const status = { total: 4, by_status: { verified: 3, dead: 1 }, bytes_copied: 1, problems: [] }
const rpcOk = async (fn) => (fn === 'media_migration_status' ? status : fn === 'media_migration_seed' ? { seeded: 4, new: 4, total: 4 } : fn === 'media_migration_config' ? ENV.R2_PUBLIC_BASE : [])
const authFetch = async (url, init) => {
  if (String(url).endsWith('/auth/v1/user')) { const t = init.headers.Authorization.slice(7); return new Response(JSON.stringify(t === 'admin-jwt' || t === 'user-jwt' ? { id: t === 'admin-jwt' ? '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f' : '11111111-1111-4111-8111-111111111111' } : {}), { status: t.endsWith('-jwt') ? 200 : 401 }) }
  if (String(url).endsWith('/rpc/he_is_admin')) return new Response(JSON.stringify(init.headers.Authorization === 'Bearer admin-jwt'), { status: 200 })
  return new Response('', { status: 404 })
}
const call = async (auth, body, env = ENV, extra = {}) => { const o = res(); await handler({ method: 'POST', headers: auth ? { authorization: auth } : {}, body }, o, { env, rpc: rpcOk, fetch: authFetch, ...extra }); return o }
assert.equal((await call('', { action: 'status' })).statusCode, 401)
assert.equal((await call('Bearer wrong', { action: 'status' })).statusCode, 401)
assert.equal((await call('Bearer user-jwt', { action: 'status' })).statusCode, 401, 'signed in but not an admin')
let o = await call('Bearer admin-jwt', { action: 'seed' }); assert.equal(o.statusCode, 200); assert.equal(o.body.seeded, 4)
o = await call('Bearer migrate-secret-123', { action: 'status' }); assert.equal(o.statusCode, 200); assert.equal(o.body.status.total, 4)
o = await call('Bearer migrate-secret-123', { action: 'nuke' }); assert.equal(o.statusCode, 400)
o = await call('Bearer migrate-secret-123', { action: 'status' }, { ...ENV, R2_SECRET_ACCESS_KEY: '' }); assert.equal(o.statusCode, 500); assert.match(o.body.error, /R2_SECRET_ACCESS_KEY/)
assert.ok(!JSON.stringify(o.body).includes('SECRET"') && !JSON.stringify(o.body).includes('AKID'), 'no key values in responses')
o = await call('Bearer migrate-secret-123', { action: 'status' }, { ...ENV, MIGRATE_SECRET: '' }); assert.equal(o.statusCode, 401, 'no MIGRATE_SECRET set -> the secret path is closed')

// check: preflight + shape. Short test keys still report "R2 keys OK" when the PUT+DELETE works.
o = await call('Bearer migrate-secret-123', { action: 'check' }, ENV, { preflight: async () => ({ ok: true }) })
assert.equal(o.statusCode, 200)
assert.equal(o.body.ok, true)
assert.equal(o.body.keys, 'R2 keys OK')
assert.equal(o.body.shape.ok, false, 'test keys are not 32/64 hex')
assert.ok(o.body.shape.issues.some(s => /R2_ACCESS_KEY_ID length is 4/.test(s)))
assert.ok(!JSON.stringify(o.body).includes('SECRET"') && !JSON.stringify(o.body).includes('AKID'), 'no key values in check')

o = await call('Bearer migrate-secret-123', { action: 'check' }, { ...ENV, R2_ACCESS_KEY_ID: 'x'.repeat(40), R2_SECRET_ACCESS_KEY: 'y'.repeat(40) }, {
  preflight: async () => ({ ok: false, error: 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32' }),
})
assert.equal(o.statusCode, 200)
assert.equal(o.body.ok, false)
assert.match(o.body.error, /R2_ACCESS_KEY_ID length is 40 \(non-hex\), should be 32 hex characters/)
assert.match(o.body.error, /R2_SECRET_ACCESS_KEY length is 40 \(non-hex\), should be 64 hex characters/)
assert.match(o.body.error, /R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32/)
assert.ok(!JSON.stringify(o.body).includes('x'.repeat(40)) && !JSON.stringify(o.body).includes('y'.repeat(40)))

// copyOne surfaces the parsed R2 XML error in the manifest error string
const boom = async (input, init = {}) => {
  const req = input instanceof Request ? input : new Request(input, init)
  if (req.url.startsWith('https://acct.r2.cloudflarestorage.com/')) {
    return new Response('<Error><Code>InvalidArgument</Code><Message>Credential access key has length 40, should be 32</Message></Error>', { status: 400 })
  }
  const headers = { 'content-type': 'image/jpeg', 'content-length': String(IMG.length) }
  return new Response(IMG, { status: 200, headers })
}
const r2boom = makeR2(r2Config(ENV), boom)
out = await copyOne({ key: 'legacy/storage/flyers/img_7128.jpg', src: 'https://highenergy.app/storage/flyers/a.jpeg' }, r2boom, boom)
assert.equal(out.ok, false)
assert.equal(out.info.error, 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32')

console.log('media-migrate tests passed')
