// Event ideas stage 3: proposed flyer (prompt builder, style picker values, image API errors, /api/admin/ideas?action=flyer).
// Run: node scripts/ideaFlyer.test.mjs
import fs from "node:fs"
import { createHash } from "node:crypto"
const require_hash = (b) => createHash("md5").update(b).digest("hex")
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { buildFlyerPrompt, flyerText, flyerDate, makeImageGen, flyerKey, FlyerError, imageModel, mergeStyles, loadRefImages, refHosts } from '../api/_lib/ideaFlyer.js'
import handler, { parseFlyerBody } from '../api/admin/ideas.js'
import { pickVariation, treatmentPool, themeImagery, buildPartyPrompt, titleMatches, editDistance, TITLE_TREATMENTS, treatmentWeights, pickTreatment, refLabel, DIRECTIONS, directionKeys, pickDirection } from '../api/_lib/ideaFlyer.js'
import { renderDetails, DETAIL_VARIANTS, DETAIL_STYLES, detailWeights, pickDetailStyle } from '../api/_lib/flyerDetails.js'
import { pickScheme, paletteLines, paletteDrift, HARMONIES, hueGap, rgbToHsl } from '../api/_lib/flyerPalette.js'
const hueOf = (hex) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360 }
import { styleOptions, defaultStyle, parseStyle, PRESET_KEYS, FLYER_TEXT_MODES, DEFAULT_TEXT_MODE } from '../src/lib/ideaFlyerStyles.js'
import { flyerErrorText, refsNote, sourceCredits, paletteSwatches, paletteGroups, recentDirections, rememberDirection, directionLine, paletteTitle } from '../src/lib/eventIdeas.js'
import { isOwnUploadKey } from '../src/lib/mediaKeys.js'

