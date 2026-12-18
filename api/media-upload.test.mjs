import assert from 'node:assert/strict'
import handler, { validateFiles, validateRecapFiles } from './media-upload.js'
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const ENV = { MEDIA_STORAGE: 'r2', R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'AKID', R2_SECRET_ACCESS_KEY: 'SECRET', R2_BUCKET: 'high-energy-media', R2_PUBLIC_BASE: 'https://pub-0123456789abcdef0123456789abcdef.r2.dev' }
const f = (o = {}) => ({ path: `u/${U}/1700-ab.jpg`, contentType: 'image/jpeg', size: 1000, ...o })

assert.equal(validateFiles([f()], U), null)
assert.equal(validateFiles([f(), f({ path: `u/${U}/1700-ab.mp4`, contentType: 'video/mp4', size: 50 * 1024 * 1024 })], U), null, 'exactly 50 MB is fine')
assert.match(validateFiles([f({ size: 50 * 1024 * 1024 + 1 })], U), /50 MB/)
assert.match(validateFiles([f({ contentType: 'text/html' })], U), /not allowed/)
assert.match(validateFiles([f({ contentType: 'image/svg+xml' })], U), /not allowed/, 'no SVG (scripts)')
assert.match(validateFiles([f({ path: 'u/11111111-1111-4111-8111-111111111111/a.jpg' })], U), /own/)
assert.match(validateFiles([f({ path: 'legacy/storage/flyers/a.jpg' })], U), /own/)
assert.match(validateFiles([f({ size: 0 })], U), /size/)
assert.match(validateFiles([], U), /one or two/); assert.match(validateFiles([f(), f(), f()], U), /one or two/)

const res = () => ({ statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = JSON.parse(b) } })
const req = (body, auth = 'Bearer user-token') => ({ method: 'POST', headers: { authorization: auth }, body })
const asUser = async t => (t === 'user-token' ? { id: U, token: t } : null)
const creator = async () => true

let out = res(); await handler(req({ files: [f()] }), out, { env: { ...ENV, MEDIA_STORAGE: '' }, userFromToken: asUser, canCreate: creator })
assert.equal(out.statusCode, 503); assert.equal(out.body.code, 'r2_off', 'flag off -> client falls back to Supabase')
out = res(); await handler(req({ files: [f()] }), out, { env: { ...ENV, R2_SECRET_ACCESS_KEY: '' }, userFromToken: asUser, canCreate: creator })
assert.equal(out.statusCode, 503, 'R2 env incomplete -> still Supabase')
out = res(); await handler(req({ files: [f()] }, ''), out, { env: ENV, userFromToken: asUser, canCreate: creator }); assert.equal(out.statusCode, 401)
out = res(); await handler({ method: 'GET', headers: {} }, out, { env: ENV }); assert.equal(out.statusCode, 405)
out = res(); await handler(req({ files: [f({ size: 60e6 })] }), out, { env: ENV, userFromToken: asUser, canCreate: creator }); assert.equal(out.statusCode, 400)

out = res(); await handler(req(JSON.stringify({ files: [f(), f({ path: `u/${U}/1700-ab.mov`, contentType: 'video/quicktime', size: 2000 })] })), out, { env: ENV, userFromToken: asUser, canCreate: creator })
assert.equal(out.statusCode, 200)
const [a, b] = out.body.files
assert.equal(a.publicUrl, `${ENV.R2_PUBLIC_BASE}/u/${U}/1700-ab.jpg`)
const url = new URL(a.uploadUrl)
assert.equal(url.host, 'acct.r2.cloudflarestorage.com'); assert.equal(url.pathname, `/high-energy-media/u/${U}/1700-ab.jpg`)
assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host;if-none-match', 'size, type and no-overwrite are signed')
assert.equal(url.searchParams.get('X-Amz-Expires'), '600')
assert.ok(!a.uploadUrl.includes('SECRET'), 'secret never in the URL')
assert.deepEqual(a.headers, { 'content-type': 'image/jpeg', 'if-none-match': '*' })
assert.equal(b.headers['content-type'], 'video/quicktime')
assert.ok(!JSON.stringify(out.body).includes('SECRET'))
console.log('media-upload tests passed')

// role-gated create: only admins / approved promoters / venues get upload URLs (asked as the caller)
let asked = null
out = res(); await handler(req({ files: [f()] }), out, { env: ENV, userFromToken: asUser, canCreate: async t => { asked = t; return false } })
assert.equal(out.statusCode, 403); assert.equal(out.body.code, 'he_cannot_create'); assert.equal(asked, 'user-token', 'checked with the caller\'s token')
assert.ok(!out.body.files, 'no upload URL')
out = res(); await handler(req({ files: [f()] }), out, { env: ENV, userFromToken: asUser, canCreate: async () => { throw new Error('he_can_create failed (404)') } })
assert.equal(out.statusCode, 502, 'check failing -> fails closed (not 503, which would mean R2 off)'); assert.equal(out.body.code, 'gate_unavailable')
out = res(); await handler(req({ files: [f()] }), out, { env: ENV, userFromToken: asUser, canCreate: async () => 'true' })
assert.equal(out.statusCode, 403, 'only a real true passes')
out = res(); await handler(req({ files: [f()] }), out, { env: { ...ENV, MEDIA_STORAGE: '' }, userFromToken: asUser, canCreate: async () => false })
assert.equal(out.statusCode, 503, 'R2 off still says r2_off first (the Supabase bucket policy gates that path)')
// default checker: POST /rest/v1/rpc/he_can_create with the user's token
let seen = null
const fakeFetch = async (url, init) => { seen = { url, init }; return new Response('true', { status: 200 }) }
out = res(); await handler(req({ files: [f()] }), out, { env: ENV, userFromToken: asUser, fetch: fakeFetch, r2: { presignPut: async () => 'https://acct.r2.cloudflarestorage.com/x', publicUrl: p => p } })
assert.equal(out.statusCode, 200); assert.match(seen.url, /\/rest\/v1\/rpc\/he_can_create$/); assert.equal(seen.init.headers.Authorization, 'Bearer user-token')

