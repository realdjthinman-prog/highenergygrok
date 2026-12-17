// "Use AI to help design a flyer": validation, presets and the prompt, per-creator limits, the generate -> details -> R2 pipeline,
// and the POST /api/social/design-flyer action (auth, creator gate, event gate, limits, errors). No network: every call is faked.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { validateDesignInput, buildDesignerPrompt, checkDesignLimit, designFlyer, detailWords, whenLine, moodLine, cleanText, designKey,
  designErrorStatus, DesignError, DESIGN_LIMITS, DESIGN_PRESETS } from './flyerDesigner.js'
import { DESIGN_PRESET_KEYS, presetByKey, MAX_NOTE } from '../../src/lib/flyerDesignerPresets.js'
import { FlyerError } from './ideaFlyer.js'
import { resetLimits } from './rateLimit.js'
import handler from '../social/[action].js'

const UID = '00000000-0000-4000-a000-0000000000f7', EV = '00000000-0000-4000-a000-00000000000e'

// ---- presets
assert.equal(DESIGN_PRESETS.length, 6)
assert.deepEqual(DESIGN_PRESET_KEYS, ['club-neon', 'luxury-gold', 'dancehall-tropical', 'all-white', 'day-party', 'throwback-90s'])
assert.deepEqual(DESIGN_PRESETS.map(p => p.label), ['Club Neon', 'Luxury Gold', 'Dancehall Tropical', 'All-White Affair', 'Day Party / Brunch', 'Throwback 90s'])
for (const p of DESIGN_PRESETS) {
  for (const k of ['scene', 'title', 'light', 'blurb']) assert.ok(p[k] && p[k].length > 10, p.key + ' has ' + k)
  assert.ok(p.palette.length >= 3 && p.palette.every(h => /^#[0-9a-f]{6}$/i.test(h)), p.key + ' palette')
  assert.ok(['plain', 'banner', 'shadow', 'script', 'outline'].includes(p.detail), p.key + ' detail style')
}
assert.equal(presetByKey('nope'), null)

// ---- validation
const base = { title: 'Afrobeats Brunch', event_date: '2027-02-14', start_time: '14:00:00', venue: 'The Loft', city: 'Detroit',
  lineup: ['DJ Thinman', { name: 'DJ Benga' }, 'dj thinman', ''], genres: ['afrobeats', 'amapiano'], occasions: ['Valentine\'s Day'], themes: [], preset: 'day-party', note: 'pink and gold, roses' }
const v = validateDesignInput(base)
assert.equal(v.preset.key, 'day-party')
assert.equal(v.facts.time, '14:00')
assert.deepEqual(v.facts.lineup, ['DJ Thinman', 'DJ Benga'], 'names cleaned, case-insensitive duplicates and blanks dropped')
assert.equal(v.note, 'pink and gold, roses')
assert.equal(v.eventId, null)
assert.equal(validateDesignInput({ title: 'x y' }).preset.key, 'club-neon', 'default preset')
const bad = (b, re) => assert.throws(() => validateDesignInput(b), (e) => e instanceof DesignError && e.status === 400 && re.test(e.message))
bad(null, /JSON/)
bad({ title: ' ' }, /title/)
bad({ title: 'Party', preset: 'vaporwave' }, /style/)
bad({ title: 'Party', event_id: 'abc' }, /UUID/)
assert.equal(validateDesignInput({ title: 'Party', event_date: 'soon' }).facts.date, '', 'a non-date is dropped, not guessed')
assert.equal(validateDesignInput({ title: 'Party', event_date: '2026-12-21T00:00:00+00:00' }).facts.date, '2026-12-21', 'a timestamp-shaped event_date keeps its day')
assert.equal(validateDesignInput({ title: 'Party', event_id: EV }).eventId, EV)
assert.equal(validateDesignInput({ title: 'Party', note: 'x'.repeat(500) }).note.length, MAX_NOTE)
assert.equal(cleanText('"Big"\n  Night\u0000'), 'Big Night', 'quotes and control characters cannot break the quoted title')
assert.equal(validateDesignInput({ title: 'Party', lineup: Array.from({ length: 20 }, (_, i) => 'DJ ' + i) }).facts.lineup.length, 8)

// ---- words and prompt
assert.equal(whenLine('2027-02-14', '14:00'), 'Sunday, February 14 · 2 PM')
assert.equal(whenLine('2027-02-14', '21:30'), 'Sunday, February 14 · 9:30 PM')
assert.equal(whenLine('', '21:30'), '')
assert.deepEqual(detailWords(v.facts), { date: 'Sunday, February 14 · 2 PM', venue: 'The Loft, Detroit', lineup: ['DJ Thinman', 'DJ Benga'] })
assert.match(moodLine(v.facts), /occasion: Valentine's Day; music: afrobeats, amapiano/)
for (const p of DESIGN_PRESETS) {
  const b = buildDesignerPrompt(v.facts, p, { note: v.note })
  assert.equal(b.aspect_ratio, '3:4', 'portrait')
  assert.ok(b.prompt.includes('"Afrobeats Brunch"') && b.prompt.includes('A-F-R-O-B-E-A-T-S-B-R-U-N-C-H'), 'exact title, spelled out')
  assert.ok(b.prompt.includes('STYLE: ' + p.label) && b.prompt.includes(p.scene) && b.prompt.includes(p.palette[1]), p.key + ' style parts in the prompt')
  assert.match(b.prompt, /NO OTHER TEXT/)
  assert.match(b.prompt, /LOWER 30%/)
  assert.match(b.prompt, /No recognisable faces/)
  assert.match(b.prompt, /CREATOR VIBE NOTE[^\n]*pink and gold, roses/)
  assert.ok(!b.prompt.includes('The Loft') && !b.prompt.includes('DJ Benga'), 'venue and lineup are set in real fonts afterwards, never lettered by the model')
  assert.ok(b.prompt.length <= 6000)
}
assert.ok(!buildDesignerPrompt(v.facts, presetByKey('club-neon')).prompt.includes('CREATOR VIBE NOTE'), 'no note -> no note section')
assert.match(buildDesignerPrompt(v.facts, presetByKey('club-neon'), { retry: 'RETRY: fix it' }).prompt, /RETRY: fix it$/)
assert.throws(() => buildDesignerPrompt(v.facts, { key: 'x' }), DesignError)
assert.match(designKey({ userId: UID, title: 'Afrobeats Brunch!', now: 1, rand: 'abc' }), new RegExp('^u/' + UID + '/.*ai-flyer-afrobeats-brunch\\.jpg$'))

// ---- per-creator limits
resetLimits()
const t0 = 1_000_000
for (let i = 0; i < DESIGN_LIMITS.burst.limit; i++) assert.equal(checkDesignLimit(UID, t0 + i).ok, true)
let lim = checkDesignLimit(UID, t0 + 10)
assert.equal(lim.ok, false); assert.equal(lim.scope, 'burst')
assert.equal(checkDesignLimit('00000000-0000-4000-a000-0000000000f8', t0 + 10).ok, true, 'limits are per creator')
assert.equal(checkDesignLimit(UID, t0 + DESIGN_LIMITS.burst.windowMs + 100).ok, true, 'the burst window passes')
resetLimits()
let tt = t0
for (let i = 0; i < DESIGN_LIMITS.daily.limit; i++) { tt += DESIGN_LIMITS.burst.windowMs; assert.equal(checkDesignLimit(UID, tt).ok, true) }
lim = checkDesignLimit(UID, tt + DESIGN_LIMITS.burst.windowMs)
assert.equal(lim.ok, false); assert.equal(lim.scope, 'daily'); assert.match(lim.message, /today/)
assert.equal(checkDesignLimit('', t0).ok, false)
resetLimits()

// ---- pipeline (fake image model, fake read-back, real sharp)
const png = await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#203040' } }).png().toBuffer()
const puts = []
const r2 = { put: async (k, b, o) => { puts.push({ k, n: b.byteLength, o }) }, publicUrl: (k) => 'https://media.example/' + k }
const prompts = []
const image = async ({ prompt, aspect_ratio }) => { prompts.push({ prompt, aspect_ratio }); return { buf: png, model: 'img-test' } }
let reads = ['Afro Party Nite', 'Afrobeats Brunch']
const grok = async () => ({ choices: [{ message: { content: JSON.stringify({ title: reads.shift() }) } }] })
const detailsCalls = []
const renderDetails = async (jpg, words, opts) => { detailsCalls.push({ words, opts }); return { jpg, width: 768, height: 1024 } }
let clock = 0
const now = () => (clock += 10)
let out = await designFlyer({ ...v, userId: UID }, { image, imageModel: 'img-test', grok, model: 'g', r2, renderDetails, now })
assert.equal(prompts.length, 2, 'a misspelled title gets one retry')
assert.match(prompts[1].prompt, /RETRY/)
assert.ok(prompts.every(p => p.aspect_ratio === '3:4'))
assert.equal(out.title_ok, true)
assert.equal(out.preset, 'day-party')
assert.equal(out.width, 768); assert.equal(out.height, 1024)
assert.ok(out.url.startsWith('https://media.example/u/' + UID + '/'))
assert.equal(puts.length, 1); assert.equal(puts[0].o.contentType, 'image/jpeg')
assert.deepEqual(detailsCalls[0].words, detailWords(v.facts)); assert.equal(detailsCalls[0].opts.detail, presetByKey('day-party').detail)
// without read-back or details it still works; a details failure keeps the art
prompts.length = 0
out = await designFlyer({ ...v, userId: UID }, { image, imageModel: 'img-test', grok: null, r2, renderDetails: async () => { throw new Error('font') }, now, log: () => {} })
assert.equal(prompts.length, 1); assert.equal(out.title_ok, null); assert.ok(out.url)
// generator errors pass through as FlyerError and map to clean statuses
await assert.rejects(designFlyer({ ...v, userId: UID }, { image: async () => { throw new FlyerError('image_rejected', 'blocked by moderation') }, r2, now }), (e) => e.code === 'image_rejected')
assert.equal(designErrorStatus(new FlyerError('image_rejected', 'x')).status, 422)
assert.equal(designErrorStatus(new FlyerError('rate_limited', 'x')).status, 429)
assert.equal(designErrorStatus(new FlyerError('image_timeout', 'x')).status, 504)
assert.equal(designErrorStatus(new FlyerError('image_auth', 'Bearer xai-secret')).message, 'AI flyer design is not available right now.', 'no upstream auth detail leaks')
assert.equal(designErrorStatus(new Error('x')), null)
// no R2 -> storage error, nothing stored
await assert.rejects(designFlyer({ ...v, userId: UID }, { image, r2: null, now }), (e) => e instanceof FlyerError && e.code === 'storage_not_configured')

// ---- the router action
function fakeFetch({ creator = true, manage = true, user = true } = {}) {
  const calls = []
  const f = async (url, init = {}) => {
    calls.push(String(url))
    const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body })
    if (String(url).endsWith('/auth/v1/user')) return user ? json(200, { id: UID, email: 'c@x.y' }) : json(401, {})
    if (String(url).endsWith('/rpc/he_can_create')) return json(200, creator)
    if (String(url).endsWith('/rpc/he_can_manage')) { assert.deepEqual(JSON.parse(init.body), { p_event_id: EV }); return json(200, manage) }
    throw new Error('unexpected fetch ' + url)
  }
  f.calls = calls
  return f
}
async function call(body, { headers = { authorization: 'Bearer user-token' }, method = 'POST', fetch = fakeFetch(), deps = {} } = {}) {
  const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b) { this.body = b } }
  await handler({ method, url: '/api/social/design-flyer', query: { action: 'design-flyer' }, headers, body }, res,
    { env: { XAI_API_KEY: 'k' }, fetch, r2, log: () => {}, designImage: image, designGrok: null, designDetails: renderDetails, ...deps })
  return { status: res.statusCode, json: JSON.parse(res.body || 'null') }
}
resetLimits()
let res = await call(base)
assert.equal(res.status, 200, JSON.stringify(res.json)); assert.ok(res.json.url && res.json.key)
assert.equal((await call(base, { method: 'GET' })).status, 405)
assert.equal((await call(base, { headers: {} })).status, 401)
assert.equal((await call({ title: '' })).status, 400)
assert.equal((await call(base, { fetch: fakeFetch({ creator: false }) })).status, 403)
assert.equal((await call({ ...base, event_id: EV }, { fetch: fakeFetch({ manage: false }) })).status, 403, 'Edit: only the event\'s manager')
assert.equal((await call({ ...base, event_id: EV })).status, 200)
assert.equal((await call(base, { deps: { designImage: undefined, env: {} } })).status, 503, 'no XAI key -> not configured, nothing generated')
assert.equal((await call(base, { deps: { designImage: async () => { throw new FlyerError('image_rejected', 'no') } } })).status, 422)
resetLimits()
const codes = []
for (let i = 0; i < DESIGN_LIMITS.burst.limit + 1; i++) codes.push((await call(base)).status)
assert.deepEqual(codes, [...Array(DESIGN_LIMITS.burst.limit).fill(200), 429], 'rate-limited per creator')
resetLimits()

console.log('flyer designer tests passed')
