// Concept flyers (rounds 7-9): templates, title effects, theme kits, proof checks, concept pitching, the concepts / flyer(text: 'concept') actions, UI helpers.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { placeholderArt, buildSvg, renderConcept, TEMPLATES, TITLE_EFFECTS, FONT_SETS, SIZES, splitTitle, isFaceoff, factText, schemeRoles, cr } from '../api/_lib/flyerTemplates.js'
import { normalizeFacts, validateCta, CTAS, CHECKLIST, tokenCheck, proofCheck, pitchConcepts, localConcepts, validateConcept, avoidFrom, moodTags, PALETTES, parseConcepts, fitsTitle, backgroundPrompt, artPrompt, pickMedium, conceptPrompt, publicConcept } from '../api/_lib/flyerConcept.js'
import { MEDIUMS } from '../api/_lib/flyerArt.js'
import { font, FONT_FILES } from '../api/_lib/flyerOverlay.js'
import { detectKits, KITS, PROPS } from '../api/_lib/flyerThemes.js'
import handler from '../api/admin/ideas.js'
import { conceptForm, conceptVenue, conceptFacts, conceptMissing, recentConcepts, rememberConcept, conceptSourceNote } from '../src/lib/eventIdeas.js'

// ---- fonts: every bundled face loads and lays out text (Space Mono's GSUB is not supported by opentype.js: plain glyphs instead)
for (const k of Object.keys(FONT_FILES)) assert.ok(font(k).getPath('Sexy vs Ugly · 10PM – 2AM $5', 0, 0, 40).getBoundingBox().x2 > 0, k)

// ---- facts
const base = { title: 'Sexy vs Ugly Sweater Partay', date: '2026-12-19', start_time: '22:00', end_time: '02:00', venue: { name: 'Caribbean Chill and Grill', address: '', city: 'Redford, MI' }, venue_mode: 'full', lineup: ['DJ Thinman'], tickets: '', dress_code: '' }
let nf = normalizeFacts(base); assert.deepEqual(nf.errors, [])
assert.equal(nf.facts.venue_mode, 'full')
assert.deepEqual(normalizeFacts({}).errors, ['title is required', 'date must be YYYY-MM-DD', 'venue is required'])
assert.match(normalizeFacts({ ...base, start_time: '25:00' }).errors[0], /start_time/)
assert.equal(normalizeFacts({ ...base, venue: { name: 'X' }, venue_mode: 'full' }).facts.venue_mode, 'name', 'no address -> name only')
assert.equal(normalizeFacts({ ...base, lineup: Array(9).fill('A') }).facts.lineup.length, 6)
const F = factText(nf.facts)
assert.equal(F.dateLong, 'SATURDAY, DECEMBER 19'); assert.equal(F.dateShort, 'SAT DEC 19'); assert.equal(F.time, '10PM – 2AM'); assert.equal(F.address, 'Redford, MI')
assert.equal(factText({ ...nf.facts, start_time: '21:30', end_time: '' }).time, '9:30PM')
assert.equal(factText({ ...nf.facts, venue_mode: 'name' }).address, '')

// ---- titles
assert.deepEqual(splitTitle('Sexy vs Ugly Sweater Partay').map(g => g.t), ['Sexy', 'vs', 'Ugly', 'Sweater Partay'])
assert.ok(isFaceoff(splitTitle('Kings vs Queens')))
assert.ok(!isFaceoff(splitTitle('Grown & Sexy Day Party')), '"&" is a connector, not a face-off')
assert.equal(splitTitle('Ladies Night Out and The Grown Folks Brunch').length, 1, 'long sides are not split')
assert.ok(!fitsTitle('versus', 'Afterhours') && fitsTitle('versus', 'After Hours'))

// ---- CTA rules
assert.ok(CTAS.every(c => validateCta(c) === c), 'every approved CTA passes its own rules')
for (const bad of ['Free drinks till 11', 'Win a prize. Dress up.', 'Dress up, $10 entry', 'Bottle service. Dress up.', 'RSVP now and dress up', 'Dress up and come through to the party tonight everyone']) assert.equal(validateCta(bad), null, bad)
assert.equal(validateCta('Sweaters on. Crew up.'), 'Sweaters on. Crew up.')
assert.equal(validateCta('Great vibes only'), null, 'must be about dressing up / socialising')