const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADMIN = u(1), IDEA = u(555), REF = u(101), REF2 = u(102)
const idea = { id: IDEA, title: 'Soca Sunrise Fete', idea_date: '2027-02-13', day_of_week: 6, venue: 'Club Caribbean', venue_city: 'Detroit',
  lineup: [{ id: u(11), name: 'High Energy Sound' }, { id: u(12), name: 'DJ Cecilia' }], themes: ['soca', 'carnival'], vibe: ['day party'],
  style_refs: [{ event_id: REF, title: 'Afro Island Ting', flyer_url: 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/legacy/storage/flyers/a.jpg' }, { event_id: REF2, title: 'Bashment' }] }
const refStyle = { ref: REF, title: 'Afro Island Ting', style: { palette: ['#FF0000', '#00aa00', 'red'], layout: 'collage_of_photos', layout_notes: 'Photos in a grid.', typography: 'bold condensed caps', background: 'photo', imagery: 'none', mood: 'hot, tropical', summary: 'Red and green collage.' } }

// ---- text lines + date
assert.equal(flyerDate(idea), 'Saturday, February 13')
assert.equal(flyerDate({ day_of_week: 5 }), '', 'weekday-only idea: no invented date')
assert.deepEqual(flyerText(idea).map(x => x[0]), ['title', 'date', 'venue', 'lineup'])
assert.equal(flyerText(idea)[3][1], 'High Energy Sound • DJ Cecilia')
assert.equal(flyerText({ title: 'Say "hi"\nnow' })[0][1], 'Say hi now', 'quotes and control characters cannot break out of the quoted text')
assert.equal(flyerText({ title: 'X', lineup: Array.from({ length: 12 }, (_, i) => ({ name: `DJ ${i}` })) })[1][1].split(' • ').length, 8, 'lineup capped at 8')

// ---- prompt from a reference style
let b = buildFlyerPrompt(idea, refStyle)
assert.equal(b.aspect_ratio, '3:4')
assert.match(b.prompt, /portrait \(3:4\)/)
assert.match(b.prompt, /Title, largest and most prominent: "Soca Sunrise Fete"/)
assert.match(b.prompt, /Date: "Saturday, February 13"/)
assert.match(b.prompt, /Venue: "Club Caribbean, Detroit"/)
assert.match(b.prompt, /"High Energy Sound • DJ Cecilia"/)
assert.match(b.prompt, /Colour palette: #FF0000, #00aa00 \(/, 'only real hex colours are passed')
assert.ok(!/ red[,)]/.test(b.prompt))
assert.match(b.prompt, /Layout: collage of photos; Photos in a grid\./)
assert.match(b.prompt, /do not copy its words/)
assert.ok(!/Imagery:/.test(b.prompt), 'imagery "none" is left out')
assert.match(b.prompt, /no prices, ticket or tier labels/, 'flyer-faithful: nothing invented')
assert.match(b.prompt, /No photographs or likenesses of real people/)
assert.match(b.prompt, /Vibe and themes: soca, carnival, day party/)
assert.equal(b.text_lines.length, 4)
// preset + artwork-only + story
b = buildFlyerPrompt(idea, { preset: 'neon' }, { text: 'artwork', format: 'story' })
assert.equal(b.aspect_ratio, '9:16'); assert.match(b.prompt, /neon lights, club atmosphere/); assert.match(b.prompt, /NO words, letters/)
assert.ok(!b.prompt.includes('Soca Sunrise Fete'), 'artwork-only prompt carries no event text'); assert.deepEqual(b.text_lines, [])
b = buildFlyerPrompt({ title: 'Plain' }, { preset: 'nope' }, { format: 'square' })
assert.equal(b.aspect_ratio, '1:1'); assert.match(b.prompt, /vibrant, colorful/, 'unknown preset falls back to vibrant')
assert.ok(!/Date:|Venue:/.test(b.prompt), 'missing fields are not invented')
assert.throws(() => buildFlyerPrompt({ title: '  ' }, null), FlyerError)
assert.ok(buildFlyerPrompt({ ...idea, title: 'x'.repeat(5000) }, refStyle).prompt.length <= 6000)

// ---- style picker values
assert.deepEqual(styleOptions(idea).slice(0, 3).map(o => o.value), ['refs:all', `ref:${REF}`, `ref:${REF2}`])
assert.equal(styleOptions(idea).length, 1 + 2 + PRESET_KEYS.length)
assert.equal(defaultStyle(idea), 'refs:all'); assert.equal(defaultStyle({ style_refs: [] }), 'preset:vibrant')
assert.deepEqual(parseStyle(`ref:${REF.toUpperCase()}`), { ref: REF }); assert.deepEqual(parseStyle('preset:neon'), { preset: 'neon' })
assert.equal(parseStyle('preset:evil'), null); assert.equal(parseStyle('ref:123'), null); assert.equal(parseStyle(''), null)

// ---- body validation
assert.deepEqual(parseFlyerBody({ id: IDEA }), { id: IDEA, style: null, text: 'party', format: 'portrait', note: '', photos: false, palette: 'auto', avoid: [] })
assert.deepEqual(parseFlyerBody({ id: IDEA.toUpperCase(), style: 'preset:retro', text: 'artwork', format: 'story' }), { id: IDEA, style: { preset: 'retro' }, text: 'artwork', format: 'story', note: '', photos: false, palette: 'auto', avoid: [] })
for (const bad of [null, {}, { id: 'x' }, { id: IDEA, text: 'big' }, { id: IDEA, format: '4:5' }, { id: IDEA, style: 'preset:evil' }, { id: IDEA, style: 'https://x' }]) {
  assert.throws(() => parseFlyerBody(bad), (e) => e.status === 400 && e.code === 'validation', JSON.stringify(bad))
}

// ---- key: an own-upload path of the admin (served by /api/flyer, usable as a normal flyer_url later)
const k = flyerKey({ userId: ADMIN, title: 'Soca Sunrise Fête!', now: 1, rand: 'abcd' })
assert.equal(k, `u/${ADMIN}/1-abcd-idea-flyer-soca-sunrise-fete.jpg`); assert.ok(isOwnUploadKey(k, ADMIN))
assert.equal(imageModel({}), 'grok-imagine-image-2.0'); assert.equal(imageModel({ XAI_IMAGE_MODEL: 'grok-imagine-image' }), 'grok-imagine-image')

// ---- image API call + error mapping
const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#334155' } }).png().toBuffer()
const resp = (status, body, headers = {}) => ({ ok: status < 300, status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), headers: { get: (h) => headers[h.toLowerCase()] ?? null } })
let seen
const gen = (r) => makeImageGen({ key: 'k-test', fetchImpl: async (url, init) => { seen = { url, init }; if (r instanceof Error) throw r; return r } })
let out = await gen(resp(200, { data: [{ b64_json: png.toString('base64'), revised_prompt: 'rp' }] }))({ prompt: 'P', aspect_ratio: '9:16', model: 'm' })
assert.ok(out.buf.equals(png)); assert.equal(out.revised_prompt, 'rp')
const sent = JSON.parse(seen.init.body)
assert.equal(seen.url, 'https://api.x.ai/v1/images/generations'); assert.deepEqual(sent, { model: 'm', prompt: 'P', n: 1, aspect_ratio: '9:16', response_format: 'b64_json' })
const codeOf = async (r) => { try { await gen(r)({ prompt: 'P', model: 'm' }); return 'ok' } catch (e) { return e.code + (e.extra?.retry_after ? `:${e.extra.retry_after}` : '') } }
assert.equal(await codeOf(resp(429, 'slow down', { 'retry-after': '30' })), 'rate_limited:30')
assert.equal(await codeOf(resp(401, 'bad key Bearer k-test')), 'image_auth')
assert.equal(await codeOf(resp(400, '{"error":"Generated image rejected by content moderation"}')), 'image_rejected')
assert.equal(await codeOf(resp(500, 'boom')), 'image_error')
assert.equal(await codeOf(resp(200, 'not json')), 'image_error')
assert.equal(await codeOf(resp(200, { data: [] })), 'image_error')
assert.equal(await codeOf(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' })), 'image_timeout')
assert.equal(await codeOf(new TypeError('fetch failed')), 'image_unavailable')
await assert.rejects(makeImageGen({ key: '' })({ prompt: 'P' }), (e) => e.code === 'not_configured')
try { await gen(resp(500, 'Authorization: Bearer k-test oops'))({ prompt: 'P' }) } catch (e) { assert.ok(!e.message.includes('k-test'), 'key never echoed') }

// ---- handler
function mockFetch({ admin = true, haveSetRpc = false, haveStylesRpc = false } = {}) {
  const calls = []
  const ok = (j) => ({ ok: true, status: 200, json: async () => j, text: async () => JSON.stringify(j) })
  const missing = (fn) => ({ ok: false, status: 404, json: async () => ({ code: 'PGRST202', message: `Could not find the function public.${fn}` }), text: async () => JSON.stringify({ code: 'PGRST202', message: `Could not find the function public.${fn}` }) })
  const f = async (url, opts = {}) => {
    const path = new URL(url).pathname
    const tok = (opts.headers?.Authorization || '').replace('Bearer ', '')
    if (path === '/auth/v1/user') return tok === 'good' ? ok({ id: ADMIN }) : { ok: false, status: 401, json: async () => ({}), text: async () => '' }
    const fn = path.split('/').pop(); const body = opts.body ? JSON.parse(opts.body) : {}
    calls.push({ fn, body })
    if (fn === 'he_is_admin') return ok(admin)
    if (fn === 'admin_list_event_ideas') return ok([idea])
    if (fn === 'admin_idea_flyer_styles') return haveStylesRpc ? ok([{ event_id: REF, title: 'Afro Island Ting', style: refStyle.style }]) : missing(fn)
    if (fn === 'admin_event_idea_source') return ok({ styles: [{ event_id: REF, palette: ['#123456'], layout: 'text_heavy', mood: 'warm' }] })
    if (fn === 'admin_set_idea_flyer') return haveSetRpc ? ok({ ...idea, flyer_url: body.p_url }) : missing(fn)
    return { ok: false, status: 404, json: async () => ({}), text: async () => '{}' }
  }
  f.calls = calls
  return f
}
function r2Mock({ fail = false } = {}) {
  const puts = []
  return { puts, publicUrl: (key) => `https://pub-0123456789abcdef0123456789abcdef.r2.dev/${key}`, async put(key, body, o) { if (fail) throw new Error('R2 PUT 403 AccessDenied'); puts.push({ key, bytes: body.byteLength, o }) } }
}
const okImage = async (args) => { okImage.last = args; return { buf: png, model: args.model } }
async function call({ token = 'good', body = { id: IDEA }, admin = true, image = okImage, r2 = r2Mock(), env = {}, method = 'POST', ...fx } = {}) {
  const fetch = mockFetch({ admin, ...fx })
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const req = { method, url: '/api/admin/ideas?action=flyer', headers: token ? { authorization: `Bearer ${token}` } : {}, body }
  const logs = []
  await handler(req, res, { fetch, image, r2, env, now: () => 1765000000000, log: (o) => logs.push(o) })
  return { status: res.statusCode, body: res.body, fetch, r2, logs }
}
let r = await call({ method: 'GET' }); assert.equal(r.status, 405)
r = await call({ token: '' }); assert.equal(r.status, 401)
r = await call({ admin: false }); assert.equal(r.status, 403); assert.ok(!r.fetch.calls.some(c => c.fn === 'admin_list_event_ideas'), 'no idea data read for non-admins')
r = await call({ body: { id: 'nope' } }); assert.equal(r.status, 400); assert.equal(r.body.error, 'validation')
r = await call({ body: { id: IDEA, style: 'preset:evil' } }); assert.equal(r.status, 400)
r = await call({ image: null, env: {} }); assert.equal(r.status, 503); assert.equal(r.body.error, 'not_configured')
r = await call({ r2: null }); assert.equal(r.status, 503); assert.equal(r.body.error, 'storage_not_configured')
r = await call({ body: { id: u(999) } }); assert.equal(r.status, 404)
r = await call({ body: { id: IDEA, style: `ref:${u(777)}` } }); assert.equal(r.status, 400); assert.match(r.body.message, /not on this idea/)

// success before the SQL: default style = All references (fallback style subset), stored in R2, saved: false
r = await call()
assert.equal(r.status, 200, JSON.stringify(r.body))
assert.equal(r.body.saved, false); assert.equal(r.body.style, 'refs:all'); assert.equal(r.body.format, 'portrait'); assert.equal(r.body.text, 'party')
assert.equal(r.body.model, 'grok-imagine-image-2.0'); assert.equal(r.body.width, 30); assert.equal(r.body.height, 40)
assert.match(r.body.key, new RegExp(`^u/${ADMIN}/1765000000000-[0-9a-f]{16}-idea-flyer-soca-sunrise-fete\\.jpg$`))
assert.equal(r.body.url, `https://pub-0123456789abcdef0123456789abcdef.r2.dev/${r.body.key}`)
assert.equal(r.r2.puts.length, 1); assert.equal(r.r2.puts[0].o.contentType, 'image/jpeg')
assert.match(okImage.last.prompt, /COLOUR SCHEME .*royal blue|deep royal blue/s, 'scheme derived from the fallback style subset (#123456 is blue)'); assert.equal(okImage.last.aspect_ratio, '3:4')
assert.ok(!r.logs.some(l => l.save_error), 'a missing save RPC is expected, not logged as an error')
// after the SQL: full style row, saved on the idea
r = await call({ haveSetRpc: true, haveStylesRpc: true, body: { id: IDEA, style: `ref:${REF}`, format: 'story', text: 'artwork' } })
assert.equal(r.status, 200); assert.equal(r.body.saved, true); assert.equal(r.body.idea.flyer_url, r.body.url)
assert.ok(!r.fetch.calls.some(c => c.fn === 'admin_event_idea_source'), 'full styles RPC used when present')
const setCall = r.fetch.calls.find(c => c.fn === 'admin_set_idea_flyer')
assert.deepEqual(Object.keys(setCall.body.p_meta).sort(), ['format', 'height', 'key', 'model', 'style', 'text', 'width'])
assert.equal(okImage.last.aspect_ratio, '9:16')
r = await call({ body: { id: IDEA, style: 'preset:tropical' } }); assert.equal(r.status, 200); assert.match(okImage.last.prompt, /palm trees/)
// failures
const failWith = (code, extra) => async () => { throw new FlyerError(code, `msg ${code}`, extra) }
r = await call({ image: failWith('rate_limited', { retry_after: 20 }) }); assert.equal(r.status, 429); assert.equal(r.body.retry_after, 20)
r = await call({ image: failWith('image_rejected') }); assert.equal(r.status, 422)
r = await call({ image: failWith('image_timeout') }); assert.equal(r.status, 504)
r = await call({ image: failWith('image_auth') }); assert.equal(r.status, 503)
r = await call({ image: failWith('image_error') }); assert.equal(r.status, 502)
r = await call({ image: async () => ({ buf: Buffer.from('this is not an image at all, just text bytes '.repeat(5)) }) }); assert.equal(r.status, 502); assert.equal(r.body.error, 'image_error')
r = await call({ r2: r2Mock({ fail: true }) }); assert.equal(r.status, 502); assert.equal(r.body.error, 'storage_error')

// ---- all references: merged style, the pictures themselves, regenerate + tweak note, fallback
const R2H = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev'
const refJpg = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#aa3300' } }).jpeg().toBuffer()
const BIG = await refJpg(2400, 1600)
const mf = { served: [] }
function withRefs(fetchBase, { fail = [] } = {}) {
  return async (url, opts) => {
    if (String(url).startsWith(R2H)) { mf.served.push(String(url)); if (fail.some(f => String(url).includes(f))) return { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0) }; return { ok: true, status: 200, arrayBuffer: async () => BIG.buffer.slice(BIG.byteOffset, BIG.byteOffset + BIG.byteLength) } }
    return fetchBase(url, opts)
  }
}
const idea3 = { ...idea, style_refs: [
  { event_id: REF, title: 'Afro Island Ting', flyer_url: `${R2H}/legacy/storage/flyers/a.jpg` },
  { event_id: REF2, title: 'Bashment', flyer_url: `${R2H}/legacy/objects/uploads/b.jpg` },
  { event_id: u(103), title: 'Plain Black', flyer_url: `${R2H}/u/x/c.jpg` }] }
const style3 = [
  { event_id: REF, style: { palette: ['#FF0000', '#00aa00'], layout: 'collage_of_photos', typography: 'bold condensed caps', background: 'solid', mood: 'hot' } },
  { event_id: REF2, style: { palette: ['#FF0000', '#111111'], layout: 'collage_of_photos', typography: 'script', background: 'solid', mood: 'dark' } },
  { event_id: u(103), style: { palette: ['#111111'], layout: 'text_heavy', background: 'gradient', imagery: 'none' } }]
// the handler needs these through its injected fetch: wrap mockFetch
async function callAll({ body = { id: IDEA, text: 'overlay' }, image = okImage, fail = [], noEdit4xx = false, extra = null, now = () => 1765000000000, grok = undefined } = {}) {
  const base = mockFetch({ haveSetRpc: true, haveStylesRpc: true })
  const f = async (url, opts) => {
    if (extra) { const x = await extra(String(url), opts); if (x) return x }
    const path = new URL(url).pathname.split('/').pop()
    if (path === 'admin_list_event_ideas') return { ok: true, status: 200, json: async () => [idea3], text: async () => JSON.stringify([idea3]) }
    if (path === 'admin_idea_flyer_styles') base.calls.push({ fn: path })
    if (path === 'admin_idea_flyer_styles') return { ok: true, status: 200, json: async () => style3, text: async () => JSON.stringify(style3) }
    return base(url, opts)
  }
  f.calls = base.calls
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v }, end(s) { this.body = JSON.parse(s) } }
  const logs = []
  mf.served = []
  await handler({ method: 'POST', url: '/api/admin/ideas?action=flyer', headers: { authorization: 'Bearer good' }, body }, res,
    { fetch: withRefs(f, { fail }), image, grok, r2: r2Mock(), env: { R2_PUBLIC_BASE: R2H }, now, log: (o) => logs.push(o) })
  return { status: res.statusCode, body: res.body, logs, calls: base.calls }
}
// the picker: All references first and the default; singles and presets stay
assert.deepEqual(styleOptions(idea3).slice(0, 4).map(o => o.value), ['refs:all', `ref:${REF}`, `ref:${REF2}`, `ref:${u(103)}`])
assert.equal(styleOptions(idea3)[0].label, 'All references (3)'); assert.equal(styleOptions(idea3)[0].refs.length, 3)
assert.equal(defaultStyle(idea3), 'refs:all'); assert.equal(styleOptions(idea3).length, 1 + 3 + PRESET_KEYS.length)
assert.equal(styleOptions({ style_refs: [{ event_id: REF, title: 'One' }] })[0].value, `ref:${REF}`, 'one reference: no separate All option')
assert.equal(styleOptions({ style_refs: Array.from({ length: 7 }, (_, i) => ({ event_id: u(200 + i), title: 'r' })) })[0].label, 'All references (5)', 'xAI takes 5 pictures at most')
assert.deepEqual(parseStyle('refs:all'), { all: true }); assert.equal(parseStyle('refs:some'), null)
// merged style notes: the most common values win; every reference counts
const mg = mergeStyles(style3.map(s => s.style))
assert.equal(mg.palette[0], '#FF0000'); assert.ok(mg.palette.includes('#111111') && mg.palette.includes('#00aa00'))
assert.deepEqual(mg.layouts, ['collage_of_photos', 'text_heavy']); assert.equal(mg.background, 'solid'); assert.deepEqual(mg.typography.sort(), ['bold condensed caps', 'script'])
// the prompt: merged references + steering away from the generic AI look
const mp = buildFlyerPrompt(idea3, { refs: style3.map((s, i) => ({ ref: s.event_id, title: idea3.style_refs[i].title, style: s.style })) }, { images: 3 }).prompt
assert.match(mp, /combined visual style of these 3 past High Energy flyers/); assert.match(mp, /"Afro Island Ting", "Bashment", "Plain Black"/)
assert.match(mp, /Colour palette: #FF0000/); assert.match(mp, /collage of photos or text heavy/)
assert.match(mp, /INPUT IMAGES \(in this order\)\n- Images 1–3: past High Energy flyers\. STYLE TIPS ONLY/); assert.match(mp, /Do NOT reproduce any of their objects, characters, props/); assert.match(mp, /must not look like an edited copy/)
assert.match(mp, /STRICT: the image FAILS if it has any of these: 3D, extruded/); assert.match(mp, /bokeh circles, lens flares/); assert.match(mp, /clip-art \(Santa, snowmen, speakers/); assert.match(mp, /No 3D, bevel, glitter, chrome or glow on letters/)
assert.match(mp, /Background: a plain solid-colour background/); assert.match(mp, /as low in detail as the references/)
assert.ok(!/INPUT IMAGES/.test(buildFlyerPrompt(idea3, { refs: [] }, {}).prompt), 'no picture block without pictures')
assert.match(buildFlyerPrompt(idea, { preset: 'neon' }, {}).prompt, /STRICT: the image FAILS/, 'the strict rules apply to every look')
assert.match(buildFlyerPrompt(idea, { preset: 'vibrant' }, {}).prompt, /Background: keep it simple/)
assert.match(buildFlyerPrompt(idea, { preset: 'vibrant' }, { note: 'darker background\n"quoted"' }).prompt, /ADMIN NOTE \(apply it only where it does not break the rules above\): darker background quoted/)
assert.ok(!/ADMIN NOTE/.test(buildFlyerPrompt(idea, { preset: 'vibrant' }, {}).prompt))
assert.ok(buildFlyerPrompt(idea3, { preset: 'vibrant' }, { note: 'x'.repeat(500) }).prompt.includes('x'.repeat(140)) && !buildFlyerPrompt(idea3, { preset: 'vibrant' }, { note: 'x'.repeat(500) }).prompt.includes('x'.repeat(141)))
// note validation
assert.equal(parseFlyerBody({ id: IDEA, note: '  darker\nbackground ' }).note, 'darker background'); assert.equal(parseFlyerBody({ id: IDEA }).note, '')
assert.throws(() => parseFlyerBody({ id: IDEA, note: 'x'.repeat(141) }), (e) => e.status === 400)
assert.deepEqual(parseFlyerBody({ id: IDEA, style: 'refs:all' }).style, { all: true })

// request shape to xAI: one picture -> /images/edits with `image`; several -> `images`; none -> /images/generations
const edits = (r) => gen(r)
let imgOut = await gen(resp(200, { data: [{ b64_json: png.toString('base64') }] }))({ prompt: 'P', aspect_ratio: '3:4', model: 'm', images: ['data:image/jpeg;base64,AAAA'] })
assert.equal(seen.url, 'https://api.x.ai/v1/images/edits')
assert.deepEqual(JSON.parse(seen.init.body), { model: 'm', prompt: 'P', n: 1, aspect_ratio: '3:4', image: { url: 'data:image/jpeg;base64,AAAA', type: 'image_url' } })
imgOut = await gen(resp(200, { data: [{ b64_json: png.toString('base64') }] }))({ prompt: 'P', aspect_ratio: '3:4', model: 'm', images: ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'] })
assert.deepEqual(JSON.parse(seen.init.body).images, [{ url: 'data:image/jpeg;base64,AAAA', type: 'image_url' }, { url: 'data:image/jpeg;base64,BBBB', type: 'image_url' }])
assert.ok(!('image' in JSON.parse(seen.init.body)) && !('response_format' in JSON.parse(seen.init.body)))
assert.equal(await codeOf(resp(400, '{"error":"Incorrect API key provided"}')), 'image_auth', 'a bad key is reported as the key, not a generic error')

// reference pictures: fetched server-side, shrunk, only our own hosts
const lr = await loadRefImages([...idea3.style_refs, { event_id: u(104), flyer_url: 'https://evil.example.com/a.jpg' }, { event_id: u(105), flyer_url: 'http://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/a.jpg' }, { event_id: u(106) }],
  { fetchImpl: withRefs(async () => { throw new Error('unexpected fetch') }), allowHosts: ['pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev'] })
assert.equal(lr.images.length, 3); assert.equal(lr.failed.length, 2, 'foreign host and plain http are refused'); assert.ok(!mf.served.some(x => x.includes('evil')))
assert.match(lr.images[0].dataUri, /^data:image\/jpeg;base64,/)
const meta0 = await sharp(Buffer.from(lr.images[0].dataUri.split(',')[1], 'base64')).metadata(); assert.equal(meta0.width, 1024); assert.equal(meta0.height, 683)
assert.equal((await loadRefImages(Array.from({ length: 9 }, (_, i) => ({ event_id: u(300 + i), flyer_url: `${R2H}/x${i}.jpg` })), { fetchImpl: withRefs(null), allowHosts: ['pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev'] })).images.length, 5, 'at most 5 pictures')
assert.deepEqual(refHosts({ R2_PUBLIC_BASE: 'https://pub-abc.r2.dev/' }).slice(-1), ['pub-abc.r2.dev'])

// end to end: default = All references, 3 pictures go to the image call, merged style notes in the prompt
r = await callAll()
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.style, 'refs:all')
assert.deepEqual(r.body.refs, { mode: 'images', sent: 3, total: 3, photos: 0, posters: 0 })
assert.equal(okImage.last.images.length, 3); assert.ok(okImage.last.images.every(x => x.startsWith('data:image/jpeg;base64,')))
assert.match(okImage.last.prompt, /combined visual style of these 3/); assert.equal(r.calls.filter(c => c.fn === 'admin_idea_flyer_styles').length, 1, 'one styles call for all references')
assert.ok(r.logs.some(l => l.refs === 'images' && l.refs_sent === 3)); assert.ok(!JSON.stringify(r.logs).includes('data:image'), 'pictures are never logged')
// a reference that cannot be fetched is skipped
r = await callAll({ fail: ['/u/x/c.jpg'] }); assert.deepEqual(r.body.refs, { mode: 'images', sent: 2, total: 3, photos: 0, posters: 0, failed: 1 }); assert.equal(okImage.last.images.length, 2)
r = await callAll({ fail: ['.jpg'] }); assert.deepEqual(r.body.refs, { mode: 'text', sent: 0, total: 3, photos: 0, posters: 0, failed: 3 }); assert.equal(okImage.last.images.length, 0); assert.ok(!/INPUT IMAGES/.test(okImage.last.prompt))
// single reference: its own picture, one `image`
r = await callAll({ body: { id: IDEA, style: `ref:${REF2}`, text: 'overlay' } }); assert.deepEqual(r.body.refs, { mode: 'images', sent: 1, total: 1, photos: 0, posters: 0 }); assert.equal(okImage.last.images.length, 1)
// preset: no pictures
r = await callAll({ body: { id: IDEA, style: 'preset:neon', text: 'overlay' } }); assert.deepEqual(r.body.refs, { mode: 'text', sent: 0, total: 0, photos: 0, posters: 0 }); assert.equal(okImage.last.images.length, 0)
// Regenerate: same call again with the tweak note; each result is saved to the idea (history) and is the current flyer
r = await callAll({ body: { id: IDEA, style: 'refs:all', text: 'full', format: 'portrait', note: 'darker background' } })
assert.equal(r.status, 200); assert.match(okImage.last.prompt, /ADMIN NOTE.*: darker background/); assert.equal(r.body.saved, true); assert.equal(r.body.idea.flyer_url, r.body.url)
assert.equal(r.calls.filter(c => c.fn === 'admin_set_idea_flyer').length, 1); assert.equal(r.calls.find(c => c.fn === 'admin_set_idea_flyer').body.p_meta.style, 'refs:all')
// the edit call refused as a bad request -> same flyer from the merged notes, and it says so
let n = 0
r = await callAll({ image: async (a) => { n++; if (a.images?.length) throw new FlyerError('image_error', 'Image API 422: images not supported here'); return { buf: png, model: a.model } } })
assert.equal(r.status, 200); assert.equal(n, 2); assert.equal(r.body.refs.mode, 'text'); assert.match(r.body.refs.fallback, /^Image API 422/); assert.ok(!/INPUT IMAGES/.test(r.body.prompt))
// but moderation, auth, rate limit and server errors are not hidden by a fallback
n = 0; r = await callAll({ image: async (a) => { n++; throw new FlyerError('image_rejected', 'filtered') } }); assert.equal(r.status, 422); assert.equal(n, 1)
n = 0; r = await callAll({ image: async (a) => { n++; throw new FlyerError('image_error', 'Image API 500: boom') } }); assert.equal(r.status, 502); assert.equal(n, 1)
n = 0; r = await callAll({ image: async (a) => { n++; throw new FlyerError('image_auth', 'key refused') } }); assert.equal(r.status, 503); assert.equal(n, 1)
r = await callAll({ body: { id: IDEA, note: 'x'.repeat(200) } }); assert.equal(r.status, 400)

// ---- round 2 (photos now opt-in since round 3): related open photos first, references shrunk to style tips, attribution returned, overlay lettering, glow retry
const PHOTO = await sharp({ create: { width: 1600, height: 1067, channels: 3, background: '#3b3026' } }).jpeg().toBuffer()
const ovRes = (id, q) => ({ id, title: `${q} ${id}`, creator: 'Jo Photo', license: 'by', license_version: '2.0', license_url: 'https://creativecommons.org/licenses/by/2.0/',
  foreign_landing_url: `https://www.flickr.com/photos/jo/${id}`, url: `https://live.staticflickr.com/65535/${id}_b.jpg`, thumbnail: `https://api.openverse.org/v1/images/${id}/thumb/`, width: 1024, height: 683, source: 'flickr' })
const openverse = (log = []) => async (url) => {
  if (url.startsWith('https://api.openverse.org/v1/images/?')) { log.push(url); const q = new URL(url).searchParams.get('q'); return { ok: true, status: 200, json: async () => ({ results: [ovRes(`${q.replace(/\W/g, '')}1`, q), ovRes(`${q.replace(/\W/g, '')}2`, q)] }) } }
  if (url.startsWith('https://live.staticflickr.com/') || url.startsWith('https://api.openverse.org/v1/images/')) return { ok: true, status: 200, arrayBuffer: async () => PHOTO.buffer.slice(PHOTO.byteOffset, PHOTO.byteOffset + PHOTO.byteLength) }
  return null
}
let ovLog = []
r = await callAll({ body: { id: IDEA, text: 'overlay', photos: true }, extra: openverse(ovLog) })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.text, 'overlay')
assert.deepEqual(r.body.refs, { mode: 'images', sent: 3, total: 3, photos: 2, posters: 0 }, '3 references -> no extra poster')
assert.equal(okImage.last.images.length, 5)
const sizes = await Promise.all(okImage.last.images.map(d => sharp(Buffer.from(d.split(',')[1], 'base64')).metadata().then(m => m.width)))
assert.deepEqual(sizes, [1024, 1024, 512, 512, 512], 'photos first at full size, then references shrunk to style tips')
assert.match(okImage.last.prompt, /Images 1–2: real, openly licensed photos/); assert.match(okImage.last.prompt, /Images 3–5: past High Energy flyers\. STYLE TIPS ONLY/)
assert.match(okImage.last.prompt, /NO TEXT AT ALL/); assert.ok(!okImage.last.prompt.includes('"Soca Sunrise Fete"'))
assert.equal(r.body.sources.length, 2); assert.deepEqual(Object.keys(r.body.sources[0]).sort(), ['creator', 'license', 'license_url', 'query', 'role', 'source', 'title', 'url'])
assert.equal(r.body.sources[0].license, 'CC BY 2.0'); assert.equal(r.body.sources[0].role, 'photo'); assert.match(r.body.sources[0].url, /^https:\/\/www\.flickr\.com\//)
assert.ok(r.body.overlay && r.body.overlay.layout && r.body.overlay.type); assert.equal(r.body.checks.retried, false)
const savedMeta = r.calls.find(c => c.fn === 'admin_set_idea_flyer').body.p_meta
assert.deepEqual(Object.keys(savedMeta).sort(), ['format', 'height', 'key', 'model', 'style', 'text', 'width'], 'only the fields the SQL keeps; attribution is in the response')
assert.ok(ovLog.every(u => /license=cc0%2Cpdm%2Cby/.test(u) && /license_type=commercial/.test(u)))
assert.ok(!JSON.stringify(r.logs).includes('data:image'))
// round 3: no public posters any more, even with one reference
ovLog = []
r = await callAll({ body: { id: IDEA, style: `ref:${REF2}`, text: 'overlay', photos: true }, extra: openverse(ovLog) })
assert.deepEqual(r.body.refs, { mode: 'images', sent: 1, total: 1, photos: 2, posters: 0 }); assert.equal(okImage.last.images.length, 3)
assert.ok(!/gig poster/.test(okImage.last.prompt)); assert.ok(!ovLog.some(u => /poster/.test(u)), 'no poster search')
// photos are OFF unless asked for: no Openverse call at all by default, in every mode
for (const text of ['party', 'overlay', 'full', 'artwork']) {
  ovLog = []
  r = await callAll({ body: { id: IDEA, text }, extra: openverse(ovLog) }); assert.equal(r.status, 200); assert.equal(ovLog.length, 0, text); assert.equal(r.body.refs.photos, 0); assert.deepEqual(r.body.sources, [])
}
// AI lettering mode keeps the model's own text and adds no overlay
r = await callAll({ body: { id: IDEA, text: 'full' }, extra: openverse() }); assert.equal(r.body.overlay, null); assert.match(okImage.last.prompt, /Title, largest and most prominent: "Soca Sunrise Fete"/)
// glow check: a neon result is retried once with the flat-light line; the calmer one is kept
const NEON = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#ff10f0' } }).png().toBuffer()
let prompts = []
r = await callAll({ image: async (a) => { prompts.push(a.prompt); return { buf: prompts.length === 1 ? NEON : png, model: a.model } } })
assert.equal(prompts.length, 2); assert.match(prompts[1], /RETRY: the previous attempt had neon glow/); assert.equal(r.body.checks.retried, true); assert.equal(r.body.checks.glowy, false)
// no time left for a retry -> keep the first result, say it was glowy
prompts = []; let t = 1765000000000
r = await callAll({ now: () => (t += 30000), image: async (a) => { prompts.push(a.prompt); return { buf: NEON, model: a.model } } })
assert.equal(r.status, 200); assert.equal(prompts.length, 1); assert.equal(r.body.checks.glowy, true); assert.equal(r.body.checks.retried, false)
// a broken lettering step keeps the art and reports it (no lost run)
r = await callAll({ image: async (a) => ({ buf: Buffer.from(await sharp({ create: { width: 2, height: 2, channels: 3, background: '#222' } }).jpeg().toBuffer()), model: a.model }) })
assert.equal(r.status, 200); assert.ok(r.body.overlay?.layout || r.body.overlay?.error)
// the image timeout follows the remaining budget
assert.ok(okImage.last.timeoutMs <= 80000)

// ---- round 3: "Party title" (default): AI letters the title only, our fonts set the details; canvas first; variation; spelling guard
r = await callAll({ body: { id: IDEA } })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.text, 'party')
assert.deepEqual(r.body.refs, { mode: 'images', sent: 3, total: 3, photos: 0, posters: 0, canvas: true })
assert.equal(okImage.last.images.length, 4, 'blank canvas + 3 references (5 max)')
const dims = await Promise.all(okImage.last.images.map(d => sharp(Buffer.from(d.split(',')[1], 'base64')).metadata().then(m => `${m.width}x${m.height}`)))
assert.equal(dims[0], '864x1152', 'image 1 is the blank canvas at the flyer shape'); assert.ok(dims.slice(1).every(d => d.startsWith('384x')), 'references shrunk to a small mood board (384px)')
const pp = okImage.last.prompt
assert.match(pp, /Image 1: an EMPTY dark canvas/); assert.match(pp, /The other images are past High Energy flyers, a MOOD BOARD only/); assert.match(pp, /Image 2: past flyer "[A-Za-z ]+"\. Its TITLE is the big lettering reading/); assert.match(pp, /Never copy their words, names, venue, date, layout, objects, props, logos or badges/)
assert.match(pp, /Letter exactly this title, spelled letter for letter: "Soca Sunrise Fete"/); assert.match(pp, /NO OTHER TEXT anywhere/); assert.match(pp, /LOWER 30%/)
assert.ok(!/February|Club Caribbean|High Energy Sound|DJ Cecilia/.test(pp), 'details never go to the image model in party mode')
assert.match(pp, /ENERGY WITHOUT CLUTTER/); assert.match(pp, /No clip-art props floating around the edges/)
assert.ok(Object.keys(TITLE_TREATMENTS).includes(r.body.variation.treatment)); assert.equal(r.body.variation.run, 0)
assert.ok(DETAIL_VARIANTS.includes(r.body.overlay.details), JSON.stringify(r.body.overlay)); assert.equal(r.body.checks.title, null, 'no grok key in this call: guard skipped')
// every Regenerate changes every dimension; treatments follow the references
const sweater = { id: IDEA, title: 'Sexy vs Ugly Sweater Partay', themes: ['dancehall', 'holiday'], vibe: ['christmas'] }
const glitterRefs = { refs: [{ ref: REF, title: 'Bash', style: { palette: ['#C8102E', '#FFD700', '#111111'], typography: '3D glitter headline with brush script' } }] }
const v0 = pickVariation(sweater, glitterRefs, 0), v1 = pickVariation(sweater, glitterRefs, 1)
for (const k of ['focal', 'camera', 'zone', 'lead']) assert.notEqual(v0[k], v1[k], k)
assert.ok(treatmentPool(glitterRefs).includes(v0.treatment) && treatmentPool(glitterRefs).includes(v1.treatment), 'treatment is drawn from the pool (house style about half of the runs)')
assert.deepEqual(treatmentPool(glitterRefs), ['mixed', 'glitter3d', 'brush']); assert.deepEqual(treatmentPool({ preset: 'neon' }), ['mixed', 'glitter3d'])
assert.ok(treatmentPool({ refs: [{ style: { typography: 'neon tube letters' } }] }).includes('neon'), 'neon only when a reference has it')
assert.ok(themeImagery(sweater).some(t => /sweater/.test(t)) && themeImagery(sweater).some(t => /decorated tree/.test(t)))
assert.match(buildPartyPrompt(sweater, glitterRefs, { variation: v0 }).prompt, /Glitter and 3D effects only on the title \(as in the references\)/)
assert.match(buildPartyPrompt(sweater, { preset: 'vibrant' }, {}).prompt, /3D, metallic or glitter effects only on the title, never on the background/)
assert.ok(!/INPUT IMAGES/.test(buildPartyPrompt(sweater, glitterRefs, {}).prompt))
// spelling guard: grok reads the title back; a clear misspelling -> one retry with the exact spelling
let grokCalls = []
const grokSays = (...reads) => async (body) => { grokCalls.push(body); const t = reads[Math.min(grokCalls.length - 1, reads.length - 1)]; if (t instanceof Error) throw t; return { choices: [{ message: { content: JSON.stringify({ title: t }) } }] } }
prompts = []
r = await callAll({ body: { id: IDEA }, grok: grokSays('Soca Sunrice Fette', 'SOCA SUNRISE FETE'), image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } } })
assert.equal(r.status, 200); assert.equal(prompts.length, 2); assert.match(prompts[1], /RETRY: the previous attempt misspelled the title as "Soca Sunrice Fette"\. Letter it exactly: "Soca Sunrise Fete"/)
assert.deepEqual(r.body.checks.title, { read: 'SOCA SUNRISE FETE', ok: true }); assert.equal(r.body.checks.retry_reason, 'title')
const gb = grokCalls[0]; assert.equal(gb.temperature, 0); assert.match(gb.messages[0].content[0].image_url.url, /^data:image\/jpeg;base64,/); assert.match(gb.messages[0].content[1].text, /letter for letter/)
grokCalls = []; prompts = []
r = await callAll({ body: { id: IDEA }, grok: grokSays('Soca Sunrise Fete'), image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } } })
assert.equal(prompts.length, 1); assert.deepEqual(r.body.checks.title, { read: 'Soca Sunrise Fete', ok: true }); assert.equal(r.body.checks.retried, false)
grokCalls = []; prompts = []
r = await callAll({ body: { id: IDEA }, grok: grokSays(new Error('down')), image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } } })
assert.equal(r.status, 200); assert.equal(prompts.length, 1); assert.equal(r.body.checks.title, null, 'a failed read never blocks the flyer')
grokCalls = []
r = await callAll({ body: { id: IDEA, text: 'overlay' }, grok: grokSays('x') }); assert.equal(grokCalls.length, 0, 'nothing to read back when we set every word')
grokCalls = []
r = await callAll({ body: { id: IDEA, text: 'full' }, grok: grokSays('Soca Sunrise Fete') }); assert.equal(grokCalls.length, 1); assert.equal(r.body.checks.title.ok, true)
// no time for a retry -> keep it and report the misspelling
grokCalls = []; prompts = []; t = 1765000000000
r = await callAll({ body: { id: IDEA }, now: () => (t += 30000), grok: grokSays('Soca Sunrice'), image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } } })
assert.equal(prompts.length, 1); assert.equal(r.body.checks.title?.ok ?? false, false)
assert.ok(titleMatches('Sexy vs Ugly Sweater Partay', 'SEXY VS. UGLY SWEATER PARTAY!')); assert.ok(!titleMatches('Sexy vs Ugly Sweater Partay', 'Sexy vs Ugly Sweatr Partey'))
assert.equal(editDistance('kitten', 'sitting'), 3)
// party glow retry keeps the party lighting
prompts = []
r = await callAll({ body: { id: IDEA }, image: async (a) => { prompts.push(a.prompt); return { buf: prompts.length === 1 ? NEON : png, model: a.model } } })
assert.equal(prompts.length, 2); assert.match(prompts[1], /Keep the party lighting and the title treatment/); assert.equal(r.body.checks.retry_reason, 'glow')
// the edit call refused -> generations without the canvas / mood board block
n = 0
r = await callAll({ body: { id: IDEA }, image: async (a) => { n++; if (a.images?.length) throw new FlyerError('image_error', 'Image API 422: no'); return { buf: png, model: a.model } } })
assert.equal(r.status, 200); assert.equal(n, 2); assert.ok(!/INPUT IMAGES/.test(r.body.prompt)); assert.equal(r.body.refs.canvas, undefined)
// detail styling: colours from the art, only the idea's fields
const partyArt = await sharp({ create: { width: 864, height: 1152, channels: 3, background: '#3a0610' } }).composite([{ input: await sharp({ create: { width: 864, height: 300, channels: 3, background: '#ff2a6d' } }).png().toBuffer(), top: 150, left: 0 }]).jpeg().toBuffer()
const det = await renderDetails(partyArt, { date: 'Saturday, December 26', venue: 'Caribbean Chill and Grill, Detroit', lineup: ['High Energy Sound', 'DJ Traxtion'] }, { palette: ['#FFD700'], variant: 'bars', seed: 1 })
assert.equal(det.width, 864); assert.equal(det.height, 1152); assert.ok(hueOf(det.colors.main) > 300 || hueOf(det.colors.main) < 20, `bar colour from the art's pink, got ${det.colors.main}`)
assert.equal((await renderDetails(partyArt, {}, {})).width, 864, 'nothing to set is fine')

