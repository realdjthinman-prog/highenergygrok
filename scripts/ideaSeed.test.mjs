// Phase A: seeded ideas, locks vs warnings, lead time, batch top-up, the /api/admin/ideas route. Run: node scripts/ideaSeed.test.mjs
import assert from 'node:assert/strict'
import { computePatterns, validateConcepts, LEAD_DAYS } from '../api/_lib/eventIdeas.js'
import { parseSeedText, normalizeSeed, horizonFor, topUpSkeletons, generateSeeded, generateBatchWeb } from '../api/_lib/ideaSeed.js'
import handler from '../api/admin/ideas.js'
import { seedBody, searchPeople, seedErrorText } from '../src/lib/eventIdeas.js'

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const V1 = u(901), V2 = u(902), A = u(1), B = u(2), C = u(3), X = u(4)
const ev = (n, date, venue_id, title = 'Afro Plus Dancehall') => ({ id: u(100 + n), title, venue_id, venue: '', category: 'nightlife', when: `${date}T00:00:00+00:00`, series: null })
const events = [ev(1, '2026-09-03', V1), ev(2, '2026-10-01', V1), ev(3, '2026-11-05', V1), ev(4, '2026-11-07', V2, 'Bashment'), ev(5, '2025-12-25', V1, 'Christmas Bash'), ev(6, '2026-10-03', V2, 'Bashment')]
const lineups = []
for (const e of events) for (const p of [A, B]) lineups.push({ event_id: e.id, person_id: p, role: 'entertainer', order: null })
lineups.push({ event_id: events[3].id, person_id: C, role: 'entertainer', order: null }, { event_id: events[5].id, person_id: C, role: 'entertainer', order: null }, { event_id: events[3].id, person_id: X, role: 'entertainer', order: null })
const src = { events, lineups,
  people: [{ id: A, name: 'High Energy Sound', type: 'sound_system' }, { id: B, name: 'DJ Bee', type: 'dj' }, { id: C, name: 'DJ Cecilia', type: 'dj', aliases: ['Cee Money'] }, { id: X, name: 'Unnamed entertainer 1234', type: 'artist' }],
  venues: [{ id: V1, name: 'The Office', city: 'Detroit' }, { id: V2, name: 'Club Caribbean', city: 'Detroit', aliases: ['Club Carib'] }],
  styles: [{ event_id: events[2].id, themes: ['dancehall', 'afrobeats'], designer: 'MD GRAPHIC DESIGNS', layout: 'collage_of_photos' }, { event_id: events[3].id, themes: ['dancehall'], designer: null, layout: 'single_photo_hero' },
    { event_id: events[5].id, themes: ['dancehall'], designer: null, layout: 'single_photo_hero' }] }
const today = '2026-12-09'
const refs = src.styles.map(s => s.event_id)

// ---- description parsing
assert.deepEqual(parseSeedText('old school R&B night in February at Club Caribbean', src, today),
  { venue_id: V2, date_from: '2027-02-01', date_to: '2027-02-28', themes: ['old school', 'r&b'] })
const pd = parseSeedText('Cecilia and High Energy Sound on a friday', src, today)
assert.deepEqual(pd.people.sort(), [A, C].sort(), 'core name without the DJ prefix and the full name both count'); assert.equal(pd.weekday, 5)
assert.equal(parseSeedText('Cee Money at Club Carib', src, today).venue_id, V2, 'venue alias')
assert.deepEqual(parseSeedText('Cee Money at Club Carib', src, today).people, [C], 'person alias')
assert.equal(parseSeedText('we may do a dancehall thing', src, today).date_from, undefined, '"may" the verb is not a month')
assert.equal(parseSeedText('Feb 14 at The Office', src, today).date, '2027-02-14')
assert.deepEqual(parseSeedText('', src, today), {})

// ---- normalizeSeed: explicit fields win, bad input is an error
let n = normalizeSeed({ description: 'at The Office in March', venue_id: V2 }, src, today)
assert.equal(n.lock.venue_id, V2, 'the picked venue beats the description'); assert.equal(n.lock.date_from, '2027-03-01'); assert.ok(n.from_description.includes('date_from'))
assert.ok(normalizeSeed({ date: '2026-12-01' }, src, today).errors.some(e => /future/.test(e)))
assert.ok(normalizeSeed({ venue_id: u(999) }, src, today).errors.includes('unknown venue'))
assert.ok(normalizeSeed({ people: [u(998)] }, src, today).errors[0].startsWith('unknown people'))
assert.deepEqual(normalizeSeed({}, src, today).lock, {}, 'zero input -> nothing locked')
n = normalizeSeed({ date: '2027-01-08', weekday: 'tue', themes: 'Dancehall, dancehall' }, src, today)
assert.equal(n.lock.weekday, undefined, 'an exact date drops the weekday'); assert.deepEqual(n.lock.themes, ['dancehall'])
assert.equal(horizonFor({ date: '2027-06-01' }, today), 175); assert.equal(horizonFor({}, today), 90)