// ---- every template x effect x size: proof passes (fit, contrast, tokens) for several fact sets
const sets = [base, { title: 'Afro Dancehall Christmas Bash', date: '2026-12-26', start_time: '21:00', end_time: '02:00', venue: { name: 'Club Kenya' }, lineup: ['DJ Thinman', 'King Kofi', 'MC Lyrical'], tickets: '$5 door', dress_code: 'Christmas colours' },
  { title: 'Grown & Sexy Day Party: Brunch Edition', date: '2027-06-12', start_time: '14:00', end_time: '20:30', venue: { name: 'The Rooftop at Shed 5 Eastern Market', address: '2934 Russell St', city: 'Detroit, MI' }, venue_mode: 'full', lineup: ['DJ Thinman', 'Selecta Ray', 'King Kofi', 'MC Lyrical', 'DJ Phantom', 'Lady Bass'], tickets: '$20 early bird / $30 door', dress_code: 'All white everything' },
  { title: 'Afterhours', date: '2027-03-06', venue: { name: 'Lot 21' } }]
let checked = 0
const palKeys = Object.keys(PALETTES), fontKeys = Object.keys(FONT_SETS)
for (const [si, raw] of sets.entries()) {
  const facts = normalizeFacts(raw).facts
  const theme = detectKits(facts).filter(k => k !== 'party')
  for (const [ti, t] of Object.keys(TEMPLATES).entries()) for (const [ei, e] of Object.keys(TITLE_EFFECTS).entries()) {
    const spec = validateConcept({ template: t, effect: e, palette: palKeys[(si + ti + ei) % palKeys.length], fonts: fontKeys[(ti + ei) % fontKeys.length], seed: 7 + ti + ei, kits: theme.slice((ti + ei) % Math.max(1, theme.length)) }, { facts })
    if (!spec) { assert.ok(t === 'versus' && !fitsTitle(t, facts.title), `${raw.title} ${t} ${e} ${theme}`); continue }
    for (const fmt of Object.keys(SIZES)) {
      const r = buildSvg(spec, facts, fmt)
      const p = proofCheck(r.items, facts, spec, r.W, r.H)
      assert.ok(p.ok, `${raw.title} ${t} ${e} ${fmt}: ${JSON.stringify({ fit: p.fit.slice(0, 2), contrast: p.contrast.slice(0, 2), tokens: p.tokens.slice(0, 2) })}`)
      assert.ok(r.items.some(i => i.field === 'title') && r.items.some(i => i.field === 'cta'), 'title and CTA printed')
      if (facts.venue.name) assert.ok(r.items.some(i => i.field === 'venue'), 'venue printed')
      checked++
    }
  }
}
assert.ok(checked > 800)
// ---- theme kits: detected from the event's own words (never printed); a themed event's concept must use its kits
{
  const real = normalizeFacts(base).facts
  assert.deepEqual(detectKits(real), ['sweater', 'sexy', 'caribbean', 'christmas', 'party'])
  assert.deepEqual(detectKits({ title: 'Amapiano Sundown', date: '2027-03-13', venue: { name: 'The Loft' } }), ['afro', 'party'])
  assert.deepEqual(detectKits({ title: 'Saturday Night', date: '2027-03-13', venue: { name: 'Lot 21' } }, { inputs: { genres: ['soca'] } }), ['caribbean', 'carnival', 'party'])
  assert.deepEqual(detectKits({ title: 'Afterhours', date: '2027-03-06', venue: { name: 'Lot 21' } }), ['party'])
  assert.ok(Object.values(KITS).every(k => [...k.hero, ...k.props].every(p => PROPS[p])), 'every kit prop has art')
  assert.equal(validateConcept({ template: 'ballot', effect: 'house' }, { facts: real }), null, 'no theme kit -> rejected')
  assert.equal(validateConcept({ template: 'ballot', effect: 'house', kits: ['party'] }, { facts: real }), null, 'party alone is not a theme')
  assert.equal(validateConcept({ template: 'ballot', effect: 'house', kits: ['afro'] }, { facts: real }), null, 'kits the event does not match are dropped')
  const ok = validateConcept({ template: 'ballot', effect: 'house', kits: ['sexy'] }, { facts: real })
  assert.deepEqual(ok.kits, ['sexy', 'sweater', 'caribbean', 'christmas', 'party'], 'picked kit leads, the rest are kept, party last')
  assert.ok(validateConcept({ template: 'ballot', effect: 'house' }, { facts: normalizeFacts(sets[3]).facts }), 'unthemed events only need the party kit')
  // local pitches come FROM the theme: themed names, theme kits, fitting templates, 3 different angles
  const amf = { title: 'Amapiano Sundown', date: '2027-03-13', start_time: '20:00', venue: { name: 'The Loft' }, lineup: [] }
  for (let s = 0; s < 12; s++) {
    const cs = localConcepts(real, { seed: s })
    assert.equal(new Set(cs.map(c => c.template)).size, 3)
    assert.ok(cs.every(c => c.kits.includes('sweater') && c.kits.includes('sexy') && c.kits.at(-1) === 'party'))
    assert.ok(cs.every(c => /Sweater|Satin|Knit|Ballot|Look|Tinsel/.test(c.name)), cs.map(c => c.name).join(' / '))
    assert.ok(cs.some(c => ['ballot', 'clothesline', 'versus', 'polaroid'].includes(c.template)), 'a face-off title gets a two-sided template')
    const am = localConcepts(amf, { seed: s })
    assert.ok(am.every(c => c.kits.includes('afro') && !c.kits.includes('christmas') && !c.kits.includes('sweater')))
    assert.ok(am.every(c => !/Sweater|Christmas/.test(c.name)))
  }
  // the art really changes with the theme (props / textures in the SVG)
  const svgOf = (facts, kits) => buildSvg(validateConcept({ template: 'polaroid', effect: 'knit', kits }, { facts }), facts, 'portrait').svg
  const body = (svg) => svg.slice(svg.indexOf('</defs>'))
  assert.match(body(svgOf(real, ['sweater'])), /satinBlack/); assert.match(body(svgOf(real, ['sweater'])), /url\(#kw\d+\)/)
  assert.ok(!/satinBlack|url\(#kw/.test(body(svgOf(amf, ['afro']))), 'no glam or knit world without those kits')
}
// printed tokens only from the inputs: an invented word or price is caught; mood words never appear
{
  const facts = normalizeFacts({ ...base, tickets: '' }).facts
  const spec = validateConcept({ template: 'ballot', effect: 'house', palette: 'tinsel', kits: ['sweater'] }, { facts })
  const r = buildSvg(spec, facts, 'portrait')
  assert.deepEqual(tokenCheck(r.items, facts, spec), [])
  const bad = tokenCheck([...r.items, { id: 'x', field: 'tickets', text: '$10 AT THE DOOR' }, { id: 'y', field: 'title', text: 'SEXY SOCA' }], facts, spec)
  assert.deepEqual(bad.map(b => b.bad), [['10', 'at', 'the', 'door'], ['soca']])
  assert.ok(!r.items.some(i => /soca|christmas|winter|caribbean grill vibes/i.test(i.text) && i.field !== 'venue'), 'mood words are not printed')
  assert.ok(moodTags(facts, { themes: ['soca'] }).includes('soca'))
}
// faceoff ballot shows the two sides; other titles use approved checklist items
{
  const facts = normalizeFacts(base).facts
  const r = buildSvg(validateConcept({ template: 'ballot', effect: 'brush', palette: 'tinsel', kits: ['sexy'] }, { facts }), facts, 'portrait')
  assert.ok(r.items.some(i => i.field === 'title' && i.text === 'Sexy') && r.items.some(i => i.field === 'title' && i.text === 'Ugly'))
  const f2 = normalizeFacts(sets[1]).facts
  const r2 = buildSvg(validateConcept({ template: 'ballot', effect: 'brush', palette: 'kente', checklist: ['Crew invited'], kits: ['afro'] }, { facts: f2 }), f2, 'portrait')
  assert.ok(r2.items.filter(i => i.field === 'checklist').every(i => CHECKLIST.map(c => c.toUpperCase()).includes(i.text)))
}
// raster: real JPEGs at the three sizes, fast enough
{
  const facts = normalizeFacts(base).facts
  const spec = validateConcept({ template: 'editorial', effect: 'glitter', palette: 'midnight', kits: ['sweater'] }, { facts })
  for (const [fmt, [w, h]] of Object.entries(SIZES)) {
    const r = await renderConcept(spec, facts, fmt)
    const m = await sharp(r.buf).metadata()
    assert.equal(m.format, 'jpeg'); assert.equal(m.width, w); assert.equal(m.height, h)
    assert.ok(r.ms < 6000, `render ${fmt} ${r.ms}ms`)
  }
  // a textless background composites under the vector type
  const bg = await sharp({ create: { width: 64, height: 80, channels: 3, background: '#335577' } }).jpeg().toBuffer()
  const r = await renderConcept({ ...spec, template: 'clothesline' }, facts, 'portrait', { bgImage: `data:image/jpeg;base64,${bg.toString('base64')}` })
  assert.ok(r.buf.length > 20000)
}
// palettes: the type scheme always has a readable pairing
for (const [k, p] of Object.entries(PALETTES)) { const B = schemeRoles(p.b); assert.ok(cr(B.paper, B.deep) >= 4.5 || cr(B.accent, B.deep) >= 3, k) }

// ---- concepts: Grok JSON -> validated, deduped, avoided templates dropped, filled from the local engine
const facts0 = normalizeFacts(base).facts
const grokJson = { concepts: [
  { name: 'Ugly Ballot', pitch: 'Vote with your sweater', kits: ['sweater', 'sexy'], template: 'ballot', effect: 'house', fonts: 'poster', palette: 'tinsel', motif: 'knit', cta: 'Sweaters on. Crew up.', checklist: ['Fit picked'], bg: { ai: true, brief: 'soft knit texture with text and letters' } },
  { name: 'Again', kits: ['sweater'], template: 'ballot', effect: 'stamp' },
  { name: 'No theme', kits: ['party'], template: 'ticket', effect: 'stamp' },
  { name: 'Bad', kits: ['sweater'], template: 'website', effect: 'glitter' },
  { name: 'Riso', kits: ['christmas'], template: 'riso', effect: 'glitter', palette: { a: ['#112233', '#FFEEDD', '#000000', '#FF0044', '#00AA88'], b: ['#221133', '#FFF8F0', '#000000', '#FFE066', '#3DDC97'] }, cta: 'Free entry before 11' }] }
const fakeGrok = (payload) => { const f = async (body) => { f.body = body; return { choices: [{ message: { content: typeof payload === 'string' ? payload : '```json\n' + JSON.stringify(payload) + '\n```' } }] } }; return f }
let g = fakeGrok(grokJson)
let pc = await pitchConcepts({ facts: facts0, callGrok: g, model: 'grok-4.3', seed: 3, avoid: { templates: ['editorial'], names: [] } })
assert.equal(pc.source, 'mixed'); assert.equal(pc.concepts.length, 3)
assert.deepEqual(pc.concepts.slice(0, 2).map(c => c.template), ['ballot', 'riso'])
assert.equal(new Set(pc.concepts.map(c => c.template)).size, 3, 'distinct templates')
assert.ok(!pc.concepts.some(c => c.template === 'editorial'), 'avoided template never pitched')
assert.equal(pc.concepts[0].cta, 'Sweaters on. Crew up.'); assert.ok(CTAS.includes(pc.concepts[1].cta), 'offer CTA replaced by an approved one')
assert.equal(pc.concepts[0].bg.ai, true); assert.ok(!/\btext\b|letters/i.test(pc.concepts[0].bg.brief), 'background brief stripped of lettering words')
assert.match(g.body.messages[0].content, /never printed/); assert.match(g.body.messages[0].content, /Do NOT use these templates.*editorial/)
assert.match(g.body.messages[0].content, /Theme kits this event matches.*sweater/); assert.match(g.body.messages[0].content, /DIFFERENT theme angle/); assert.match(g.body.messages[0].content, /face-off title/)
assert.ok(!pc.concepts.some(c => c.name === 'No theme'), 'a Grok concept without the event\'s kits is rejected')
assert.ok(!/<\w+/.test(JSON.stringify(pc.concepts.map(c => c.palette))), 'only hex values')
assert.ok(/no text/i.test(backgroundPrompt(pc.concepts[0])) && /NO text, letters, numbers/.test(backgroundPrompt(pc.concepts[0])))
pc = await pitchConcepts({ facts: facts0, callGrok: async () => { const e = new Error('Grok API 400: Incorrect API key provided Bearer xai-SECRETSECRET'); e.code = 'grok_error'; throw e }, seed: 4 })
assert.equal(pc.source, 'local'); assert.equal(pc.concepts.length, 3); assert.ok(!pc.error.includes('SECRETSECRET'))
pc = await pitchConcepts({ facts: facts0, callGrok: fakeGrok('sorry, no JSON'), seed: 5 }); assert.equal(pc.source, 'local')
pc = await pitchConcepts({ facts: facts0, seed: 6 }); assert.equal(pc.source, 'local'); assert.ok(pc.concepts.some(c => c.effect === 'house'), "the user's favourite title stays in the mix")
assert.deepEqual(parseConcepts('x {"concepts":[{"template":"riso"}]} y'), [{ template: 'riso' }])
// never the same template as the last 2 flyers, over many pitches; one-word titles never get the split template
for (let s = 0; s < 40; s++) {
  const av = avoidFrom([{ template: 'ballot', name: 'Check the Box' }, { template: 'riso' }, { template: 'versus' }], [])
  assert.deepEqual(av.templates, ['ballot', 'riso'])
  const cs = localConcepts(facts0, { avoid: av, seed: s })
  assert.ok(cs.every(c => !['ballot', 'riso'].includes(c.template)) && cs.length === 3)
  assert.ok(localConcepts(normalizeFacts(sets[3]).facts, { seed: s }).every(c => c.template !== 'versus'))
}
assert.deepEqual(avoidFrom(null, [{ template: 'editorial', name: 'x' }, { template: 'evil<script>' }]).templates, ['editorial'])

// ---- handler: concepts + flyer(text: 'concept')
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = u(1), IDEA = u(555)
const idea = { id: IDEA, title: 'Sexy vs Ugly Sweater Partay', idea_date: '2026-12-19', venue: 'Caribbean Chill and Grill', venue_city: 'Redford', lineup: [], themes: ['ugly sweater', 'christmas'], style_refs: [], flyers: [] }
function mockFetch({ history = null, admin = true } = {}) {
  const calls = []
  const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) })
  const missing = (fn) => ({ ok: false, status: 404, json: async () => ({ code: 'PGRST202' }), text: async () => JSON.stringify({ code: 'PGRST202', message: `Could not find the function public.${fn}` }) })
  const f = async (url, opts = {}) => {
    const path = new URL(url).pathname
    if (path === '/auth/v1/user') return ok({ id: ADMIN })
    const fn = path.split('/').pop(); const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ fn, body })
    if (fn === 'he_is_admin') return ok(admin)
    if (fn === 'admin_list_event_ideas') return ok([idea])
    if (fn === 'admin_idea_concept_history') return history ? ok(history) : missing(fn)
    if (fn === 'admin_note_idea_concept') return history ? ok([body.p_entry, ...history]) : missing(fn)
    if (fn === 'admin_set_idea_flyer') return missing(fn)
    return { ok: false, status: 404, json: async () => ({}), text: async () => '{}' }
  }
  f.calls = calls
  return f
}
function r2Mock() { const puts = []; return { puts, publicUrl: (k) => `https://pub-0123456789abcdef0123456789abcdef.r2.dev/${k}`, async put(key, body, o) { puts.push({ key, bytes: body.byteLength, o }) } } }
async function call(action, body, { history = null, grok, image, env = {}, r2 = r2Mock(), admin = true } = {}) {
  const fetch = mockFetch({ history, admin })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const logs = []
  let t = 1765000000000
  await handler({ method: 'POST', url: `/api/admin/ideas?action=${action}`, headers: { authorization: 'Bearer good' }, body }, res, { fetch, grok, image, r2, env, now: () => (t += 5), rand: () => 0.42, log: (o) => logs.push(o) })
  return { status: res.statusCode, body: res.body, calls: fetch.calls, r2, logs }
}
let r = await call('concepts', { id: IDEA, facts: { title: 'x' } }); assert.equal(r.status, 400); assert.equal(r.body.error, 'validation')
r = await call('concepts', { id: IDEA, facts: base }, { admin: false }); assert.equal(r.status, 403)
r = await call('concepts', { id: u(9), facts: base }); assert.equal(r.status, 404)
// no key: local engine, client history; previews are small data URIs
r = await call('concepts', { id: IDEA, facts: base, avoid: [{ template: 'versus', name: 'Split Decision' }] })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.source, 'local'); assert.equal(r.body.history, 'client')
assert.equal(r.body.concepts.length, 3); assert.ok(r.body.concepts.every(c => /^data:image\/jpeg;base64,/.test(c.preview) && c.preview.length < 80000))
assert.ok(!r.body.concepts.some(c => c.template === 'versus'), 'client avoid list honoured before the SQL')
assert.deepEqual(r.body.avoided, ['versus'])
// server history wins once the SQL is applied; Grok used when configured
g = fakeGrok(grokJson)
r = await call('concepts', { id: IDEA, facts: base }, { history: [{ template: 'riso' }, { template: 'clothesline' }], grok: g })
assert.equal(r.body.history, 'server'); assert.ok(!r.body.concepts.some(c => ['riso', 'clothesline'].includes(c.template)))
assert.equal(r.body.concepts[0].template, 'ballot'); assert.equal(r.body.concepts[0].source, 'grok')
// flyer: no key needed for vector; 3 sizes stored; history noted (missing RPC before the SQL is fine); nothing invented
const concept = r.body.concepts[0]
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, bg: { ai: false, brief: '' } }, format: 'story' })
assert.equal(r.status, 200, JSON.stringify(r.body))
assert.equal(r.body.text, 'concept'); assert.equal(r.body.format, 'story'); assert.equal(r.body.width, 1080); assert.equal(r.body.height, 1920)
assert.equal(r.body.style, 'concept:ballot'); assert.equal(r.body.model, 'vector'); assert.equal(r.body.bg.mode, 'vector')
assert.equal(r.r2.puts.length, 3); assert.deepEqual(Object.keys(r.body.variants).sort(), ['portrait', 'square', 'story'])
assert.equal(r.body.variants.square.width, 1080); assert.equal(r.body.variants.square.height, 1080)
assert.ok(r.body.checks.proof.ok); assert.equal(r.body.checks.title, null, 'no key: no vision read-back')
assert.equal(r.body.saved, false); assert.equal(r.body.history, 'client')
assert.ok(r.body.layout.length > 5 && r.body.layout.every(i => i.anim && typeof i.anim.order === 'number'), 'animatable layout returned')
assert.ok(!JSON.stringify(r.body).includes('xai-'))
// with the history RPC: the concept is noted
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept, format: 'portrait', art: false }, { history: [] })
assert.equal(r.body.history, 'server'); assert.equal(r.calls.find(c => c.fn === 'admin_note_idea_concept').body.p_entry.template, 'ballot')
// AI background: Imagine called once for a textless background when the concept asks and art is on; a failure falls back to vector
const png = await sharp({ create: { width: 96, height: 120, channels: 3, background: '#4a1030' } }).png().toBuffer()
const img = async (a) => { img.last = a; img.n = (img.n || 0) + 1; return { buf: png } }
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, bg: { ai: true, brief: 'soft knit' } }, format: 'portrait' }, { image: img })
assert.equal(r.status, 200); assert.equal(r.body.bg.mode, 'ai'); assert.equal(img.n, 1); assert.equal(img.last.images.length, 0); assert.equal(img.last.aspect_ratio, '4:5')
assert.match(img.last.prompt, /NO text/)
img.n = 0
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, bg: { ai: true, brief: 'soft knit' } }, format: 'portrait', art: false }, { image: img })
assert.equal(img.n, 0, 'art off: no image call'); assert.equal(r.body.bg.mode, 'vector')
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, bg: { ai: true, brief: 'soft knit' } } }, { image: async () => { throw Object.assign(new Error('Image API 503'), { code: 'image_unavailable' }) } })
assert.equal(r.status, 200); assert.equal(r.body.bg.mode, 'vector'); assert.equal(r.body.bg.error, 'image_unavailable')
// vision read-back (Grok) that misreads the title on an AI background -> one retry without the background
const wrongRead = async () => ({ choices: [{ message: { content: '{"title":"Sexy Ugly Swear Party"}' } }] })
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, bg: { ai: true, brief: 'soft knit' } } }, { image: img, grok: wrongRead })
assert.equal(r.body.checks.retried, true); assert.equal(r.body.checks.retry_reason, 'title'); assert.equal(r.body.bg.mode, 'vector')
const rightRead = async () => ({ choices: [{ message: { content: '{"title":"Sexy vs Ugly Sweater Partay"}' } }] })
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept }, { grok: rightRead })
assert.equal(r.body.checks.title.ok, true); assert.equal(r.body.checks.retried, false)
// validation
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { template: 'website' } }); assert.equal(r.status, 400)
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: { ...concept, kits: ['party'] } }); assert.equal(r.status, 400, 'a concept without the event theme kits is refused')
r = await call('flyer', { id: IDEA, text: 'concept', facts: { ...base, date: 'soon' }, concept }); assert.equal(r.status, 400)
r = await call('flyer', { id: IDEA, text: 'concept', facts: { ...base, title: 'Afterhours' }, concept: { ...concept, template: 'versus' } }); assert.equal(r.status, 400, 'split template refused for a one-word title')
r = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept }, { r2: null }); assert.equal(r.status, 503)

