// Idea flyers round 2: real-font overlay, Openverse photos, strict prompt, glow check.
// Run: node scripts/flyerOverlay.test.mjs
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { renderOverlay, typeCategory, pickLayout, pickColors, contrast, layoutSpaceText, FONT_FILES, TYPE_SYSTEMS } from '../api/_lib/flyerOverlay.js'
import { searchOpenverse, findOpenImages, relevant, photoQueries, posterQueries, attribution, licenseLabel, seededPick, OPEN_HOSTS } from '../api/_lib/openImages.js'
import { buildFlyerPrompt, orderImages, glowScore, loadOpenImages, shrinkDataUri, flyerWords, STRICT_RULES } from '../api/_lib/ideaFlyer.js'
import { existsSync } from 'node:fs'

const idea = { id: 'i1', title: 'Sexy vs Ugly Sweater Partay', idea_date: '2026-12-26', venue: 'Caribbean Chill and Grill', venue_city: 'Detroit',
  lineup: [{ name: 'High Energy Sound' }, { name: 'DJ Traxtion' }, { name: 'Mixology Sound' }], themes: ['dancehall', 'afrobeats'], vibe: ['christmas', 'costume'] }

// ---- fonts are bundled with their licenses
for (const f of Object.values(FONT_FILES)) assert.ok(existsSync(new URL(`../api/_lib/fonts/${f}`, import.meta.url)), f)
for (const sys of Object.values(TYPE_SYSTEMS)) for (const k of ['headline', 'sub', 'body', 'label']) assert.ok(FONT_FILES[sys[k]], `${k} font exists`)

// ---- type + layout picks follow the references
assert.equal(typeCategory(['bold condensed sans-serif caps']), 'condensed')
assert.equal(typeCategory(['elegant serif headline']), 'serif')
assert.equal(typeCategory(['heavy wide grotesk', 'chunky sans']), 'grotesk')
assert.equal(typeCategory(['flowing brush script']), 'script')
assert.equal(typeCategory([]), 'condensed')
assert.equal(pickLayout(['text_heavy']), 'center'); assert.equal(pickLayout(['centered_portrait']), 'bottom'); assert.equal(pickLayout(['split_panels']), 'left'); assert.equal(pickLayout([]), 'top')
assert.match(layoutSpaceText('top'), /top 40%/)