// ---- round 4: one planned colour scheme per generation, calmer background, palette drift retry
const refStyle4 = { refs: [{ style: { palette: ['#C8102E', '#FFD700', '#0B6E4F', '#111111'] } }, { style: { palette: ['#7B2CBF', '#00E5FF', '#111111'] } }] }
const sw = pickScheme(sweater, refStyle4, { run: 0 })
assert.equal(sw.colors.length, 8); assert.deepEqual(sw.colors.map(c => c.role), ['background', 'support 1', 'support 2', 'support 3', 'support 4', 'accent', 'light neutral', 'dark neutral'])
assert.equal(sw.secondary.colors.length, 8); assert.equal(sw.schemes.length, 2); assert.equal(sw.secondary.support.length, 4, 'round 5: two schemes, 4 supporting colours + 1 accent each')
assert.ok(sw.colors.every(c => /^#[0-9A-F]{6}$/.test(c.hex))); assert.ok(HARMONIES.includes(sw.harmony))
assert.ok(rgbToHsl(sw.bg.rgb).l < 0.2, 'dominant background is deep'); assert.ok(rgbToHsl(sw.accent.rgb).l > 0.5, 'accent is bright')
assert.deepEqual(pickScheme(sweater, refStyle4, { run: 0 }).colors, sw.colors, 'deterministic per idea + run')
const runs = Array.from({ length: 8 }, (_, i) => pickScheme(sweater, refStyle4, { run: i }))
assert.ok(new Set(runs.map(x => x.bg.hex)).size >= 4, 'Regenerate changes the scheme'); assert.ok(runs.some(x => x.creative) && runs.some(x => !x.creative), 'about 1 in 4 runs is bold')
for (const x of runs) { for (const c of [x.bg, ...x.support, x.accent]) { const h = rgbToHsl(c.rgb).h; assert.ok(!(h >= 55 && h < 110), `no olive/acid yellow-green: ${c.hex}`) } }
assert.equal(pickScheme(sweater, refStyle4, { run: 0, creative: true }).creative, true)
assert.ok(hueGap(rgbToHsl(pickScheme(sweater, refStyle4, { run: 3, creative: true }).bg.rgb).h, 350) > 0)
assert.ok(pickScheme(sweater, { preset: 'vibrant' }, { run: 1 }).colors.length === 8, 'presets get a scheme from the theme')
const pl = paletteLines(sw).join('\n')
assert.match(pl, /TWO matching palettes/); assert.match(pl, /small natural variations in tone/); assert.ok(!/use ONLY these colours/.test(pl), 'round 5: softened'); for (const c of [sw.bg, sw.accent, ...sw.support, sw.secondary.bg, sw.secondary.accent, ...sw.secondary.support]) assert.ok(pl.includes(c.hex))
// the prompt carries the scheme, the calm-background rules, and no outside colours from the refs
const p4 = buildPartyPrompt(sweater, refStyle4, { variation: pickVariation(sweater, refStyle4, 0), refs: 2, canvas: true }).prompt
assert.match(p4, /minimal, editorial, poster-like/); assert.match(p4, /Less is more/); assert.match(p4, /BANNED: string lights, fairy lights, bulbs, bells, baubles/)
assert.match(p4, /stage beams or light rays crossing the frame/); assert.match(p4, /The ONE focal subject/); assert.match(p4, /NOT their busyness or colours/)
assert.ok(!/Colour palette: #C8102E/.test(p4), 'the refs\' own palette line is replaced by the scheme'); assert.match(p4, /PALETTE A/); assert.match(p4, /PALETTE B/)
assert.ok(!/string lights, a decorated tree|ornaments hanging|stage light, spotlights/.test(p4))
assert.ok(themeImagery(sweater).every(t => !/lights|ornament|bell/i.test(t.replace(/\(.*?\)/g, ''))), 'theme props are calm')
// end to end: palette in the response + prompt, creative switch, details use the scheme (not sampled colours)
r = await callAll({ body: { id: IDEA } })
assert.equal(r.status, 200); assert.equal(r.body.palette.colors.length, 8); assert.equal(r.body.palette.schemes.length, 2); assert.ok(okImage.last.prompt.includes(r.body.palette.colors[0].hex)); assert.ok(okImage.last.prompt.includes(r.body.palette.schemes[1].colors[0].hex)); assert.match(okImage.last.prompt, /TWO matching palettes/)
assert.equal(r.body.overlay.colors.main.toUpperCase(), r.body.palette.schemes[1].colors.find(c => c.role === 'accent').hex, 'date bar = the title/details palette accent hex')
assert.equal(r.body.overlay.colors.second.toUpperCase(), r.body.palette.schemes[0].colors.find(c => c.role === 'accent').hex, 'bullets = the art palette accent')
r = await callAll({ body: { id: IDEA, palette: 'creative' } }); assert.equal(r.body.palette.creative, true); assert.match(r.body.palette.name, /bold/)
assert.throws(() => parseFlyerBody({ id: IDEA, palette: 'x' }) && (() => { throw new Error('ok') })(), /ok/); assert.equal(parseFlyerBody({ id: IDEA, palette: 'x' }).palette, 'auto')
r = await callAll({ body: { id: IDEA, text: 'overlay' } }); assert.match(okImage.last.prompt, /TWO matching palettes/, 'every mode gets the schemes')
// palette drift check: art in the scheme passes, a rainbow fails
const hslRgbHex = (h) => { const c = 0.55, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = 0.05; const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]; return [r + m, g + m, b + m].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('') }
const inScheme = await sharp({ create: { width: 300, height: 400, channels: 3, background: sw.bg.hex } }).composite([{ input: await sharp({ create: { width: 200, height: 160, channels: 3, background: sw.accent.hex } }).png().toBuffer(), top: 80, left: 50 }]).jpeg().toBuffer()
assert.equal((await paletteDrift(inScheme, sw)).drifted, false)
const rainbowSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">${['#00ff00', '#ff00ff', '#00aaff', '#ff3300', '#ffee00', '#8800ff'].map((c, i) => `<rect x="0" y="${i * 66}" width="300" height="66" fill="${c}"/>`).join('')}</svg>`
const rainbow = await sharp(Buffer.from(rainbowSvg)).jpeg().toBuffer()
const swGreen = pickScheme(sweater, { refs: [{ style: { palette: ['#C8102E'] } }] }, { run: 0 })
assert.ok((await paletteDrift(rainbow, swGreen)).off > 0.25, 'a rainbow is still measured as far off (warning only)')
// drift is now a WARNING only (round 5): off-scheme art is reported in the checks but never retried
prompts = []
{
  const rbow = await sharp(Buffer.from(rainbowSvg)).jpeg().toBuffer()
  r = await callAll({ body: { id: IDEA }, image: async (a) => { prompts.push(a.prompt); return { buf: rbow, model: a.model } } })
  assert.equal(r.status, 200); assert.notEqual(r.body.checks.retry_reason, 'palette', 'no palette retry (a glow retry may still happen for neon art)'); assert.ok(r.body.checks.palette_off > 0.1, 'drift still reported')
}
// ---- round 5: the timeout. One flyer must finish inside the 120 s function limit (105 s budget), at most ONE retry, only with > 45% left
{
  // at most one retry even when BOTH the spelling and the glow are bad (title first, then done)
  prompts = []; grokCalls = []
  r = await callAll({ body: { id: IDEA }, grok: grokSays('Soca Sunrice', 'Soca Sunrice'), image: async (a) => { prompts.push(a.prompt); return { buf: NEON, model: a.model } } })
  assert.equal(r.status, 200); assert.equal(prompts.length, 2, 'two image calls at most (1 + 1 retry)'); assert.equal(r.body.checks.retry_reason, 'title')
  // a retry that fails or times out keeps the first picture (no lost run)
  prompts = []
  r = await callAll({ body: { id: IDEA }, image: async (a) => { prompts.push(a.prompt); if (prompts.length > 1) throw new FlyerError('image_timeout', 'slow'); return { buf: NEON, model: a.model } } })
  assert.equal(r.status, 200); assert.equal(prompts.length, 2); assert.ok(r.body.url); assert.equal(r.body.saved, true)
  // a very slow first image (90 s of the 105 s budget) -> no retry, no read-back, and the flyer is still made and saved
  let clock = 1765000000000; prompts = []; grokCalls = []
  r = await callAll({ body: { id: IDEA }, now: () => clock, grok: grokSays('Soca Sunrice'), image: async (a) => { prompts.push(a.prompt); clock += 90000; return { buf: NEON, model: a.model } } })
  assert.equal(r.status, 200); assert.equal(prompts.length, 1, 'less than 45% of the budget left -> no retry'); assert.equal(grokCalls.length, 0, 'read-back skipped when time is short'); assert.equal(r.body.saved, true)
  assert.equal(r.body.timing.budget_ms, 105000); assert.ok(r.body.timing.image_ms >= 90000)
  // quick first image (10 s) with a bad title -> the one retry runs
  clock = 1765000000000; prompts = []
  r = await callAll({ body: { id: IDEA }, now: () => clock, grok: grokSays('Soca Sunrice', 'Soca Sunrise Fete'), image: async (a) => { prompts.push(a.prompt); clock += 10000; return { buf: png, model: a.model } } })
  assert.equal(prompts.length, 2); assert.equal(r.body.checks.retried, true)
  // each image call is capped (80 s) and never runs past the budget minus the 15 s margin
  clock = 1765000000000; const caps = []
  await callAll({ body: { id: IDEA }, now: () => clock, image: async (a) => { caps.push(a.timeoutMs); clock += 60000; return { buf: NEON, model: a.model } } })
  assert.ok(caps.every(c => c <= 80000)); assert.ok(caps[0] <= 80000 && caps[0] >= 60000, String(caps[0]))
  // fewer, smaller references: the canvas + at most 3 at 384 px (the idea has 3 refs; 'all' never sends more than 3 in party mode)
  r = await callAll({ body: { id: IDEA } }); assert.ok(okImage.last.images.length <= 4)
  // time reported
  assert.ok(Number.isFinite(r.body.timing.setup_ms) && Number.isFinite(r.body.timing.image_ms) && Number.isFinite(r.body.timing.total_ms))
}
assert.match(flyerErrorText({ status: 0, code: 'client_timeout' }), /may still finish and be saved/)
assert.match(flyerErrorText({ status: 504, code: 'error' }), /may still finish and be saved/)
assert.match(flyerErrorText({ status: 504, code: 'image_timeout' }), /Nothing was lost/)
assert.match(flyerErrorText({ status: 0, code: 'network' }), /may still have been saved/)
const vj = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')); assert.equal(vj.functions['api/admin/ideas.js'].maxDuration, 120)
// ---- round 5: art directions (several clearly different styles per idea, random, never the last two)
{
  assert.equal(DIRECTIONS.length, 8); assert.deepEqual(directionKeys(), ['minimal-editorial', 'swiss-geometric', 'riso-screenprint', 'duotone-silhouette', 'retro-70s-80s', 'cut-paper-collage', 'painterly-brush', 'black-one-colour'])
  for (const d of DIRECTIONS) { assert.ok(d.label && d.words.length > 60 && d.bg.length > 30, d.key); assert.ok(!/string lights|fairy|bells|baubles|confetti|snow|bokeh|lens flare/i.test(d.words + d.bg), `${d.key} stays calm`) }
  // avoids the last two, uses every direction over time, and a seeded rand is repeatable
  let avoid = [], seen = new Set(), last = null; let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < 60; i++) { const d = pickDirection(avoid, rnd); assert.ok(!avoid.slice(0, 2).includes(d.key), 'never repeats the last two'); seen.add(d.key); avoid = [d.key, ...avoid].slice(0, 2) }
  assert.equal(seen.size, 8, 'all directions get used')
  assert.equal(pickDirection(['swiss-geometric'], () => 0).key, 'minimal-editorial'); assert.equal(pickDirection(['minimal-editorial', 'swiss-geometric'], () => 0).key, 'riso-screenprint')
  assert.ok(DIRECTIONS.includes(pickDirection(directionKeys(), () => 0.5)), 'all excluded -> still picks one')
  // the prompt carries the chosen direction and its own background line; title, banned list and palette stay
  for (const d of DIRECTIONS) {
    const v = pickVariation(sweater, refStyle4, 2, { avoid: [], rand: () => directionKeys().indexOf(d.key) / 8 + 0.01 }); assert.equal(v.direction.key, d.key)
    const pr = buildPartyPrompt(sweater, refStyle4, { variation: v, refs: 2, canvas: true }).prompt
    assert.match(pr, new RegExp(`ART DIRECTION: ${d.label.replace(/[+/]/g, '.')}`)); assert.ok(pr.includes(d.words)); assert.ok(pr.includes(d.bg)); assert.match(pr, /BANNED: string lights/); assert.match(pr, /PALETTE A/); assert.match(pr, /Letter exactly this title/)
    assert.ok(pr.length < 7000, 'prompt stays inside the length cap')
  }
  // end to end: direction in the response, `avoid` is honoured and sanitised, no extra image call
  const dirs = []
  for (let i = 0; i < 6; i++) { r = await callAll({ body: { id: IDEA, avoid: dirs.slice(-2).reverse() } }); assert.equal(r.status, 200); assert.ok(r.body.direction.key && r.body.direction.label); assert.ok(!dirs.slice(-2).includes(r.body.direction.key)); assert.equal(r.body.variation.direction, r.body.direction.key); assert.ok(okImage.last.prompt.includes('ART DIRECTION: ' + r.body.direction.label)); dirs.push(r.body.direction.key) }
  assert.equal(parseFlyerBody({ id: IDEA, avoid: ['swiss-geometric', 'bogus', 5, 'x'.repeat(50)] }).avoid.join(), 'swiss-geometric'); assert.deepEqual(parseFlyerBody({ id: IDEA }).avoid, [])
  prompts = []
  r = await callAll({ body: { id: IDEA }, image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } }, grok: grokSays('Soca Sunrise Fete') }); assert.equal(prompts.length, 1, 'directions never add an image call')
  // other text modes are untouched (no direction)
  r = await callAll({ body: { id: IDEA, text: 'overlay' } }); assert.equal(r.body.direction, undefined)
  // browser memory of the last two directions
  const mem = new Map(); const store = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
  assert.deepEqual(recentDirections('i1', store), []); rememberDirection('i1', 'swiss-geometric', store); rememberDirection('i1', 'riso-screenprint', store); rememberDirection('i1', 'painterly-brush', store)
  assert.deepEqual(recentDirections('i1', store), ['painterly-brush', 'riso-screenprint']); assert.deepEqual(recentDirections('i2', store), []); assert.deepEqual(rememberDirection('i1', '<script>', store), [])
  assert.equal(directionLine({ label: 'Risograph screenprint' }), 'Style: Risograph screenprint'); assert.equal(directionLine({ label: 'Retro' }, { label: 'Script weekday accent' }), 'Style: Retro · Details: Script weekday accent'); assert.equal(directionLine(null), '')
}
// ---- round 6: labelled references, styled details, the house title style
{
  // per-image labels from the data we already have (+ read-only lineup / venue / date), graceful when missing
  const lab = refLabel(3, { title: 'Afro "Island" Ting', lineup: ['DJ A', 'DJ B'], venue: 'Club X, Detroit', date: '2025-12-20', typography: 'gold 3D glitter caps' })
  assert.match(lab, /^- Image 3: past flyer "Afro Island Ting"\. Its TITLE is the big lettering reading "Afro Island Ting" \(gold 3D glitter caps\): study how that title is drawn\. The smaller text \(lineup DJ A, DJ B; venue Club X, Detroit; date 2025-12-20\) is DETAILS: ignore its wording\.$/)
  assert.match(refLabel(2, { title: 'Only Title' }), /Anything smaller is DETAILS/); assert.match(refLabel(2, null), /Its biggest stylized lettering is the TITLE/); assert.match(refLabel(2, { photo: true }), /related photo/)
  assert.ok(refLabel(2, { title: 'T'.repeat(200), lineup: Array(9).fill('N'.repeat(80)), venue: 'V'.repeat(200) }).length <= 380)
  const rest = []
  const restFetch = async (u) => {
    u = String(u); if (!/\/rest\/v1\/(events|event_people)\?/.test(u)) return null; rest.push(u)
    const body = /event_people/.test(u) ? [{ event_id: REF, role: 'entertainer', person_id: 'p1', raw_name: 'DJ Traxtion', people: { name: 'DJ Traxtion' } }, { event_id: REF, role: 'promoter', raw_name: 'Promo Co', people: { name: 'Promo Co' } }]
      : [{ id: REF, event_date: '2025-12-20', venue_info: { name: 'Caribbean Chill and Grill', city: 'Detroit' } }]
    return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }
  }
  r = await callAll({ body: { id: IDEA }, extra: restFetch })
  assert.equal(r.status, 200); assert.ok(rest.length >= 2, 'read-only REST calls for the refs'); assert.ok(rest.every(u => !/\*|select=\*/.test(u) && u.includes('/rest/v1/')))
  const pr = okImage.last.prompt
  assert.match(pr, /Image 2: past flyer "Afro Island Ting"\. Its TITLE is the big lettering reading "Afro Island Ting" \(bold condensed caps\)/, 'first ref, with its typography note')
  assert.match(pr, /lineup DJ Traxtion; venue Caribbean Chill and Grill, Detroit; date 2025-12-20\) is DETAILS/); assert.ok(!pr.includes('Promo Co'), 'promoters are not part of the lineup')
  assert.match(pr, /Image 3: past flyer "Bashment"\. Its TITLE is the big lettering reading "Bashment" \(script\): study how that title is drawn\. Anything smaller is DETAILS/, 'a ref with no extra data still gets labelled')
  assert.ok(pr.length < 7000, 'prompt cap')
  // the label order follows the images actually sent (the lead ref rotates per run)
  const order = [...pr.matchAll(/Image \d: past flyer "([^"]+)"/g)].map(m => m[1]); assert.equal(order.length, 3); assert.deepEqual([...order].sort(), ['Afro Island Ting', 'Bashment', 'Plain Black'])
  // REST down or slow -> still works, titles only
  r = await callAll({ body: { id: IDEA }, extra: async (u) => (/\/rest\/v1\/(events|event_people)\?/.test(String(u)) ? { ok: false, status: 500, json: async () => null, text: async () => '' } : null) })
  assert.equal(r.status, 200); assert.match(okImage.last.prompt, /past flyer "[A-Za-z ]+"\. Its TITLE is the big lettering reading/)
  // overlay / other modes are unaffected (no label block, no REST)
  rest.length = 0; r = await callAll({ body: { id: IDEA, text: 'overlay' }, extra: restFetch }); assert.equal(rest.length, 0)

  // the house title style: about half of the runs, the rest still rotate
  assert.deepEqual(treatmentWeights(['mixed', 'glitter3d']), { mixed: 0.5, glitter3d: 0.5 }); assert.deepEqual(treatmentWeights(['mixed', 'glitter3d', 'chrome', 'brush']), { mixed: 0.5, glitter3d: 1 / 6, chrome: 1 / 6, brush: 1 / 6 })
  assert.deepEqual(treatmentWeights(['mixed']), { mixed: 1 }); assert.match(TITLE_TREATMENTS.mixed.words, /^the HOUSE TITLE STYLE of High Energy/); assert.match(TITLE_TREATMENTS.mixed.words, /gold-glitter/)
  let sd = 11; const rr = () => (sd = (sd * 48271) % 2147483647) / 2147483647
  const tally = {}; const pool4 = ['mixed', 'glitter3d', 'chrome', 'brush']
  for (let i = 0; i < 4000; i++) { const k = pickTreatment(pool4, rr); tally[k] = (tally[k] || 0) + 1 }
  assert.ok(tally.mixed / 4000 > 0.46 && tally.mixed / 4000 < 0.54, `mixed share ${tally.mixed / 4000}`); assert.ok(pool4.slice(1).every(k => tally[k] > 4000 * 0.12), 'other treatments still rotate')
  assert.match(buildPartyPrompt(sweater, refStyle4, { variation: { ...pickVariation(sweater, refStyle4, 0), treatment: 'mixed' } }).prompt, /Title treatment: the HOUSE TITLE STYLE of High Energy/)

  // details styles: weighted by direction, all palette-bound, all render
  for (const k of directionKeys()) { const w = detailWeights(k); assert.equal(Object.values(w).reduce((a, b) => a + b, 0), 100, k); assert.deepEqual(Object.keys(w).sort(), Object.keys(DETAIL_STYLES).sort(), k) }
  const share = (dk, key) => { let n = 0; let x = 5; const g = () => (x = (x * 48271) % 2147483647) / 2147483647; for (let i = 0; i < 3000; i++) if (pickDetailStyle(dk, g) === key) n++; return n / 3000 }
  assert.ok(share('minimal-editorial', 'plain') > 0.4 && share('minimal-editorial', 'plain') < 0.5); assert.ok(share('retro-70s-80s', 'plain') < 0.1); assert.ok(share('retro-70s-80s', 'banner') + share('retro-70s-80s', 'script') > 0.55)
  assert.ok(share('cut-paper-collage', 'banner') > 0.33); assert.equal(pickDetailStyle('unknown-direction', () => 0), 'plain'); assert.ok(Object.hasOwn(DETAIL_STYLES, pickDetailStyle(undefined)))
  const scN = pickScheme(sweater, refStyle4, { run: 1 }); const outs = {}
  const words6 = { date: 'Saturday, December 26', venue: 'Caribbean Chill and Grill, Detroit', lineup: ['High Energy Sound', 'DJ Traxtion', 'Mixology Sound'] }
  for (const k of Object.keys(DETAIL_STYLES)) { const o = await renderDetails(partyArt, words6, { scheme: scN, detail: k, seed: 3 }); assert.equal(o.detail, k); assert.equal(o.width, 864); outs[k] = o.jpg }
  const uniq = new Set(Object.values(outs).map(b => require_hash(b))); assert.equal(uniq.size, 5, 'each style looks different')
  assert.equal((await renderDetails(partyArt, words6, { scheme: scN, detail: 'bogus' })).detail, 'banner', 'unknown style -> banner')
  assert.equal((await renderDetails(partyArt, { date: 'December 26', venue: 'X' }, { scheme: scN, detail: 'script' })).detail, 'script', 'script without a weekday is fine')
  for (const k of Object.keys(DETAIL_STYLES)) assert.equal((await renderDetails(partyArt, {}, { scheme: scN, detail: k })).width, 864, 'nothing to set is fine')
  // end to end: the chosen style is in the response next to the direction, and the overlay used it
  for (let i = 0; i < 4; i++) { r = await callAll({ body: { id: IDEA } }); assert.ok(r.body.details_style.key in DETAIL_STYLES); assert.equal(r.body.details_style.label, DETAIL_STYLES[r.body.details_style.key]); assert.equal(r.body.overlay.style, r.body.details_style.key); assert.ok(r.body.direction.key) }
  r = await callAll({ body: { id: IDEA, text: 'overlay' } }); assert.equal(r.body.details_style, undefined)
}
// UI helpers
assert.deepEqual(paletteSwatches({ colors: [{ role: 'accent', name: 'gold', hex: '#f9ce1f' }, { role: 'x', hex: 'javascript:1' }] }), [{ role: 'accent', label: 'accent: gold #f9ce1f', hex: '#F9CE1F' }])
assert.equal(paletteTitle({ name: 'analogous' }), 'Palette: analogous'); assert.deepEqual(paletteSwatches(null), [])
assert.deepEqual(paletteGroups({ schemes: [{ label: 'Art', name: 'analogous', colors: [{ role: 'accent', name: 'gold', hex: '#f9ce1f' }] }, { label: 'Title and details', name: 'complementary', colors: [{ role: 'accent', hex: '#112233' }, { role: 'x', hex: 'red' }] }] }).map(g => [g.label, g.swatches.length]), [['Art', 1], ['Title and details', 1]])
assert.equal(paletteGroups({ colors: [{ role: 'accent', hex: '#112233' }] }).length, 1, 'round-4 shape still shows'); assert.deepEqual(paletteGroups(null), [])