// ---- UI helpers
const form = conceptForm({ ...idea, venue_id: u(70), lineup: [{ id: u(5), name: 'DJ Thinman' }] })
assert.equal(form.title, idea.title); assert.equal(form.date, '2026-12-19'); assert.deepEqual(form.lineup, [{ id: u(5), name: 'DJ Thinman' }])
const opts = { venues: [{ id: u(70), name: 'Caribbean Chill and Grill', address: '26200 Grand River', city: 'Redford' }] }
const v = conceptVenue(form, opts, idea); assert.equal(v.address, '26200 Grand River')
assert.deepEqual(conceptVenue(form, null, { ...idea, venue_id: u(70) }), { name: 'Caribbean Chill and Grill', address: '', city: 'Redford' })
const cf = conceptFacts({ ...form, venue_mode: 'full', tickets: ' $10 ' }, v)
assert.equal(cf.venue_mode, 'full'); assert.equal(cf.tickets, '$10'); assert.deepEqual(cf.lineup, ['DJ Thinman'])
assert.equal(conceptFacts({ ...form, venue_mode: 'full' }, { name: 'X', address: '', city: '' }).venue_mode, 'name')
assert.deepEqual(conceptMissing({ ...form, title: '', date: '' }, { name: '' }), ['a title', 'a date', 'a venue'])
const store = new Map(); const ls = { getItem: k => store.get(k) ?? null, setItem: (k, val) => store.set(k, val) }
rememberConcept(IDEA, { template: 'ballot', name: 'A' }, ls); rememberConcept(IDEA, { template: 'riso', name: 'B' }, ls); rememberConcept(IDEA, { template: 'versus', name: 'C' }, ls)
assert.deepEqual(recentConcepts(IDEA, ls).map(c => c.template), ['versus', 'riso'])
assert.deepEqual(recentConcepts(u(2), ls), [])
assert.match(conceptSourceNote('local'), /built-in/); assert.equal(conceptSourceNote('grok'), '')