// ---- locks: soft rules become warnings only when the admin's own field caused them; lead time
const p = computePatterns(src, { today, horizon: 90 })
const base = { title: 'Dancehall Link Up', idea_date: '2027-01-07', venue_id: V1, lineup: [A, B], themes: ['dancehall'], vibe: [], style_refs: refs, why: 'x', pattern_source: 'lineup_pair', pattern_keys: [] }
const one = (c, o = {}) => validateConcepts([c], src, p, { count: 1, caps: false, leadDays: LEAD_DAYS, repairWhy: true, ...o })
assert.equal(LEAD_DAYS, 14)
assert.equal(one(base).accepted.length, 1)
assert.match(one({ ...base, idea_date: '2026-12-17' }).rejected[0].problems[0], /at least 14 days out/, 'a generated date under 14 days out is rejected')
assert.equal(one({ ...base, idea_date: '2026-12-17', _lock: { date: '2026-12-17' } }).accepted.length, 1, 'the admin may pick a near date')
assert.equal(one({ ...base, title: 'Bashment' }).accepted.length, 0, 'a reused past title is rejected for Grok')
let v = one({ ...base, title: 'Grok title', _lock: { title: 'Bashment' } })
assert.equal(v.accepted[0].title, 'Bashment', 'a locked title overwrites Grok'); assert.match(v.accepted[0].inputs.warnings[0], /reuses the past event/)
assert.deepEqual(v.accepted[0].inputs.locked, ['title'])
assert.equal(one({ ...base, idea_date: '2027-01-05' }).accepted.length, 0, 'wrong night for the venue is rejected for Grok')
v = one({ ...base, idea_date: '2027-01-05', _lock: { date: '2027-01-05', venue_id: V1 } })
assert.match(v.accepted[0].inputs.warnings[0], /never hosted on a Tuesday/, '...and a warning when the admin chose both')
assert.equal(one({ ...base, idea_date: '2027-01-05', _lock: { venue_id: V1 } }).accepted.length, 0, 'locked venue alone: Grok must still pick a fitting night')
v = one({ ...base, lineup: [A], _lock: { people: [C] } })
assert.ok(v.accepted[0].lineup.includes(C), 'locked people are always in the lineup')
assert.equal(one(base, { avoidTitles: ['Dancehall Link Up!'] }).accepted.length, 0, 'close to a title on the board')
assert.equal(one({ ...base, venue_id: u(999) }).accepted.length, 0, 'unknown venue is a hard rule')

// ---- top-up skeletons: real open pairs, a venue they played, its usual night, 14+ days out
const open = validateConcepts([], src, p, { count: 3, leadDays: LEAD_DAYS }).openPairs
assert.ok(open.length >= 1)
const sk = topUpSkeletons(open, p, [], 2, { leadDays: LEAD_DAYS })
assert.ok(sk.length >= 1)
for (const s of sk) {
  assert.ok(s.lock.date >= '2026-12-23', 'top-up dates respect the lead time')
  assert.ok([V1, V2].includes(s.lock.venue_id)); assert.equal(s.lock.people.length, 2)
  const day = new Date(s.lock.date + 'T12:00:00Z').getUTCDay()
  assert.ok(p.venueDays[s.lock.venue_id].includes(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][day]), 'usual night')
}

// ---- generateSeeded with a fake Grok
const grokSays = (concepts) => async () => ({ choices: [{ message: { content: JSON.stringify({ concepts }) } }] })
let calls = 0
const flaky = async (body) => { calls++; return calls === 1 ? grokSays([{ ...base, idea_date: '2026-12-15', seed_index: 0 }])() : grokSays([{ ...base, seed_index: 0 }])() }
let g = await generateSeeded({ raw: {}, src, patterns: p, callGrok: flaky, leadDays: LEAD_DAYS, deadline: Date.now() + 60000 })
assert.ok(g.ok); assert.equal(g.attempts, 2, 'retries once with feedback'); assert.equal(g.idea.idea_date, '2027-01-07')
g = await generateSeeded({ raw: { title: 'Bashment', venue_id: V2 }, src, patterns: p, callGrok: grokSays([{ ...base, title: 'Something else', idea_date: '2027-01-09', venue_id: V1 }]), leadDays: LEAD_DAYS, deadline: Date.now() + 60000 })
assert.ok(g.ok); assert.equal(g.idea.title, 'Bashment'); assert.equal(g.idea.venue_id, V2, 'locked venue kept'); assert.ok(g.warnings.length >= 1)
g = await generateSeeded({ raw: { date: '2020-01-01' }, src, patterns: p, callGrok: grokSays([]), deadline: Date.now() + 60000 })
assert.equal(g.ok, false); assert.equal(g.error, 'validation')
g = await generateSeeded({ raw: {}, src, patterns: p, callGrok: grokSays([]), deadline: Date.now() + 10000 })
assert.equal(g.ok, false); assert.equal(g.attempts, 1, 'no retry without time left')

