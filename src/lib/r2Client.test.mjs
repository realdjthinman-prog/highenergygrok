// Browser side of the R2 move: upload with presigned PUT (falls back to Supabase), the admin copy loop, proxy sources.
import assert from 'node:assert/strict'
import { runMediaMove, summarize } from './mediaMove.js'
import { flyerSrc, flyerAbsolute } from './flyer.js'
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const BASE = 'https://pub-0123456789abcdef0123456789abcdef.r2.dev'

// ---- proxy URLs ----
assert.equal(flyerSrc(`${BASE}/legacy/storage/flyers/a.jpeg`, { w: 640 }), '/api/flyer?r=legacy%2Fstorage%2Fflyers%2Fa.jpeg&w=640')
assert.equal(flyerSrc(`https://media.highenergy.app/u/${U}/1-x.mp4`), `/api/flyer?r=${encodeURIComponent(`u/${U}/1-x.mp4`)}`, 'custom domain later: same proxy')
assert.equal(flyerAbsolute(`${BASE}/legacy/storage/flyers/a.jpeg`), `${BASE}/legacy/storage/flyers/a.jpeg`, 'crawlers get the public R2 URL')
assert.equal(flyerSrc('/storage/flyers/a.jpeg'), '/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg', 'legacy rows unchanged before the rewrite')

const { parseRequest, sourcesFor } = await import('../../api/flyer.js')
const env = { R2_PUBLIC_BASE: BASE }
let p = parseRequest('/api/flyer?r=legacy%2Fstorage%2Fflyers%2Fa.jpeg')
assert.deepEqual(sourcesFor(p, env), [`${BASE}/legacy/storage/flyers/a.jpeg`, 'https://highenergy.app/storage/flyers/a.jpeg'], 'R2 first, highenergy.app fallback')
assert.deepEqual(sourcesFor(p, {}), ['https://highenergy.app/storage/flyers/a.jpeg'])
p = parseRequest('/api/flyer?u=%2Fstorage%2Fflyers%2Fa.jpeg')
assert.deepEqual(sourcesFor(p, env), [`${BASE}/legacy/storage/flyers/a.jpeg`, 'https://highenergy.app/storage/flyers/a.jpeg'])
p = parseRequest(`/api/flyer?r=${encodeURIComponent(`u/${U}/1-x.mp4`)}`)
assert.equal(p.key, `u/${U}/1-x-poster.jpg`, 'video -> poster')
assert.deepEqual(sourcesFor(p, env), [`${BASE}/u/${U}/1-x-poster.jpg`, `https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/${U}/1-x-poster.jpg`])
p = parseRequest(`/api/flyer?s=${encodeURIComponent(`u/${U}/1-x.jpg`)}`)
assert.deepEqual(sourcesFor(p, {}), [`https://amcigukirevotwxzjlxq.supabase.co/storage/v1/object/public/flyers/u/${U}/1-x.jpg`])
for (const bad of ['../x', 'avatars/x.jpg', 'legacy/assets/x.jpg', `u/${U}/a-thumb.webp`, 'legacy//storage/x']) assert.equal(parseRequest('/api/flyer?r=' + encodeURIComponent(bad)), null, bad)

