// Concept flyers round 10: entertainer / venue media (text | logo | photo), custom backgrounds, SVG sanitising, logo treatments,
// the naming proof, save-back permissions and the people_media action. No network, no xAI, no storage writes (R2 is mocked).
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { sanitizeSvg, decodeDataUri, toRaster, prepLogo, measureRegion, logoTreatment, legibleShare, parseMedia, loadMedia, fetchMedia, customBackground, gradeForMedium, compositeMedia, MediaError, LOGO_MIN_H } from '../api/_lib/flyerMedia.js'
import { buildSvg, renderConcept, placeholderArt, TEMPLATES, SIZES } from '../api/_lib/flyerTemplates.js'
import { validateConcept, proofCheck, publicConcept } from '../api/_lib/flyerConcept.js'
import handler from '../api/admin/ideas.js'
import { mediaBody, mediaTooBig, dataUriBytes, mediaNote } from '../src/lib/eventIdeas.js'

const uri = (buf, mime) => `data:${mime};base64,${buf.toString('base64')}`
const svgLogo = `<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 400 120" onload="alert(1)">
<script>fetch('https://evil.example/x')</script><style>@import url(https://evil.example/a.css); .a{fill:url(https://evil.example/f)}</style>
<foreignObject><div>hi</div></foreignObject><image xlink:href="https://evil.example/p.png" width="5" height="5"/><a href="javascript:alert(1)"><rect width="10" height="10"/></a>
<rect x="10" y="20" width="380" height="80" fill="#111" onclick="steal()"/><use href="#a"/></svg>`

// ---- SVG sanitising: scripts, handlers, external refs, entities, foreignObject all gone; shapes kept; rasterises
const clean = sanitizeSvg(svgLogo)
for (const bad of ['<script', 'onload', 'onclick', 'evil.example', 'ENTITY', 'foreignObject', 'javascript:', '@import']) assert.ok(!clean.includes(bad), `sanitised: ${bad}`)
assert.ok(clean.includes('<rect x="10"'), 'shapes stay'); assert.ok(clean.includes('href="#a"'), 'local refs stay')
assert.equal(sanitizeSvg('<svg>' + 'x'.repeat(500 * 1024) + '</svg>'), null, 'over 400 KB refused'); assert.equal(sanitizeSvg('<html>'), null)
const svgPng = await toRaster({ mime: 'image/svg+xml', buf: Buffer.from(svgLogo) })
assert.ok((await sharp(svgPng).metadata()).width >= 400, 'SVG rasterised at a high density')
assert.equal(decodeDataUri('data:image/gif;base64,R0lGOD'), null, 'only PNG / JPEG / WebP / SVG')
assert.equal(decodeDataUri('data:image/png;base64,iVBORw0KGgo=').mime, 'image/png')

