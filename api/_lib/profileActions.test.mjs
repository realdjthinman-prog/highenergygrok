import assert from 'node:assert/strict'
import { cityFromHeaders, normalizeAvatarCheck, verdictFor, providerPhotoUrl, buildAvatarCheck, makeProfileActions, MODERATION_CATEGORIES } from './profileActions.js'
import handler from '../rsvp/[action].js'

// city from Vercel's headers: decoded, cleaned, nothing stored
assert.deepEqual(cityFromHeaders({ 'x-vercel-ip-city': 'Detroit', 'x-vercel-ip-country-region': 'MI', 'x-vercel-ip-country': 'US' }), { city: 'Detroit', region: 'MI', country: 'US', source: 'ip' })
assert.equal(cityFromHeaders({ 'x-vercel-ip-city': 'S%C3%A3o%20Paulo', 'x-vercel-ip-country': 'BR' }).city, 'São Paulo')
assert.equal(cityFromHeaders({ 'x-vercel-ip-city': '<script>x', 'x-vercel-ip-country': 'US' }).city, 'scriptx')
assert.deepEqual(cityFromHeaders({}), {}, 'no header -> no suggestion')

// the same caps as moderation.ts
const ans = (o) => ({ choices: [{ message: { content: JSON.stringify(Object.fromEntries(MODERATION_CATEGORIES.map(c => [c, o[c] || { severity: 'none', reason: '' }]))) } }] })
assert.deepEqual(normalizeAvatarCheck(ans({})), { level: 'none', flagged: [] })
assert.equal(normalizeAvatarCheck(ans({ not_an_event_flyer: { severity: 'high', reason: 'chat screenshot' } })).level, 'low', 'flag-only category is capped at low')
assert.equal(normalizeAvatarCheck(ans({ minors_sexual_context: { severity: 'low', reason: 'x' } })).level, 'high', 'always high')
assert.equal(normalizeAvatarCheck(ans({ nudity_sexual: { severity: 'high', reason: 'nude' }, violence_gore: { severity: 'low', reason: '' } })).flagged[0].category, 'nudity_sexual')
assert.equal(normalizeAvatarCheck('no json here'), null)
assert.equal(normalizeAvatarCheck({ choices: [{ message: { content: '{"foo": 1}' } }] }), null)
assert.equal(verdictFor(null), 'pending', 'no answer -> a human looks')
assert.equal(verdictFor({ level: 'none' }), 'ok'); assert.equal(verdictFor({ level: 'low' }), 'pending'); assert.equal(verdictFor({ level: 'high' }), 'refused')
const req0 = buildAvatarCheck({ imageUrl: 'https://pub-x.r2.dev/a.jpg', model: 'm' })
assert.equal(req0.messages[0].content[0].image_url.url, 'https://pub-x.r2.dev/a.jpg'); assert.equal(req0.response_format.type, 'json_schema')

// provider photos: only Google / Facebook photo hosts
assert.equal(providerPhotoUrl({ avatar_url: 'https://lh3.googleusercontent.com/a/abc=s96-c' }), 'https://lh3.googleusercontent.com/a/abc=s256-c')
assert.ok(providerPhotoUrl({ picture: 'https://platform-lookaside.fbsbx.com/platform/profilepic/?asid=1' }))
assert.equal(providerPhotoUrl({ avatar_url: 'https://evil.example/a.jpg' }), null)
assert.equal(providerPhotoUrl({ avatar_url: 'http://lh3.googleusercontent.com/a' }), null)
assert.equal(providerPhotoUrl({ avatar_url: 'https://169.254.169.254/latest' }), null)