// ---- UI error text
assert.match(flyerErrorText({ status: 429, code: 'rate_limited', retryAfter: 20 }), /20 s/)
assert.match(flyerErrorText({ status: 503, code: 'not_configured' }), /XAI_API_KEY/)
assert.match(flyerErrorText({ status: 503, code: 'storage_not_configured' }), /R2/)
assert.match(flyerErrorText({ status: 0, code: 'network' }), /Network/)
assert.match(flyerErrorText({ status: 400, code: 'validation', message: 'unknown style' }), /unknown style/)

// the real cause reaches the user: message + code + status, no key
const msgOf = async (r) => { try { await gen(r)({ prompt: 'P' }) } catch (e) { return e.message } return '' }
let m = await msgOf(resp(500, '{"error":"upstream exploded for Bearer xai-ABCDEFGH12345678"}'))
assert.match(m, /Image API 500: .*upstream exploded/); assert.ok(!/ABCDEFGH12345678/.test(m) && !/xai-ABC/.test(m), 'no key in the message')
m = await msgOf(resp(200, { data: [{ url: null, b64_json: null, respect_moderation: false }] })); assert.equal(await codeOf(resp(200, { data: [{ respect_moderation: false }] })), 'image_rejected')
m = await msgOf(resp(200, { data: [{ url: null, mime_type: 'image/jpeg' }] })); assert.match(m, /no image \(HTTP 200; fields: data; item: url,mime_type/)
m = await msgOf(resp(200, { error: { message: 'Quota exceeded' } })); assert.match(m, /Quota exceeded/)
m = await msgOf(Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } })); assert.match(m, /ENOTFOUND/)
r = await call({ image: async () => { throw new FlyerError('image_error', 'Image API 500: boom') } }); assert.equal(r.status, 502); assert.match(r.body.message, /Image API 500: boom/)
assert.equal(flyerErrorText({ status: 502, code: 'image_error', message: 'Image API 500: boom' }), 'The image generator had a problem. Image API 500: boom (image_error, HTTP 502)')
assert.match(flyerErrorText({ status: 502, code: 'storage_error', message: 'R2 PUT 403 AccessDenied' }), /could not be saved\. R2 PUT 403 AccessDenied \(storage_error, HTTP 502\)/)
assert.match(flyerErrorText({ status: 500, code: 'server_error', message: 'Something went wrong on the server: x' }), /server: x \(server_error, HTTP 500\)/)
assert.match(flyerErrorText({ status: 422, code: 'image_rejected', message: 'The image generator filtered this image' }), /filtered this image \(image_rejected, HTTP 422\)/)