// profile pictures (user profiles phase 1): any signed-in account, own avatars/ folder, images only, 2 MB, no posting access needed
{
  const { validateAvatarFiles } = await import('./media-upload.js')
  const av = (o = {}) => ({ path: 'avatars/' + U + '/1700-ab.jpg', contentType: 'image/jpeg', size: 30000, ...o })
  assert.equal(validateAvatarFiles([av()], U), null)
  assert.equal(validateAvatarFiles([av({ size: 2 * 1024 * 1024 })], U), null, 'exactly 2 MB is fine')
  assert.match(validateAvatarFiles([av({ size: 2 * 1024 * 1024 + 1 })], U), /2 MB/)
  assert.match(validateAvatarFiles([av({ contentType: 'video/mp4', path: 'avatars/' + U + '/1700-ab.mp4' })], U), /folder|JPG/)
  assert.match(validateAvatarFiles([av({ contentType: 'image/gif' })], U), /JPG/)
  assert.match(validateAvatarFiles([av({ path: 'avatars/11111111-1111-4111-8111-111111111111/1700-ab.jpg' })], U), /own/)
  assert.match(validateAvatarFiles([av({ path: 'u/' + U + '/1700-ab.jpg' })], U), /own/)
  assert.match(validateAvatarFiles([av(), av()], U), /one picture/)
  let gateAsked = false
  out = res(); await handler(req({ kind: 'avatar', files: [av()] }), out, { env: ENV, userFromToken: asUser, canCreate: async () => { gateAsked = true; return false } })
  assert.equal(out.statusCode, 200, 'a guest may upload their picture'); assert.equal(gateAsked, false, 'posting access is not asked')
  assert.equal(out.body.files[0].publicUrl, ENV.R2_PUBLIC_BASE + '/avatars/' + U + '/1700-ab.jpg')
  assert.equal(new URL(out.body.files[0].uploadUrl).searchParams.get('X-Amz-SignedHeaders'), 'content-length;content-type;host;if-none-match')
  out = res(); await handler(req({ kind: 'avatar', files: [av({ path: 'u/' + U + '/1700-ab.jpg' })] }), out, { env: ENV, userFromToken: asUser, canCreate: creator })
  assert.equal(out.statusCode, 400, 'the avatar kind cannot reach the flyer folder')
  out = res(); await handler(req({ kind: 'avatar', files: [av()] }, ''), out, { env: ENV, userFromToken: asUser }); assert.equal(out.statusCode, 401)
  out = res(); await handler(req({ files: [av()] }), out, { env: ENV, userFromToken: asUser, canCreate: async () => false })
  assert.equal(out.statusCode, 403, 'without kind avatar it is a normal upload, gated as before')
  console.log('media-upload avatar tests passed')
}

// recap uploads: any signed-in user (no he_can_create needed), only own events/<id>/recap/(photo|video)/<uid>-*
const E = '11111111-1111-4111-8111-111111111111'
const rf = (o = {}) => ({ path: `events/${E}/recap/photo/${U}-1700-ab-crowd.jpg`, contentType: 'image/jpeg', size: 2048, ...o })
assert.equal(validateRecapFiles([rf()], U), null)
assert.equal(validateRecapFiles([rf({ path: `events/${E}/recap/video/${U}-1700-ab-clip.mp4`, contentType: 'video/mp4', size: 10_000_000 }), rf()], U), null)
assert.match(validateRecapFiles([rf({ path: `events/${E}/recap/photo/22222222-2222-4222-8222-222222222222-1700-ab.jpg` })], U), /own/)
assert.match(validateRecapFiles([rf({ path: `u/${U}/1700-ab.jpg` })], U), /own/)
let recapCheckedCreate = false
out = res(); await handler(req({ kind: 'recap', files: [rf()] }), out, { env: ENV, userFromToken: asUser, canCreate: async () => { recapCheckedCreate = true; return false } })
assert.equal(out.statusCode, 200, 'any signed-in user can upload recap media without he_can_create')
assert.equal(recapCheckedCreate, false, 'recap upload skips he_can_create')
assert.equal(out.body.files[0].publicUrl, `${ENV.R2_PUBLIC_BASE}/events/${E}/recap/photo/${U}-1700-ab-crowd.jpg`)