// ---- colours: readable ink, accent with contrast
const dark = [20, 18, 30]
const c = pickColors(['#ff0000', '#1a1a1a', '#ffd700'], dark)
assert.ok(contrast(c.inkRgb, dark) >= 7); assert.ok(contrast(c.accentRgb, dark) >= 3); assert.match(c.accent, /^#[0-9a-f]{6}$/)
assert.equal(pickColors([], [240, 236, 225]).ink, '#141210', 'dark ink on a light background')

// ---- overlay render: same size as the art, real fonts, only the idea's words
const art = await sharp({ create: { width: 768, height: 1024, channels: 3, background: '#2a1020' } }).jpeg().toBuffer()
const words = flyerWords(idea)
assert.deepEqual(words, { title: 'Sexy vs Ugly Sweater Partay', date: 'Saturday, December 26', venue: 'Caribbean Chill and Grill, Detroit', lineup: ['High Energy Sound', 'DJ Traxtion', 'Mixology Sound'] })
assert.deepEqual(flyerWords({ title: 'X' }), { title: 'X', date: '', venue: '', lineup: [] }, 'nothing invented when fields are missing')
for (const [type, layout] of [['condensed', 'top'], ['grotesk', 'center'], ['serif', 'bottom'], ['script', 'left']]) {
  const o = await renderOverlay(art, words, { palette: ['#ffd700'] }, { layout, type })
  assert.equal(o.width, 768); assert.equal(o.height, 1024); assert.equal(o.layout, layout); assert.equal(o.type, type)
  const m = await sharp(o.jpg).metadata(); assert.equal(m.format, 'jpeg')
  const st = await sharp(o.jpg).stats(); assert.ok(st.channels[0].max > 200, 'text was drawn')
}
const plain = await renderOverlay(art, { title: 'Only A Title' }, {}, {})
assert.equal(plain.layout, 'top'); assert.equal(plain.type, 'condensed')

// ---- Openverse: license, host and title filters; fails soft
const ovResult = (o) => ({ id: o.id || 'x', title: 'Crowd at night', creator: 'someone', license: 'by', license_version: '2.0', license_url: 'https://creativecommons.org/licenses/by/2.0/',
  foreign_landing_url: 'https://www.flickr.com/photos/a/1', url: 'https://live.staticflickr.com/1/2_b.jpg', thumbnail: 'https://api.openverse.org/v1/images/x/thumb/', width: 1024, height: 683, source: 'flickr', ...o })
let asked = []
const ov = (results) => async (url) => { asked.push(String(url)); const q = new URL(url).searchParams.get('q'); return { ok: true, json: async () => ({ results: results.map(r => ({ ...r, tags: [{ name: q.replace(/ /g, '') }, ...q.split(' ').map(name => ({ name }))] })) }) } }
let got = await searchOpenverse('nightclub crowd', { fetchImpl: ov([ovResult({ id: 'a' }), ovResult({ id: 'b', title: 'Police at nightclub shooting' }), ovResult({ id: 'c', license: 'by-nc' }),
  ovResult({ id: 'd', url: 'https://evil.example.com/x.jpg', thumbnail: 'https://evil.example.com/t.jpg' }), ovResult({ id: 'e', width: 300 }), ovResult({ id: 'f', title: 'Midjourney prompt neon party' })]) })
assert.deepEqual(got.map(g => g.id), ['a'])
const q = new URL(asked[0]); assert.equal(q.hostname, 'api.openverse.org'); assert.equal(q.searchParams.get('license'), 'cc0,pdm,by'); assert.equal(q.searchParams.get('license_type'), 'commercial'); assert.equal(q.searchParams.get('mature'), 'false')
const raw = (results) => async () => ({ ok: true, json: async () => ({ results }) })
const got2 = await searchOpenverse('dancehall', { fetchImpl: raw([ovResult({ id: 'old', title: 'Flint Lake at Edgewater Beach, 1909', tags: [{ name: 'dancehall' }] }),
  ovResult({ id: 'tag', title: 'Long exposure', tags: [{ name: 'dancehall' }] }), ovResult({ id: 'ttl', title: 'Dancehall night', tags: [] }), ovResult({ id: 'off', title: 'Frozen lake', tags: [{ name: 'bird' }] })]) })
assert.deepEqual(got2.map(g => g.id), ['ttl', 'tag'], 'historic scans and off-topic dropped; title matches first')
assert.deepEqual(await searchOpenverse('x', { fetchImpl: async () => { throw new Error('down') } }), [])
assert.deepEqual(await searchOpenverse('x', { fetchImpl: async () => ({ ok: false, status: 503 }) }), [])
assert.deepEqual(photoQueries(idea), ['christmas lights night', 'dancehall', 'nightclub crowd', 'concert crowd'])
assert.equal(posterQueries()[0], 'concert poster')
assert.equal(relevant({ title: 'Jackdaw Corvus monedula', tags: [{ name: 'bird' }] }, 'christmas lights night'), false, 'off-topic results dropped')
assert.equal(relevant({ title: 'Trees Draped with Lights', tags: [{ name: 'christmaslights' }] }, 'christmas lights night'), true)
assert.deepEqual(seededPick([1, 2, 3, 4], 's', 2), seededPick([1, 2, 3, 4], 's', 2), 'same seed, same pick')
asked = []
const found = await findOpenImages(idea, { fetchImpl: ov([ovResult({ id: 'p1' }), ovResult({ id: 'p2' }), ovResult({ id: 'p3' })]), photos: 2, posters: 1, seed: 's' })
assert.equal(found.photos.length, 2); assert.notEqual(found.photos[0].id, found.photos[1].id); assert.equal(found.posters.length, 1)
assert.equal(asked.length, 4, 'three photo searches + one poster search')
assert.ok(found.photos.every(p => p.query))
assert.deepEqual(attribution(got[0], 'photo'), { role: 'photo', title: 'Crowd at night', creator: 'someone', license: 'CC BY 2.0', license_url: 'https://creativecommons.org/licenses/by/2.0/', url: 'https://www.flickr.com/photos/a/1', source: 'flickr', query: undefined })
assert.equal(licenseLabel({ license: 'cc0' }), 'CC0'); assert.equal(licenseLabel({ license: 'pdm' }), 'Public Domain')
assert.deepEqual(OPEN_HOSTS, ['api.openverse.org', 'live.staticflickr.com', 'upload.wikimedia.org'])

// ---- downloading open images: only allowed hosts over https, falls back to the thumbnail
const big = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#445566' } }).jpeg().toBuffer()
const fetched = []
const dl = async (url) => { fetched.push(url); if (url.includes('fail')) return { ok: false, status: 404 }; return { ok: true, arrayBuffer: async () => big.buffer.slice(big.byteOffset, big.byteOffset + big.byteLength) } }
const imgs = await loadOpenImages([{ id: 1, url: 'https://live.staticflickr.com/fail.jpg', thumb: 'https://api.openverse.org/v1/images/x/thumb/' }, { id: 2, url: 'https://evil.example.com/a.jpg', thumb: 'http://api.openverse.org/x' }], { fetchImpl: dl })
assert.deepEqual(fetched, ['https://live.staticflickr.com/fail.jpg', 'https://api.openverse.org/v1/images/x/thumb/'], 'thumbnail fallback; foreign host and http never fetched')
assert.equal(imgs.length, 1); assert.ok(!fetched.some(u => u.includes('evil') || u.startsWith('http:')))
assert.equal((await sharp(Buffer.from(imgs[0].dataUri.split(',')[1], 'base64')).metadata()).width, 1024)
assert.equal((await sharp(Buffer.from((await shrinkDataUri(imgs[0].dataUri, 512)).split(',')[1], 'base64')).metadata()).width, 512)

// ---- image order: photos first (the edited image), then reference flyers, then posters; 5 at most
let o = orderImages({ photos: ['p1', 'p2', 'p3'], refs: ['r1', 'r2', 'r3', 'r4'], posters: ['s1'] })
assert.deepEqual(o.images, ['p1', 'p2', 'r1', 'r2', 'r3']); assert.deepEqual(o.counts, { photos: 2, refs: 3, posters: 0 })
o = orderImages({ photos: ['p1'], refs: ['r1'], posters: ['s1'] }); assert.deepEqual(o.images, ['p1', 'r1', 's1'])
o = orderImages({}); assert.deepEqual(o.images, [])

// ---- prompt: overlay mode forbids every letter, names image roles, refs are style tips only
const style = { refs: [{ ref: 'r', title: 'Afro Island Ting', style: { palette: ['#ffd700'], layout: 'centered_portrait', typography: 'condensed', background: 'photo' } }] }
const p = buildFlyerPrompt(idea, style, { text: 'overlay', images: { photos: 2, refs: 1, posters: 1, photoTopics: ['christmas lights night', 'dancehall'] }, layout: 'bottom' })
assert.match(p.prompt, /^Create the background artwork/); assert.match(p.prompt, /NO TEXT AT ALL/); assert.match(p.prompt, /bottom 45%/)
assert.ok(!/Sexy vs Ugly Sweater Partay/.test(p.prompt), 'the words are not sent to the art model in overlay mode'); assert.deepEqual(p.text_lines, [])
assert.match(p.prompt, /- Images 1–2: real, openly licensed photos \(christmas lights night; dancehall\)/)
assert.match(p.prompt, /- Image 3: past High Energy flyers\. STYLE TIPS ONLY/); assert.match(p.prompt, /- Image 4: other openly licensed gig poster\. Style tips only/)
assert.match(p.prompt, /Background: a real photograph/i)
for (const r of STRICT_RULES) assert.ok(p.prompt.includes(r))
assert.match(buildFlyerPrompt(idea, { preset: 'neon' }, { text: 'full' }).prompt, /Title, largest and most prominent: "Sexy vs Ugly Sweater Partay"/)

// ---- glow check: neon / particle art flagged, plain photo or flat art passes
const flat = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#3a2a20' } }).jpeg().toBuffer()
assert.equal((await glowScore(flat)).glowy, false)
const dots = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#100818"/>${
  Array.from({ length: 400 }, (_, i) => `<circle cx="${(i * 37) % 300}" cy="${(i * 53) % 400}" r="3" fill="#fff"/>`).join('')}<rect x="40" y="130" width="220" height="80" fill="#ff00e6"/></svg>`)
const g = await glowScore(await sharp(dots).jpeg().toBuffer())
assert.equal(g.glowy, true, JSON.stringify(g))

console.log('flyerOverlay tests ok')