// the actions, through the real rsvp handler
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const ENV = { SUPABASE_SERVICE_ROLE_KEY: 'svc', MEDIA_STORAGE: 'r2', R2_ACCOUNT_ID: 'a', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', R2_BUCKET: 'b', R2_PUBLIC_BASE: 'https://pub-0123456789abcdef0123456789abcdef.r2.dev', XAI_API_KEY: 'x' }
const res = () => ({ statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b ? JSON.parse(b) : null } })
let rpcCalls = []
const fetchFake = async (url, init) => {
  url = String(url)
  if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(init.headers.Authorization === 'Bearer good' ? { id: U } : {}), { status: init.headers.Authorization === 'Bearer good' ? 200 : 401 })
  if (url.includes('/rest/v1/rpc/profile_set_avatar')) { const b = JSON.parse(init.body); rpcCalls.push(b); return new Response(JSON.stringify({ avatar_status: b.p_verdict === 'ok' ? 'ok' : b.p_verdict === 'pending' ? 'pending' : 'removed', avatar_url: b.p_url }), { status: 200 }) }
  throw new Error('unexpected fetch ' + url)
}
const deleted = []
const r2 = { publicUrl: (k) => ENV.R2_PUBLIC_BASE + '/' + k, del: async (k) => { deleted.push(k) }, put: async () => ({}) }
const grokSays = (o) => async () => ans(o)
const call = async (action, { method = 'POST', body, auth = 'Bearer good', headers = {}, grok } = {}) => {
  const out = res()
  await handler({ method, query: { action }, headers: { ...(auth ? { authorization: auth } : {}), ...headers }, body }, out, { env: ENV, fetch: fetchFake, r2, grok: grok || grokSays({}), log: () => {} })
  return out
}
let o = await call('profile-city', { method: 'GET', auth: null, headers: { 'x-vercel-ip-city': 'Detroit', 'x-vercel-ip-country-region': 'MI', 'x-vercel-ip-country': 'US' } })
assert.equal(o.statusCode, 200); assert.equal(o.body.city, 'Detroit'); assert.equal(o.headers['cache-control'], 'private, no-store')
o = await call('profile-avatar', { body: { path: 'avatars/' + U + '/1-ab.jpg' }, auth: 'Bearer bad' }); assert.equal(o.statusCode, 401)
o = await call('profile-avatar', { body: { path: 'avatars/11111111-1111-4111-8111-111111111111/1-ab.jpg' } }); assert.equal(o.statusCode, 400, 'someone else\'s folder')
o = await call('profile-avatar', { body: { path: 'u/' + U + '/1-ab.jpg' } }); assert.equal(o.statusCode, 400, 'not the avatars folder')
o = await call('profile-avatar', { body: { path: 'avatars/' + U + '/1-ab.jpg' } })
assert.equal(o.statusCode, 200); assert.equal(o.body.verdict, 'ok'); assert.equal(rpcCalls.at(-1).p_url, ENV.R2_PUBLIC_BASE + '/avatars/' + U + '/1-ab.jpg'); assert.equal(rpcCalls.at(-1).p_user, U)
o = await call('profile-avatar', { body: { path: 'avatars/' + U + '/2-ab.jpg' }, grok: grokSays({ nudity_sexual: { severity: 'low', reason: 'suggestive' } }) })
assert.equal(o.body.verdict, 'pending'); assert.equal(rpcCalls.at(-1).p_categories[0].category, 'nudity_sexual')
o = await call('profile-avatar', { body: { path: 'avatars/' + U + '/3-ab.jpg' }, grok: grokSays({ hate_symbols: { severity: 'high', reason: 'symbol' } }) })
assert.equal(o.body.verdict, 'refused'); assert.equal(rpcCalls.at(-1).p_url, null, 'a refused picture is not kept'); assert.deepEqual(deleted, ['avatars/' + U + '/3-ab.jpg'])
o = await call('profile-avatar', { body: { path: 'avatars/' + U + '/4-ab.jpg' }, grok: async () => { throw Object.assign(new Error('down'), { code: 'grok_unavailable' }) } })
assert.equal(o.body.verdict, 'pending', 'check down -> review, never auto-shown')
o = await call('profile-avatar', { body: { provider_url: 'https://evil.example/a.jpg' } }); assert.equal(o.statusCode, 400)
const off = res(); await handler({ method: 'POST', query: { action: 'profile-avatar' }, headers: { authorization: 'Bearer good' }, body: { path: 'avatars/' + U + '/1-ab.jpg' } }, off, { env: { ...ENV, MEDIA_STORAGE: '' }, fetch: fetchFake, r2, log: () => {} })
assert.equal(off.statusCode, 503); assert.equal(off.body.error, 'avatar_off')