// ---- logos: transparent kept, opaque-on-white knocked out (one corner may carry a credit), busy photo -> plate
const transparent = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect x="20" y="20" width="260" height="60" fill="#FFD400"/></svg>') }]).png().toBuffer()
let L = await prepLogo(transparent); assert.equal(L.knocked, false); assert.equal(L.plate, false); assert.equal(L.w, 260, 'trimmed to the visible pixels')
const onWhite = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="#fff"/><rect x="60" y="50" width="280" height="100" fill="#7A1F3D"/><rect x="360" y="185" width="38" height="13" fill="#999"/></svg>')).jpeg().toBuffer()
L = await prepLogo(await toRaster({ mime: 'image/jpeg', buf: onWhite })); assert.equal(L.knocked, true, 'flat white background knocked out'); assert.equal(L.plate, false)
const noisy = await sharp({ create: { width: 200, height: 120, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png().toBuffer()
L = await prepLogo(noisy); assert.equal(L.plate, true, 'photo-like logo with no flat background goes on a plate')
// treatments from measured pixels: mono dark logo on dark art -> white knockout; on light -> as-is; multi-colour judged by legible share
const mono = { lum: 0.01, mono: true, hist: [1, ...Array(15).fill(0)], plate: false }
assert.equal(logoTreatment(mono, { lum: 0.03, sd: 0.05 }).mode, 'white')
assert.equal(logoTreatment(mono, { lum: 0.85, sd: 0.05 }).mode, 'as-is')
assert.equal(logoTreatment(mono, { lum: 0.4, sd: 0.3 }).mode, 'plate', 'busy art -> plate')
const goldBlack = { lum: 0.3, mono: false, hist: [0.3, ...Array(10).fill(0), 0.7, 0, 0, 0, 0], plate: false }
assert.equal(logoTreatment(goldBlack, { lum: 0.02, sd: 0.05 }).mode, 'as-is', '70% gold reads on black even though the average is mid')
assert.ok(legibleShare(goldBlack, 0.02) > 0.6)
assert.equal(logoTreatment({ ...goldBlack, plate: true }, { lum: 0.02, sd: 0 }).mode, 'plate')
const raw = await sharp({ create: { width: 100, height: 100, channels: 4, background: '#ffffff' } }).raw().toBuffer({ resolveWithObject: true })
assert.ok(measureRegion(raw, { x: 10, y: 10, w: 50, h: 50 }).lum > 0.95)
assert.equal(LOGO_MIN_H(1350), 57); assert.equal(LOGO_MIN_H(1920), 81)

// ---- photos + custom backgrounds: exact size, subject-aware crop, medium grades (duotone for riso / neon), bright pictures toned down
const photo = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#d9a882' } }).jpeg().toBuffer()
for (const m of ['photo', 'film', 'riso', 'neon', 'painterly', 'cinematic', 'collage']) {
  const g = await gradeForMedium(photo, { w: 200, h: 260, medium: m, palette: { dark: '#120814', light: '#F6F1E7', accent: '#FF2D95' } })
  const md = await sharp(g).metadata(); assert.equal(md.width, 200); assert.equal(md.height, 260)
}
const white = await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#ffffff' } }).jpeg().toBuffer()
const cbg = await customBackground(white, { w: 540, h: 675, medium: 'photo' })
const cst = await sharp(Buffer.from(cbg.split(',')[1], 'base64')).stats()
assert.ok(cst.channels[0].mean < 200, 'a white background is toned down so the type stays legible')

// ---- request parsing: aligned to the fact names, uploads capped, unknown modes -> text, save only for uploads
const pngUri = uri(transparent, 'image/png')
let plan = parseMedia({ lineup: [{ name: 'dj thinman', mode: 'logo', data: pngUri, save: true, named: true, person_id: '00000000-0000-4000-8000-000000000077' }, { name: 'Selecta Ray', mode: 'hologram', data: pngUri }], venue: { mode: 'logo', url: 'https://highenergy.app/storage/x.png', save: true, venue_id: '00000000-0000-4000-8000-000000000088' } }, ['DJ Thinman', 'Selecta Ray'])
assert.equal(plan.lineup[0].mode, 'logo'); assert.equal(plan.lineup[0].save, true); assert.equal(plan.lineup[0].named, true)
assert.equal(plan.lineup[1].mode, 'text', 'unknown mode -> text'); assert.equal(plan.venue.save, false, 'saved pictures are never re-saved'); assert.equal(plan.venue.venue_id, '00000000-0000-4000-8000-000000000088')
assert.equal(parseMedia(null, []), null)
assert.throws(() => parseMedia({ lineup: [{ name: 'A', mode: 'logo', data: 'data:text/html;base64,PGI+' }] }, ['A']), /PNG, JPEG/)
const huge = uri(Buffer.alloc(3.2 * 1024 * 1024), 'image/png')
assert.throws(() => parseMedia({ lineup: [{ name: 'A', mode: 'logo', data: huge }] }, ['A']), e => e.code === 'media_too_large')
// saved pictures only from our own hosts, https, no redirects
await assert.rejects(fetchMedia('https://evil.example/a.png', { allowHosts: ['highenergy.app'] }), /our own storage/)
await assert.rejects(fetchMedia('http://highenergy.app/a.png', { allowHosts: ['highenergy.app'] }), /our own storage/)
await assert.rejects(fetchMedia('https://highenergy.app/a.png', { allowHosts: ['highenergy.app'], fetchImpl: async () => ({ ok: false, status: 302, headers: new Map() }) }))
// a picture that cannot be used falls back to the text name with a warning (never fails the flyer)
const loaded = await loadMedia(parseMedia({ lineup: [{ name: 'A', mode: 'photo', url: 'https://evil.example/a.jpg' }] }, ['A']), { allowHosts: ['highenergy.app'] })
assert.equal(loaded.lineup[0].mode, 'text'); assert.equal(loaded.warnings.length, 1); assert.equal(loaded.any, false)

// ---- templates: every art frame gets a media strip in every size; slots inside the canvas; names proven (caption or alt)
const facts = { title: 'Sexy vs Ugly Sweater Partay', date: '2026-12-19', start_time: '21:00', end_time: '02:00', venue: { name: 'The Velvet Room', address: '1520 Woodward Ave', city: 'Detroit, MI' }, venue_mode: 'full', lineup: ['DJ Thinman', 'Selecta Ray'], tickets: '', dress_code: '' }
const med = await loadMedia(parseMedia({ lineup: [{ name: 'DJ Thinman', mode: 'logo', data: pngUri, named: true }, { name: 'Selecta Ray', mode: 'photo', data: uri(photo, 'image/jpeg') }], venue: { mode: 'logo', data: uri(onWhite, 'image/jpeg') } }, facts.lineup))
const c0 = validateConcept({ template: 'magazine', kits: ['sexy', 'sweater'], medium: 'film' }, { facts, seed: 6 })
const art = await placeholderArt(c0)
let strips = 0
for (const t of Object.keys(TEMPLATES)) for (const f of Object.keys(SIZES)) {
  const cc = validateConcept({ template: t, kits: ['sexy', 'sweater'], medium: t === 'riso' ? 'riso' : 'film' }, { facts, seed: 6 })
  const r = buildSvg(cc, facts, f, { bgImage: art, media: med })
  assert.equal(r.slots.length, 3, `${t} ${f}: 2 lineup slots + venue`)
  for (const s of r.slots) assert.ok(s.box.x >= -1 && s.box.y >= -1 && s.box.x + s.box.w <= r.W + 1 && s.box.y + s.box.h <= r.H + 1, `${t} ${f} slot inside the canvas`)
  for (const s of r.slots.filter(s => s.kind === 'logo')) assert.ok(s.box.h >= Math.min(LOGO_MIN_H(r.H), 56) - 1, `${t} ${f}: logo at least the legible minimum`)
  const p = proofCheck(r.items, facts, cc, r.W, r.H, { requireNames: true })
  assert.ok(p.ok, `${t} ${f} media proof ${JSON.stringify({ fit: p.fit.slice(0, 2), con: p.contrast.slice(0, 2), tok: p.tokens.slice(0, 2), miss: p.missing })}`)
  assert.ok(r.items.some(it => it.media === 'logo' && it.alt === 'DJ Thinman'), 'named logo keeps the name as alt')
  assert.ok(r.items.some(it => it.field === 'lineup' && /SELECTA RAY/.test(it.text)), 'photo gets a printed caption')
  strips++
}
// without media (or without art) nothing changes: lineup stays in the fact rows, no slots
assert.equal(buildSvg(c0, facts, 'portrait', { bgImage: art }).slots.length, 0)
assert.equal(buildSvg(c0, facts, 'portrait', { media: med }).slots.length, 0, 'vector templates have no slots (the action uses the wash instead)')
// the proof catches a dropped name
const r0 = buildSvg(c0, facts, 'portrait', { bgImage: art, media: med })
const p0 = proofCheck(r0.items.filter(it => it.field !== 'lineup'), facts, c0, r0.W, r0.H, { requireNames: true })
assert.deepEqual(p0.missing.map(m => m.name), ['DJ Thinman', 'Selecta Ray'])
// full render composites logos / photos and reports the treatment
const rr = await renderConcept(c0, facts, 'portrait', { bgImage: art, media: med })
assert.equal(rr.media.length, 3); assert.ok(rr.media.every(m => m.kind === 'photo' || ['as-is', 'white', 'black', 'plate'].includes(m.treatment)))

// ---- handler: media in the concept flyer, custom background (no image call), save-back permissions, people_media
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = u(1), IDEA = u(555), PERSON = u(77), OTHER = u(78), VENUE = u(88)
const idea = { id: IDEA, title: facts.title, idea_date: facts.date, venue_id: VENUE, venue: 'The Velvet Room', lineup: [{ id: PERSON, name: 'DJ Thinman' }], themes: ['ugly sweater'], style_refs: [], flyers: [] }
function mockFetch({ media = 'missing' } = {}) {
  const calls = []
  const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) })
  const missing = (fn) => ({ ok: false, status: 404, json: async () => ({ code: 'PGRST202' }), text: async () => JSON.stringify({ code: 'PGRST202', message: `Could not find the function public.${fn}` }) })
  const f = async (url, opts = {}) => {
    const path = new URL(url).pathname
    if (path === '/auth/v1/user') return ok({ id: ADMIN })
    const fn = path.split('/').pop(); const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ fn, body })
    if (fn === 'he_is_admin') return ok(true)
    if (fn === 'admin_list_event_ideas') return ok([idea])
    if (fn === 'admin_people_media') return media === 'missing' ? missing(fn) : ok({ people: [{ id: PERSON, name: 'DJ Thinman', image_url: null, logo_url: null, can_edit: true }], venue: { id: VENUE, name: 'The Velvet Room', logo_url: null } })
    if (fn === 'set_person_media' || fn === 'set_venue_logo') {
      if (media === 'missing') return missing(fn)
      if (body.p_person === OTHER) return { ok: false, status: 403, json: async () => ({ code: '42501', message: 'forbidden: only the entertainer, their manager or an admin can change this' }), text: async () => JSON.stringify({ code: '42501', message: 'forbidden: only the entertainer, their manager or an admin can change this' }) }
      return ok({ id: body.p_person || body.p_venue })
    }
    return missing(fn)
  }
  f.calls = calls
  return f
}
async function call(action, body, { media, image } = {}) {
  const fetch = mockFetch({ media }), puts = []
  const r2 = { puts, publicUrl: (k) => `https://pub-0123456789abcdef0123456789abcdef.r2.dev/${k}`, async put(key, b, o) { puts.push({ key, bytes: b.byteLength, type: o.contentType }) } }
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  let t = 1765000000000
  await handler({ method: 'POST', url: `/api/admin/ideas?action=${action}`, headers: { authorization: 'Bearer good' }, body }, res, { fetch, image, r2, env: {}, now: () => (t += 5), rand: () => 0.42, log: () => {} })
  return { status: res.statusCode, body: res.body, calls: fetch.calls, puts }
}
const concept = publicConcept(validateConcept({ template: 'clothesline', kits: ['sexy', 'sweater'], medium: 'film', bg: { ai: true, brief: '' } }, { facts, seed: 3 }))
let imageCalls = 0; const image = async () => { imageCalls++; return { buf: photo } }
// upload + save, permitted: stored once as PNG in R2 under u/<admin>/, then set_person_media; flyer uses the custom background, no image call
let r = await call('flyer', { id: IDEA, text: 'concept', facts, concept, media: { lineup: [{ name: 'DJ Thinman', mode: 'logo', data: pngUri, save: true, person_id: PERSON }], background: { data: uri(photo, 'image/jpeg'), kind: 'photo' } } }, { media: 'ok', image })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.bg.mode, 'custom'); assert.equal(imageCalls, 0, 'a custom background replaces Grok (no image call)')
assert.deepEqual(r.body.media.saved, [{ who: 'DJ Thinman', kind: 'logo' }])
const logoPut = r.puts.find(p => p.type === 'image/png'); assert.ok(logoPut && new RegExp(`^u/${ADMIN}/`).test(logoPut.key) && /logo-dj-thinman\.png$/.test(logoPut.key))
assert.match(r.calls.find(c => c.fn === 'set_person_media').body.p_url, /^https:\/\/pub-.*\.r2\.dev\/u\//)
assert.ok(r.body.layout.some(it => it.field === 'lineup' && /DJ THINMAN/.test(it.text)), 'caption printed (logo not marked as showing the name)')
assert.equal(r.puts.filter(p => p.type === 'image/jpeg').length, 3, 'three flyer sizes stored')
// someone else's entertainer: forbidden -> used on this flyer only, nothing fails
r = await call('flyer', { id: IDEA, text: 'concept', facts: { ...facts, lineup: ['Selecta Ray'] }, concept, media: { lineup: [{ name: 'Selecta Ray', mode: 'photo', data: uri(photo, 'image/jpeg'), save: true, person_id: OTHER }] } }, { media: 'ok' })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.media.saved.length, 0)
assert.match(r.body.media.kept_on_flyer[0].why, /entertainer, their manager or an admin/)
assert.equal(r.body.bg.mode, 'wash', 'no key: media still sits in an art frame (palette wash)')
// SQL not applied: still makes the flyer; nothing saved, says why
r = await call('flyer', { id: IDEA, text: 'concept', facts, concept, media: { lineup: [{ name: 'DJ Thinman', mode: 'logo', data: pngUri, save: true, person_id: PERSON }], venue: { mode: 'logo', data: uri(onWhite, 'image/jpeg'), save: true } } }, { media: 'missing' })
assert.equal(r.status, 200); assert.equal(r.body.media.kept_on_flyer.length, 2); assert.match(r.body.media.kept_on_flyer[0].why, /20270102000000/)
assert.ok(r.body.media.placed.some(p => p.who === 'venue'))
// bad uploads
r = await call('flyer', { id: IDEA, text: 'concept', facts, concept, media: { lineup: [{ name: 'DJ Thinman', mode: 'logo', data: huge }] } }); assert.equal(r.status, 413)
r = await call('flyer', { id: IDEA, text: 'concept', facts, concept, media: { lineup: [{ name: 'DJ Thinman', mode: 'logo', data: 'data:image/gif;base64,R0lG' }] } }); assert.equal(r.status, 400)
// people_media: before the SQL -> available false; after -> rows with can_edit
r = await call('people_media', { ids: [PERSON, 'nope'], venue_id: VENUE }); assert.equal(r.status, 200); assert.equal(r.body.available, false)
r = await call('people_media', { ids: [PERSON, 'nope'], venue_id: VENUE }, { media: 'ok' })
assert.equal(r.body.available, true); assert.equal(r.body.people[0].can_edit, true); assert.deepEqual(r.calls.find(c => c.fn === 'admin_people_media').body.p_ids, [PERSON])