// ---- upload: R2 when on, Supabase when off ----
globalThis.document = undefined
const { uploadFlyerMedia } = await import('./flyerMediaBrowser.js')
function fakeSupabase() {
  const uploads = []
  return { uploads, auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) },
    storage: { from: () => ({ upload: async (path) => { uploads.push(path); return { error: null } }, getPublicUrl: path => ({ data: { publicUrl: `https://sb.test/flyers/${path}` } }) }) } }
}
const file = { name: 'flyer.jpg', type: 'image/jpeg', size: 1234 }
const puts = []
const r2Fetch = async (url, init) => {
  if (url === '/api/media-upload') {
    assert.equal(init.headers.Authorization, 'Bearer jwt')
    const body = JSON.parse(init.body)
    return new Response(JSON.stringify({ files: body.files.map(f => ({ path: f.path, uploadUrl: `https://acct.r2.cloudflarestorage.com/b/${f.path}?sig`, publicUrl: `${BASE}/${f.path}`, headers: { 'content-type': f.contentType, 'if-none-match': '*' } })) }), { status: 200 })
  }
  puts.push({ url, init }); return new Response(null, { status: 200 })
}
let sb = fakeSupabase()
let m = await uploadFlyerMedia(sb, file, { kind: 'image' }, { userId: U, fetchImpl: r2Fetch })
assert.match(m.flyer_url, new RegExp(`^${BASE}/u/${U}/\\d+-\\w+\\.jpg$`))
assert.equal(sb.uploads.length, 0, 'nothing went to Supabase')
assert.equal(puts.length, 1); assert.equal(puts[0].init.method, 'PUT'); assert.equal(puts[0].init.headers['if-none-match'], '*')
assert.deepEqual(m.storage_paths, [m.flyer_url.slice(BASE.length + 1)], 'storage paths are the same u/<user>/ keys')
// video: poster + original
puts.length = 0
m = await uploadFlyerMedia(fakeSupabase(), { name: 'clip.mov', type: 'video/mov', size: 9000 }, { kind: 'video', posterBlob: { size: 50, type: 'image/jpeg' } }, { userId: U, fetchImpl: r2Fetch })
assert.equal(puts.length, 2); assert.match(m.flyer_url, /-poster\.jpg$/); assert.match(m.flyer_media_url, /\.mov$/)
assert.equal(puts[1].init.headers['content-type'], 'video/quicktime', 'video/mov is sent as video/quicktime')
// flag off -> Supabase (and remembered for the session)
const offFetch = async (url) => { if (url === '/api/media-upload') return new Response(JSON.stringify({ code: 'r2_off' }), { status: 503 }); throw new Error('no PUT expected') }
sb = fakeSupabase()
m = await uploadFlyerMedia(sb, file, { kind: 'image' }, { userId: U, fetchImpl: offFetch })
assert.equal(sb.uploads.length, 1); assert.match(m.flyer_url, /^https:\/\/sb\.test\/flyers\/u\//)

// R2 PUT refused by CORS / dropped (TypeError "Load failed" on iPhone) -> Supabase, not a thrown "offline" error
const { _resetR2ForTests } = await import('./flyerMediaBrowser.js')
_resetR2ForTests()
const corsFetch = async (url, init) => { if (url === '/api/media-upload') return r2Fetch(url, init); throw new TypeError('Load failed') }
sb = fakeSupabase()
m = await uploadFlyerMedia(sb, file, { kind: 'image' }, { userId: U, fetchImpl: corsFetch })
assert.equal(sb.uploads.length, 1, 'fell back to the Supabase bucket'); assert.match(m.flyer_url, /^https:\/\/sb\.test\/flyers\/u\//)
// R2 PUT answered non-OK (e.g. 403 bad signature) -> Supabase too
_resetR2ForTests()
const badFetch = async (url, init) => { if (url === '/api/media-upload') return r2Fetch(url, init); return new Response('<Error/>', { status: 403 }) }
sb = fakeSupabase()
m = await uploadFlyerMedia(sb, { name: 'clip.mov', type: 'video/mov', size: 9000 }, { kind: 'video', posterBlob: { size: 50, type: 'image/jpeg' } }, { userId: U, fetchImpl: badFetch })
assert.equal(sb.uploads.length, 2, 'poster and original both go to Supabase'); assert.match(m.flyer_url, /^https:\/\/sb\.test\/flyers\/u\/.*-poster\.jpg$/)

// ---- admin loop ----
const seq = []
const counts = { copy: 3, verify: 2 }
const loopFetch = async (url, init) => {
  const { action } = JSON.parse(init.body); seq.push(action)
  if (action === 'check') return new Response(JSON.stringify({ action, ok: true, keys: 'R2 keys OK', status: { total: 10, by_status: { verified: 9, dead: 1 }, bytes_copied: 2 ** 30, problems: [] } }), { status: 200 })
  const processed = action === 'seed' ? undefined : (counts[action]-- > 0 ? 5 : 0)
  return new Response(JSON.stringify({ action, processed, status: { total: 10, by_status: { verified: 9, dead: 1 }, bytes_copied: 2 ** 30, problems: [] } }), { status: 200 })
}
const st = await runMediaMove({ token: 't', fetchImpl: loopFetch })
assert.deepEqual(seq, ['seed', 'check', 'copy', 'copy', 'copy', 'copy', 'verify', 'verify', 'verify'])
assert.deepEqual(summarize(st), { total: 10, verified: 9, copied: 0, pending: 0, problems: 1, gb: '1.00', done: true })
const blocked = []
await assert.rejects(runMediaMove({ token: 't', fetchImpl: async (url, init) => {
  const { action } = JSON.parse(init.body); blocked.push(action)
  if (action === 'check') return new Response(JSON.stringify({ action, ok: false, keys: 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32', error: 'R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32', status: { total: 10, by_status: {} } }), { status: 200 })
  return new Response(JSON.stringify({ action, processed: 0, status: { total: 10, by_status: {} } }), { status: 200 })
} }), /R2 PUT 400 InvalidArgument: Credential access key has length 40, should be 32/)
assert.deepEqual(blocked, ['seed', 'check'], 'a failed preflight does not start the copy')
await assert.rejects(runMediaMove({ token: 't', fetchImpl: async () => new Response(JSON.stringify({ error: 'Admins only' }), { status: 401 }) }), /Admins only/)
console.log('r2 client tests passed')