// ── account-delete (phase 2) ──
{
  const calls = []
  let blocked = false, deployed = true, authStatus = 200
  const listed = ['avatars/' + U + '/1-ab.jpg', 'avatars/' + U + '/9-old.jpg', 'avatars/other/x.jpg']
  const fx = async (url, init = {}) => {
    url = String(url)
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(init.headers.Authorization === 'Bearer good' ? { id: U } : {}), { status: init.headers.Authorization === 'Bearer good' ? 200 : 401 })
    if (url.includes('/rest/v1/rpc/account_delete_check')) {
      calls.push(['check', init.headers.Authorization])
      if (!deployed) return new Response(JSON.stringify({ code: 'PGRST202', message: 'Could not find the function' }), { status: 404 })
      return new Response(JSON.stringify(blocked ? { ok: false, blockers: [{ kind: 'events', count: 1, items: [{ name: 'Future Night' }], why: 'You manage it' }] } : { ok: true, blockers: [] }), { status: 200 })
    }
    if (url.includes('/rest/v1/rpc/account_anonymize')) { calls.push(['anon', init.headers.Authorization, JSON.parse(init.body).p_user]); return new Response(JSON.stringify({ ok: true, avatar_url: ENV.R2_PUBLIC_BASE + '/avatars/' + U + '/1-ab.jpg', private_keys: ['party/p1.jpg', '../evil'], kept: { reservations: 2 } }), { status: 200 }) }
    if (url.includes('/auth/v1/admin/users/')) { calls.push(['auth', init.method, url.split('/').pop(), init.headers.Authorization]); return new Response('{}', { status: authStatus }) }
    throw new Error('unexpected fetch ' + url)
  }
  const gone = [], privGone = []
  const r2d = { ...r2, list: async (p) => { assert.equal(p, 'avatars/' + U + '/'); return listed }, del: async (k) => { gone.push(k) } }
  const go = async (body, auth = 'Bearer good', env = ENV) => { const out = res(); await handler({ method: 'POST', query: { action: 'account-delete' }, headers: auth ? { authorization: auth } : {}, body }, out, { env, fetch: fx, r2: r2d, privateR2: () => ({ del: async (k) => { privGone.push(k) } }), log: () => {} }); return out }
  let d = await go({ confirm: 'DELETE' }, 'Bearer bad'); assert.equal(d.statusCode, 401)
  d = await go({ confirm: 'yes' }); assert.equal(d.statusCode, 400); assert.equal(d.body.error, 'confirm')
  blocked = true
  d = await go({ confirm: 'DELETE' }); assert.equal(d.statusCode, 409); assert.equal(d.body.error, 'blocked'); assert.equal(d.body.blockers[0].kind, 'events')
  assert.ok(!calls.some(c => c[0] === 'anon' || c[0] === 'auth'), 'blocked: nothing removed')
  assert.equal(calls[0][1], 'Bearer good', 'the check runs as the person')
  blocked = false; deployed = false
  d = await go({ confirm: 'DELETE' }); assert.equal(d.statusCode, 503); assert.equal(d.body.error, 'not_deployed')
  deployed = true
  d = await go({ confirm: 'DELETE' })
  assert.equal(d.statusCode, 200); assert.equal(d.body.ok, true); assert.deepEqual(d.body.kept, { reservations: 2 })
  const anonCall = calls.find(c => c[0] === 'anon'); assert.equal(anonCall[1], 'Bearer svc'); assert.equal(anonCall[2], U)
  assert.deepEqual(gone.sort(), ['avatars/' + U + '/1-ab.jpg', 'avatars/' + U + '/9-old.jpg'], 'only their own avatars folder')
  assert.deepEqual(privGone, ['party/p1.jpg'], 'birthday photo removed, unsafe key skipped')
  const authCall = calls.find(c => c[0] === 'auth'); assert.deepEqual(authCall.slice(1), ['DELETE', U, 'Bearer svc'])
  authStatus = 500
  d = await go({ confirm: 'DELETE' }); assert.equal(d.statusCode, 502); assert.equal(d.body.error, 'auth_delete_failed')
}
console.log('profileActions: ok')
