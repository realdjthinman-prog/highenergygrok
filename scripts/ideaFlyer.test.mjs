// Event ideas stage 3: proposed flyer (prompt builder, style picker values, image API errors, /api/admin/ideas?action=flyer).
// Run: node scripts/ideaFlyer.test.mjs
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { buildFlyerPrompt, flyerText, flyerDate, makeImageGen, flyerKey, FlyerError, imageModel, mergeStyles, loadRefImages, refHosts } from '../api/_lib/ideaFlyer.js'
import handler, { parseFlyerBody } from '../api/admin/ideas.js'
import { pickVariation, treatmentPool, themeImagery, buildPartyPrompt, titleMatches, editDistance, TITLE_TREATMENTS } from '../api/_lib/ideaFlyer.js'
import { renderDetails, DETAIL_VARIANTS } from '../api/_lib/flyerDetails.js'
import { pickScheme, paletteLines, paletteDrift, HARMONIES, hueGap, rgbToHsl } from '../api/_lib/flyerPalette.js'
const hueOf = (hex) => { const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; if (!d) return 0; const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (h * 60 + 360) % 360 }
import { styleOptions, defaultStyle, parseStyle, PRESET_KEYS, FLYER_TEXT_MODES, DEFAULT_TEXT_MODE } from '../src/lib/ideaFlyerStyles.js'
import { flyerErrorText, refsNote, sourceCredits, paletteSwatches, paletteTitle } from '../src/lib/eventIdeas.js'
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
assert.deepEqual(parseFlyerBody({ id: IDEA }), { id: IDEA, style: null, text: 'party', format: 'portrait', note: '', photos: false, palette: 'auto' })
assert.deepEqual(parseFlyerBody({ id: IDEA.toUpperCase(), style: 'preset:retro', text: 'artwork', format: 'story' }), { id: IDEA, style: { preset: 'retro' }, text: 'artwork', format: 'story', note: '', photos: false, palette: 'auto' })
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
r = await callAll({ now: () => (t += 9000), image: async (a) => { prompts.push(a.prompt); return { buf: NEON, model: a.model } } })
assert.equal(r.status, 200); assert.equal(prompts.length, 1); assert.equal(r.body.checks.glowy, true); assert.equal(r.body.checks.retried, false)
// a broken lettering step keeps the art and reports it (no lost run)
r = await callAll({ image: async (a) => ({ buf: Buffer.from(await sharp({ create: { width: 2, height: 2, channels: 3, background: '#222' } }).jpeg().toBuffer()), model: a.model }) })
assert.equal(r.status, 200); assert.ok(r.body.overlay?.layout || r.body.overlay?.error)
// the image timeout follows the remaining budget
assert.ok(okImage.last.timeoutMs <= 42000)