// ---- batch web: top-up fills the gap; a failing top-up keeps what the first call produced
let bcalls = 0
const batchGrok = async (body) => { bcalls++; return bcalls === 1 ? grokSays([base])() : grokSays([{ seed_index: 0, title: 'Bee Hive Saturday', themes: ['dancehall'], style_refs: refs, why: 'x' }])() }
let b = await generateBatchWeb({ src, patterns: p, callGrok: batchGrok, count: 2, deadline: Date.now() + 60000, avoidTitles: [] })
assert.equal(b.accepted.length >= 1, true); assert.equal(bcalls, 2, 'a second call tops up')
bcalls = 0
b = await generateBatchWeb({ src, patterns: p, callGrok: async () => { bcalls++; if (bcalls > 1) throw new Error('boom'); return grokSays([base])() }, count: 3, deadline: Date.now() + 60000 })
assert.equal(b.accepted.length, 1, 'top-up failure is not fatal')

// ---- UI helpers
assert.deepEqual(seedBody({}), {})
assert.deepEqual(seedBody({ description: ' x ', dateMode: 'weekday', weekday: '5', date: '2027-01-01', people: [{ id: A }], themes: 'R&B, ' }), { description: 'x', weekday: 5, people: [A], themes: ['r&b'] })
assert.deepEqual(seedBody({ dateMode: 'range', date_from: '2027-02-01', date_to: '2027-02-28' }), { date_from: '2027-02-01', date_to: '2027-02-28' })
assert.deepEqual(searchPeople(src.people, 'money').map(x => x.id), [C], 'aliases are searchable')
assert.match(seedErrorText({ code: 'not_configured', status: 503 }), /XAI_API_KEY/)

// ---- route: /api/admin/ideas with mocked Supabase + Grok
const ADMIN = u(777)
function mockFetch({ admin = true } = {}) {
  const log = []
  const f = async (url, opts = {}) => {
    const path = new URL(url).pathname
    const tok = (opts.headers?.Authorization || '').replace('Bearer ', '')
    log.push(path)
    const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) })
    if (path === '/auth/v1/user') return tok === 'good' ? ok({ id: ADMIN }) : { ok: false, status: 401, json: async () => ({}), text: async () => '' }
    const fn = path.split('/').pop()
    if (fn === 'he_is_admin') return ok(admin)
    if (fn === 'admin_event_idea_source') return ok(src)
    if (fn === 'admin_event_idea_options') return ok({ venues: src.venues, people: src.people.map(x => ({ ...x, events: 1 })) })
    if (fn === 'admin_list_event_ideas') { const body = JSON.parse(opts.body); return ok(body.p_status === 'all' ? [{ id: u(555), title: 'saved' }] : [{ title: 'On The Board', status: 'new' }]) }
    if (fn === 'admin_insert_event_idea') { f.inserted = JSON.parse(opts.body); return ok(u(555)) }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '{}' }
  }
  f.log = log
  return f
}
function call(action, { token = 'good', body = {}, admin = true, grok = grokSays([{ ...base, seed_index: 0 }]), method = 'POST', env = {} } = {}) {
  const fetch = mockFetch({ admin })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const req = { method, url: `/api/admin/ideas?action=${action}`, headers: token ? { authorization: `Bearer ${token}` } : {}, body }
  return handler(req, res, { fetch, grok, env, now: () => Date.parse('2026-12-09T17:00:00Z'), log: () => {} }).then(() => ({ status: res.statusCode, body: res.body, fetch }))
}
let r = await call('nope'); assert.equal(r.status, 404)
r = await call('seed', { token: '' }); assert.equal(r.status, 401)
r = await call('seed', { token: 'bad' }); assert.equal(r.status, 401)
r = await call('seed', { admin: false }); assert.equal(r.status, 403); assert.ok(!r.fetch.log.some(x => /admin_event_idea_source/.test(x)), 'no data read for non-admins')
r = await call('seed', { method: 'GET' }); assert.equal(r.status, 405)
r = await call('seed', { grok: null, env: {} }); assert.equal(r.status, 503); assert.equal(r.body.error, 'not_configured')
r = await call('seed', { body: { seed: { date: '2020-01-01' } } }); assert.equal(r.status, 400)
r = await call('seed', { body: { seed: {}, test_label: 'TEST' } })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.id, u(555))
assert.equal(r.fetch.inserted.p_batch, 'seed-test'); assert.match(r.fetch.inserted.p_idea.title, /^TEST · /); assert.equal(r.fetch.inserted.p_idea.inputs.test, true)
r = await call('seed', { body: { seed: { title: 'Bashment' } } })
assert.equal(r.status, 200); assert.equal(r.fetch.inserted.p_batch, 'seed'); assert.equal(r.fetch.inserted.p_idea.title, 'Bashment'); assert.ok(r.body.warnings.length >= 1)
r = await call('seed', { grok: async () => { const e = new Error('Grok took too long'); e.code = 'grok_unavailable'; throw e } }); assert.equal(r.status, 502)
r = await call('seed', { grok: grokSays([]) }); assert.equal(r.status, 422)
r = await call('batch', { body: { count: 9 }, grok: grokSays([base]) }); assert.equal(r.status, 200); assert.ok(r.body.accepted >= 1)

console.log('ideaSeed tests ok')
