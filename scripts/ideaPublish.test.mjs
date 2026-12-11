// Event ideas stage 4: "Publish as draft" (/api/admin/ideas?action=publish -> admin_publish_event_idea). Run: node scripts/ideaPublish.test.mjs
import assert from 'node:assert/strict'
import handler, { parsePublishBody } from '../api/admin/ideas.js'
import { publishState, publishErrorText, IDEA_TABS } from '../src/lib/eventIdeas.js'

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = u(1), IDEA = u(555), EV = u(777)
const FLY = 'https://pub-0123456789abcdef0123456789abcdef.r2.dev/u/x/1-a-idea-flyer.jpg'

// ---- body validation
assert.deepEqual(parsePublishBody({ id: IDEA }), { id: IDEA, flyer_url: null, force: false })
assert.deepEqual(parsePublishBody({ id: IDEA.toUpperCase(), flyer_url: FLY, force: true }), { id: IDEA, flyer_url: FLY, force: true })
for (const bad of [null, {}, { id: 'x' }, { id: IDEA, flyer_url: 'http://a.b/c' }, { id: IDEA, flyer_url: 'javascript:alert(1)' }, { id: IDEA, flyer_url: 'https://a.b/' + 'x'.repeat(600) }, { id: IDEA, force: 'yes' }]) {
  assert.throws(() => parsePublishBody(bad), (e) => e.status === 400 && e.code === 'validation', JSON.stringify(bad))
}

// ---- handler
const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) })
const err = (status, j) => ({ ok: false, status, json: async () => j, text: async () => JSON.stringify(j) })
function mockFetch({ admin = true, publish } = {}) {
  const calls = []
  const f = async (url, opts = {}) => {
    const path = new URL(url).pathname
    const tok = (opts.headers?.Authorization || '').replace('Bearer ', '')
    if (path === '/auth/v1/user') return tok === 'good' ? ok({ id: ADMIN }) : err(401, {})
    const fn = path.split('/').pop(); const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ fn, body })
    if (fn === 'he_is_admin') return ok(admin)
    if (fn === 'admin_publish_event_idea') return publish(body)
    return err(404, {})
  }
  f.calls = calls
  return f
}
async function call({ token = 'good', body = { id: IDEA }, admin = true, method = 'POST', publish = () => ok({ action: 'drafted', event_id: EV, published: true, hidden: true, idea: { id: IDEA, status: 'published', published_event_id: EV } }) } = {}) {
  const fetch = mockFetch({ admin, publish })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const req = { method, url: '/api/admin/ideas?action=publish', headers: token ? { authorization: `Bearer ${token}` } : {}, body }
  await handler(req, res, { fetch, env: {}, image: async () => { throw new Error('no images in publish') }, r2: null, now: () => 0, log: () => {} })
  return { status: res.statusCode, body: res.body, fetch }
}
let r = await call({ method: 'GET' }); assert.equal(r.status, 405)
r = await call({ token: '' }); assert.equal(r.status, 401)
r = await call({ admin: false }); assert.equal(r.status, 403); assert.ok(!r.fetch.calls.some(c => c.fn === 'admin_publish_event_idea'), 'non-admins never reach the RPC')
r = await call({ body: { id: 'x' } }); assert.equal(r.status, 400)

r = await call({ body: { id: IDEA, flyer_url: FLY } })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.action, 'drafted'); assert.equal(r.body.event_id, EV); assert.equal(r.body.hidden, true)
assert.deepEqual(r.fetch.calls.find(c => c.fn === 'admin_publish_event_idea').body, { p_id: IDEA, p_flyer_url: FLY, p_force: false })
r = await call({ publish: () => ok({ action: 'already', event_id: EV }) }); assert.equal(r.status, 200); assert.equal(r.body.action, 'already')
// look-alike event: 409 with the event; force is passed through on the second try
r = await call({ publish: () => ok({ action: 'match', event_id: EV, event: { id: EV }, published: false, message: 'An event that looks the same is already posted.' }) })
assert.equal(r.status, 409); assert.equal(r.body.error, 'match'); assert.equal(r.body.event_id, EV)
r = await call({ body: { id: IDEA, force: true } }); assert.equal(r.fetch.calls.find(c => c.fn === 'admin_publish_event_idea').body.p_force, true)
// anything submit_flyer returns other than 'created' is not a draft
r = await call({ publish: () => ok({ action: 'duplicate', event_id: EV, published: false, message: 'Already posted. Nothing was added.' }) }); assert.equal(r.status, 409); assert.equal(r.body.error, 'duplicate')
// before the SQL
r = await call({ publish: () => err(404, { code: 'PGRST202', message: 'Could not find the function public.admin_publish_event_idea' }) }); assert.equal(r.status, 501); assert.equal(r.body.error, 'not_installed')
// the RPC's own checks and the create path's gates keep their message
r = await call({ publish: () => err(400, { code: 'P0001', message: 'validation: Add a date to the idea before publishing' }) }); assert.equal(r.status, 400); assert.match(r.body.message, /Add a date/)
r = await call({ publish: () => err(400, { code: 'P0001', message: 'not_found: idea not found' }) }); assert.equal(r.status, 404)
r = await call({ publish: () => err(400, { code: 'P0001', message: 'You can post up to 10 new events every 24 hours', details: 'he_post_cap' }) }); assert.equal(r.status, 429); assert.equal(r.body.error, 'he_post_cap')
r = await call({ publish: () => err(403, { code: '42501', message: 'Creating events needs approval', details: 'he_cannot_create' }) }); assert.equal(r.status, 403); assert.equal(r.body.error, 'he_cannot_create')
r = await call({ publish: () => err(400, { code: 'P0001', message: 'publish_event: title is too long (max 300 characters)' }) }); assert.equal(r.status, 400); assert.match(r.body.message, /title is too long/)
r = await call({ publish: () => err(403, { code: '42501', message: 'admins only' }) }); assert.equal(r.status, 403); assert.equal(r.body.error, 'forbidden')

// ---- UI helpers
assert.ok(IDEA_TABS.some(([k]) => k === 'published'))
assert.deepEqual(publishState({ idea_date: '2027-01-01' }, null), { show: false })
assert.deepEqual(publishState({ idea_date: '2027-01-01' }, FLY), { show: true, disabled: false })
assert.equal(publishState({}, FLY).disabled, true); assert.match(publishState({}, FLY).hint, /date/)
assert.equal(publishState({ idea_date: '2027-01-01' }, FLY, false).disabled, true)
assert.deepEqual(publishState({ published_event_id: EV }, FLY), { show: false, drafted: true })
assert.match(publishErrorText({ status: 501, code: 'not_installed' }), /database step/)
assert.match(publishErrorText({ status: 409, code: 'match', message: 'An event that looks the same' }), /looks the same/)
assert.match(publishErrorText({ status: 429, code: 'he_post_cap', message: 'You can post up to 10' }), /up to 10/)
assert.match(publishErrorText({ status: 403, code: 'he_cannot_create' }), /cannot create/)
assert.match(publishErrorText({ status: 0, code: 'network' }), /Network/)

console.log('ideaPublish tests ok')