// ---- round 3: "Party title" (default): AI letters the title only, our fonts set the details; canvas first; variation; spelling guard
r = await callAll({ body: { id: IDEA } })
assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.text, 'party')
assert.deepEqual(r.body.refs, { mode: 'images', sent: 3, total: 3, photos: 0, posters: 0, canvas: true })
assert.equal(okImage.last.images.length, 4, 'blank canvas + 3 references (5 max)')
const dims = await Promise.all(okImage.last.images.map(d => sharp(Buffer.from(d.split(',')[1], 'base64')).metadata().then(m => `${m.width}x${m.height}`)))
assert.equal(dims[0], '864x1152', 'image 1 is the blank canvas at the flyer shape'); assert.ok(dims.slice(1).every(d => d.startsWith('512x')), 'references shrunk to a mood board')
const pp = okImage.last.prompt
assert.match(pp, /Image 1: an EMPTY dark canvas/); assert.match(pp, /Images 2–4: past High Energy flyers, a MOOD BOARD only/); assert.match(pp, /Do NOT keep or reproduce their composition, layout, objects, characters/)
assert.match(pp, /Letter exactly this title, spelled letter for letter: "Soca Sunrise Fete"/); assert.match(pp, /NO OTHER TEXT anywhere/); assert.match(pp, /LOWER 30%/)
assert.ok(!/February|Club Caribbean|High Energy Sound|DJ Cecilia/.test(pp), 'details never go to the image model in party mode')
assert.match(pp, /ENERGY WITHOUT CLUTTER/); assert.match(pp, /No floating clip-art props/)
assert.ok(Object.keys(TITLE_TREATMENTS).includes(r.body.variation.treatment)); assert.equal(r.body.variation.run, 0)
assert.ok(DETAIL_VARIANTS.includes(r.body.overlay.details), JSON.stringify(r.body.overlay)); assert.equal(r.body.checks.title, null, 'no grok key in this call: guard skipped')
// every Regenerate changes every dimension; treatments follow the references
const sweater = { id: IDEA, title: 'Sexy vs Ugly Sweater Partay', themes: ['dancehall', 'holiday'], vibe: ['christmas'] }
const glitterRefs = { refs: [{ ref: REF, title: 'Bash', style: { palette: ['#C8102E', '#FFD700', '#111111'], typography: '3D glitter headline with brush script' } }] }
const v0 = pickVariation(sweater, glitterRefs, 0), v1 = pickVariation(sweater, glitterRefs, 1)
for (const k of ['treatment', 'focal', 'camera', 'zone', 'lead']) assert.notEqual(v0[k], v1[k], k)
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
r = await callAll({ body: { id: IDEA }, now: () => (t += 6000), grok: grokSays('Soca Sunrice'), image: async (a) => { prompts.push(a.prompt); return { buf: png, model: a.model } } })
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
assert.equal(sw.colors.length, 6); assert.deepEqual(sw.colors.map(c => c.role), ['background', 'support 1', 'support 2', 'accent', 'light neutral', 'dark neutral'])
assert.ok(sw.colors.every(c => /^#[0-9A-F]{6}$/.test(c.hex))); assert.ok(HARMONIES.includes(sw.harmony))
assert.ok(rgbToHsl(sw.bg.rgb).l < 0.2, 'dominant background is deep'); assert.ok(rgbToHsl(sw.accent.rgb).l > 0.5, 'accent is bright')
assert.deepEqual(pickScheme(sweater, refStyle4, { run: 0 }).colors, sw.colors, 'deterministic per idea + run')
const runs = Array.from({ length: 8 }, (_, i) => pickScheme(sweater, refStyle4, { run: i }))
assert.ok(new Set(runs.map(x => x.bg.hex)).size >= 4, 'Regenerate changes the scheme'); assert.ok(runs.some(x => x.creative) && runs.some(x => !x.creative), 'about 1 in 4 runs is bold')
for (const x of runs) { for (const c of [x.bg, ...x.support, x.accent]) { const h = rgbToHsl(c.rgb).h; assert.ok(!(h >= 55 && h < 110), `no olive/acid yellow-green: ${c.hex}`) } }
assert.equal(pickScheme(sweater, refStyle4, { run: 0, creative: true }).creative, true)
assert.ok(hueGap(rgbToHsl(pickScheme(sweater, refStyle4, { run: 3, creative: true }).bg.rgb).h, 350) > 0)
assert.ok(pickScheme(sweater, { preset: 'vibrant' }, { run: 1 }).colors.length === 6, 'presets get a scheme from the theme')
const pl = paletteLines(sw).join('\n')
assert.match(pl, /use ONLY these colours/); for (const c of [sw.bg, sw.accent, ...sw.support]) assert.ok(pl.includes(c.hex))
// the prompt carries the scheme, the calm-background rules, and no outside colours from the refs
const p4 = buildPartyPrompt(sweater, refStyle4, { variation: pickVariation(sweater, refStyle4, 0), refs: 2, canvas: true }).prompt
assert.match(p4, /minimal, editorial, poster-like/); assert.match(p4, /Less is more/); assert.match(p4, /BANNED: string lights, fairy lights, bulbs, bells, baubles/)
assert.match(p4, /stage beams or light rays crossing the frame/); assert.match(p4, /The ONE focal subject/); assert.match(p4, /NOT their colours/)
assert.ok(!/Colour palette: #C8102E/.test(p4), 'the refs\' own palette line is replaced by the scheme'); assert.match(p4, /COLOUR SCHEME/)
assert.ok(!/string lights, a decorated tree|ornaments hanging|stage light, spotlights/.test(p4))
assert.ok(themeImagery(sweater).every(t => !/lights|ornament|bell/i.test(t.replace(/\(.*?\)/g, ''))), 'theme props are calm')
// end to end: palette in the response + prompt, creative switch, details use the scheme (not sampled colours)
r = await callAll({ body: { id: IDEA } })
assert.equal(r.status, 200); assert.equal(r.body.palette.colors.length, 6); assert.ok(okImage.last.prompt.includes(r.body.palette.colors[0].hex)); assert.match(okImage.last.prompt, /use ONLY these colours/)
assert.equal(r.body.overlay.colors.main.toUpperCase(), r.body.palette.colors.find(c => c.role === 'accent').hex, 'date bar = accent hex')
r = await callAll({ body: { id: IDEA, palette: 'creative' } }); assert.equal(r.body.palette.creative, true); assert.match(r.body.palette.name, /bold/)
assert.throws(() => parseFlyerBody({ id: IDEA, palette: 'x' }) && (() => { throw new Error('ok') })(), /ok/); assert.equal(parseFlyerBody({ id: IDEA, palette: 'x' }).palette, 'auto')
r = await callAll({ body: { id: IDEA, text: 'overlay' } }); assert.match(okImage.last.prompt, /COLOUR SCHEME/, 'every mode gets the scheme')
// palette drift check: art in the scheme passes, a rainbow fails
const hslRgbHex = (h) => { const c = 0.55, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = 0.05; const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]; return [r + m, g + m, b + m].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('') }
const inScheme = await sharp({ create: { width: 300, height: 400, channels: 3, background: sw.bg.hex } }).composite([{ input: await sharp({ create: { width: 200, height: 160, channels: 3, background: sw.accent.hex } }).png().toBuffer(), top: 80, left: 50 }]).jpeg().toBuffer()
assert.equal((await paletteDrift(inScheme, sw)).drifted, false)
const rainbowSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400">${['#00ff00', '#ff00ff', '#00aaff', '#ff3300', '#ffee00', '#8800ff'].map((c, i) => `<rect x="0" y="${i * 66}" width="300" height="66" fill="${c}"/>`).join('')}</svg>`
const rainbow = await sharp(Buffer.from(rainbowSvg)).jpeg().toBuffer()
const swGreen = pickScheme(sweater, { refs: [{ style: { palette: ['#C8102E'] } }] }, { run: 0 })
assert.equal((await paletteDrift(rainbow, swGreen)).drifted, true)
// drift -> one retry with the palette line, kept only when it improves
prompts = []
// the first result is built from hues far from the scheme the prompt names; the retry result sits inside it
r = await callAll({ body: { id: IDEA }, image: async (a) => {
  prompts.push(a.prompt)
  const hexes = [...a.prompt.split('COLOUR SCHEME')[1].matchAll(/#([0-9A-F]{6})/g)].map(m => '#' + m[1]).slice(0, 4)
  const hs = hexes.map(h => rgbToHsl([1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)))).filter(c => c.s > 0.25).map(c => c.h)
  const far = [0, 60, 120, 180, 240, 300].map(h => ({ h, gap: Math.min(...hs.map(x => hueGap(h, x))) })).sort((x, y) => y.gap - x.gap)[0].h
  const offHex = '#' + hslRgbHex(far)
  const buf = prompts.length === 1 ? await sharp({ create: { width: 300, height: 400, channels: 3, background: offHex } }).jpeg().toBuffer() : inScheme
  return { buf, model: a.model }
} })
assert.equal(prompts.length, 2); assert.match(prompts[1], /RETRY: the previous attempt used colours outside the scheme/); assert.equal(r.body.checks.retry_reason, 'palette')
// UI helpers
assert.deepEqual(paletteSwatches({ colors: [{ role: 'accent', name: 'gold', hex: '#f9ce1f' }, { role: 'x', hex: 'javascript:1' }] }), [{ role: 'accent', label: 'accent: gold #f9ce1f', hex: '#F9CE1F' }])
assert.equal(paletteTitle({ name: 'analogous' }), 'Palette: analogous'); assert.deepEqual(paletteSwatches(null), [])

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