assert.equal(refsNote(null), ''); assert.equal(refsNote({ mode: 'text', sent: 0, total: 0 }), '')
assert.equal(refsNote({ mode: 'images', sent: 3, total: 3 }), 'Made from 3 reference flyers as style tips.')
assert.equal(refsNote({ mode: 'images', sent: 3, total: 3, photos: 2, posters: 0 }), 'Made from 3 reference flyers as style tips + 2 related public photos.')
assert.equal(refsNote({ mode: 'images', sent: 0, total: 0, photos: 1, posters: 1 }), 'Made from 1 related public photo + 1 public poster as a style tip.')
assert.match(refsNote({ mode: 'images', sent: 1, total: 2, failed: 1 }), /1 reference flyer as style tips; 1 reference could not be loaded/)
assert.match(refsNote({ mode: 'text', sent: 0, total: 3, fallback: 'Image API 422: x' }), /did not accept the pictures/)
assert.match(refsNote({ mode: 'text', sent: 0, total: 3, failed: 3 }), /could not be loaded/)
assert.deepEqual(sourceCredits([{ role: 'photo', title: 'Crowd', creator: 'Jo', license: 'CC BY 2.0', url: 'https://www.flickr.com/photos/jo/1' }, { role: 'style poster', title: 'Gig', creator: 'Al', license: 'CC0', url: 'javascript:alert(1)' }]),
  [{ text: 'Photo: “Crowd” by Jo (CC BY 2.0)', url: 'https://www.flickr.com/photos/jo/1' }, { text: 'Style poster: “Gig” by Al (CC0)', url: '' }])
assert.deepEqual(FLYER_TEXT_MODES.map(m => m[0]), ['party', 'overlay', 'full', 'artwork']); assert.equal(DEFAULT_TEXT_MODE, 'party')

console.log('ideaFlyer tests ok')