// ---- UI helpers
const form = { lineup: [{ id: PERSON, name: 'DJ Thinman' }, { name: 'Selecta Ray' }], venue_id: VENUE }
assert.equal(mediaBody(form, {}, null, null), null, 'all text, no background -> no media sent')
const mb = mediaBody(form, { [PERSON]: { mode: 'logo', src: 'upload', data: pngUri, save: true, named: true }, 'Selecta Ray': { mode: 'photo', src: 'saved', url: 'https://x/y.jpg', save: true } }, { mode: 'logo', src: 'upload' }, { data: pngUri, kind: 'texture' })
assert.deepEqual(mb.lineup[0], { mode: 'logo', data: pngUri, save: true, named: true, name: 'DJ Thinman', person_id: PERSON })
assert.deepEqual(mb.lineup[1], { mode: 'photo', url: 'https://x/y.jpg', save: false, named: false, name: 'Selecta Ray' })
assert.deepEqual(mb.venue, { mode: 'text', venue_id: VENUE }, 'logo chosen but nothing uploaded -> text'); assert.equal(mb.background.kind, 'texture')
assert.equal(dataUriBytes('data:image/png;base64,AAAA'), 3)
assert.equal(mediaTooBig({ lineup: [{ data: huge }], venue: {} }), 'One picture is larger than 3 MB')
assert.match(mediaNote({ saved: [{ who: 'A', kind: 'logo' }], kept_on_flyer: [{ who: 'B', why: 'only the entertainer…' }], warnings: [] }), /Saved for next time: A \(logo\)\. On this flyer only: B/)
console.log('conceptMedia tests ok', strips, 'frame x size strips proofed')