// ---- round 9: art mediums (hybrid: Grok Imagine art in a medium + our exact type layer on top)
{
  const amap = { ...base, title: 'Amapiano Sundown', date: '2027-03-13', start_time: '20:00', end_time: '01:00', venue: { name: 'The Loft', address: '', city: 'Detroit, MI' }, lineup: ['DJ Thinman'] }
  for (const f of [base, amap]) for (let s = 0; s < 15; s++) {
    const cs = localConcepts(f, { seed: s })
    assert.equal(new Set(cs.map(c => c.medium)).size, cs.length, 'the 3 pitches use 3 different mediums')
    for (const c of cs) { assert.ok(MEDIUMS[c.medium]); assert.ok(MEDIUMS[c.medium].effects.includes(c.effect), `effect ${c.effect} suits ${c.medium}`); assert.equal(c.bg.ai, true, 'every concept asks for art') }
  }
  const avoidM = localConcepts(base, { seed: 2, avoid: { templates: [], names: [], mediums: ['photo', 'tablescape'] } })
  assert.ok(avoidM.every(c => !['photo', 'tablescape'].includes(c.medium)), 'the last 2 mediums are avoided')
  let v = validateConcept({ template: 'magazine', kits: ['sexy'], medium: 'cartoon', effect: 'stamp' }, { facts: base, seed: 3 })
  assert.ok(MEDIUMS[v.medium], 'unknown medium -> a real one'); assert.ok(MEDIUMS[v.medium].effects.includes(v.effect))
  v = validateConcept({ template: 'magazine', kits: ['sexy'], medium: 'photo', effect: 'knit' }, { facts: base, seed: 3 })
  assert.equal(v.medium, 'photo'); assert.notEqual(v.effect, 'knit', 'knit is nudged to an effect that sits on a photo')
  assert.equal(validateConcept({ template: 'ticket', kits: ['sexy'], medium: 'neon', bg: { ai: false } }, { facts: base }).bg.ai, false, 'a concept may opt out of art')
  assert.equal(pickMedium('riso', ['afro', 'party'], [], () => 0), 'riso')
  // the image prompt: medium look, theme scene (both face-off sides), calm zones, palette, textless, tasteful, not AI-looking
  const c = validateConcept({ template: 'clothesline', kits: ['sexy', 'sweater'], medium: 'photo', art: { brief: 'two outfits on a line with signs and letters' } }, { facts: base, seed: 4 })
  assert.ok(!/\b(signs?|letters?)\b/i.test(c.bg.brief), 'lettering words stripped from the art brief')
  const ap = artPrompt(c, base)
  assert.match(ap, /editorial photo shoot/i); assert.match(ap, /satin/); assert.match(ap, /knit sweaters/); assert.match(ap, /top quarter calm/)
  assert.match(ap, /NO text, letters, numbers, logos/); assert.match(ap, /no nudity/); assert.match(ap, /Not AI-looking/); assert.match(ap, /#[0-9A-F]{6}/i)
  assert.ok(!/cartoon|vector/i.test(ap)); assert.equal(backgroundPrompt(c, base), ap)
  const ta = artPrompt(validateConcept({ template: 'editorial', kits: ['sweater'], medium: 'tablescape' }, { facts: base, seed: 4 }), base)
  assert.match(ta, /party props/); assert.ok(!/silhouettes/.test(ta), 'still-life mediums get party props, not a dancing crowd')
  assert.ok(!/sexy|nudity/i.test(artPrompt(localConcepts(amap, { seed: 1 })[0], amap)), 'no sexy notes for a non-sexy event')
  const cp = conceptPrompt(base, { tags: [], avoid: { templates: [], names: [], mediums: ['neon'] } })
  assert.match(cp, /DIFFERENT medium/); assert.match(cp, /No cartoon/); assert.match(cp, /Avoid these mediums.*neon/); assert.match(cp, /"medium":"\.\.\."/)
  // Grok concepts with a repeated medium are given distinct ones
  const gm = (cs) => async () => ({ choices: [{ message: { content: JSON.stringify({ concepts: cs }) } }] })
  const pr = await pitchConcepts({ facts: base, callGrok: gm([{ template: 'magazine', kits: ['sexy'], medium: 'photo' }, { template: 'ballot', kits: ['sweater'], medium: 'photo' }, { template: 'ticket', kits: ['sexy'], medium: 'photo' }]), seed: 7 })
  assert.equal(pr.source, 'grok'); assert.equal(new Set(pr.concepts.map(c => c.medium)).size, 3); assert.equal(pr.concepts[0].medium, 'photo')
  // art frames: every template renders over art (the image, no vector theme world), proof passes in all 3 sizes
  const art = await placeholderArt(c)
  assert.match(art, /^data:image\/jpeg;base64,/)
  for (const t of Object.keys(TEMPLATES)) for (const f of Object.keys(SIZES)) {
    const cc = validateConcept({ template: t, kits: ['sexy', 'sweater'], medium: t === 'riso' ? 'riso' : 'film' }, { facts: base, seed: 6 })
    const r = buildSvg(cc, base, f, { bgImage: art })
    assert.ok(r.svg.includes('<image href="data:image/jpeg'), `${t} ${f} uses the art`); assert.ok(!r.svg.includes('url(#satinBlack)'), `${t} ${f}: no vector satin world over art`)
    const p = proofCheck(r.items, base, cc, r.W, r.H); assert.ok(p.ok, `${t} ${f} art frame proof ${JSON.stringify({ fit: p.fit.slice(0, 2), con: p.contrast.slice(0, 2), tok: p.tokens.slice(0, 2) })}`)
  }
  // without art the same concept falls back to the round-8 vector template
  assert.ok(!buildSvg(c, base, 'portrait').svg.includes('<image href="data:image/jpeg'))
  // the flyer action sends the medium art prompt and notes the medium in the history
  const png9 = await sharp({ create: { width: 96, height: 120, channels: 3, background: '#4a1030' } }).png().toBuffer()
  const img9 = async (a) => { img9.last = a; return { buf: png9 } }
  const r9 = await call('flyer', { id: IDEA, text: 'concept', facts: base, concept: publicConcept(c), format: 'portrait' }, { image: img9, history: [] })
  assert.equal(r9.status, 200); assert.equal(r9.body.bg.mode, 'ai'); assert.equal(r9.body.bg.medium, 'photo'); assert.match(img9.last.prompt, /editorial photo shoot/i)
  assert.equal(r9.calls.find(x => x.fn === 'admin_note_idea_concept').body.p_entry.medium, 'photo')
  assert.equal(r9.body.concept.labels.medium, 'Editorial photo shoot')
  assert.deepEqual(avoidFrom([{ template: 'ballot', medium: 'neon' }, { template: 'riso', medium: 'bogus' }, { template: 'ticket', medium: 'film' }], []).mediums, ['neon', 'film'])
}
console.log('flyerConcept tests ok', checked, 'layouts proofed')
