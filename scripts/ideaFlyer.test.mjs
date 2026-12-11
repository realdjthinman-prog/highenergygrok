// Event ideas stage 3: proposed flyer (prompt builder, style picker values, image API errors, /api/admin/ideas?action=flyer).
// Run: node scripts/ideaFlyer.test.mjs
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { buildFlyerPrompt, flyerText, flyerDate, makeImageGen, flyerKey, FlyerError, imageModel } from '../api/_lib/ideaFlyer.js'
import handler, { parseFlyerBody } from '../api/admin/ideas.js'
import { styleOptions, defaultStyle, parseStyle, PRESET_KEYS } from '../src/lib/ideaFlyerStyles.js'
import { flyerErrorText } from '../src/lib/eventIdeas.js'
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
assert.deepEqual(styleOptions(idea).slice(0, 2).map(o => o.value), [`ref:${REF}`, `ref:${REF2}`])
assert.equal(styleOptions(idea).length, 2 + PRESET_KEYS.length)
assert.equal(defaultStyle(idea), `ref:${REF}`); assert.equal(defaultStyle({ style_refs: [] }), 'preset:vibrant')
assert.deepEqual(parseStyle(`ref:${REF.toUpperCase()}`), { ref: REF }); assert.deepEqual(parseStyle('preset:neon'), { preset: 'neon' })
assert.equal(parseStyle('preset:evil'), null); assert.equal(parseStyle('ref:123'), null); assert.equal(parseStyle(''), null)

// ---- body validation
assert.deepEqual(parseFlyerBody({ id: IDEA }), { id: IDEA, style: null, text: 'full', format: 'portrait' })
assert.deepEqual(parseFlyerBody({ id: IDEA.toUpperCase(), style: 'preset:retro', text: 'artwork', format: 'story' }), { id: IDEA, style: { preset: 'retro' }, text: 'artwork', format: 'story' })
for (const bad of [null, {}, { id: 'x' }, { id: IDEA, text: 'big' }, { id: IDEA, format: '4:5' }, { id: IDEA, style: 'preset:evil' }, { id: IDEA, style: 'https://x' }]) {
  assert.throws(() => parseFlyerBody(bad), (e) => e.status === 400 && e.code === 'validation', JSON.stringify(bad))
}

// ---- key: an own-upload path of the admin (served by /api/flyer, usable as a normal flyer_url later)
const k = flyerKey({ userId: ADMIN, title: 'Soca Sunrise Fête!', now: 1, rand: 'abcd' })
assert.equal(k, `u/${ADMIN}/1-abcd-idea-flyer-soca-sunrise-fete.jpg`); assert.ok(isOwnUploadKey(k, ADMIN))
assert.equal(imageModel({}), 'grok-imagine-image-2.0'); assert.equal(imageModel({ XAI_IMAGE_MODEL: 'grok-imagine-image' }), 'grok-imagine-image')

// ---- image API call + error mapping
const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#e11d48' } }).png().toBuffer()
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

// success before the SQL: default style = first reference (fallback style subset), stored in R2, saved: false
r = await call()
assert.equal(r.status, 200, JSON.stringify(r.body))
assert.equal(r.body.saved, false); assert.equal(r.body.style, `ref:${REF}`); assert.equal(r.body.format, 'portrait'); assert.equal(r.body.text, 'full')
assert.equal(r.body.model, 'grok-imagine-image-2.0'); assert.equal(r.body.width, 30); assert.equal(r.body.height, 40)
assert.match(r.body.key, new RegExp(`^u/${ADMIN}/1765000000000-[0-9a-f]{16}-idea-flyer-soca-sunrise-fete\\.jpg$`))
assert.equal(r.body.url, `https://pub-0123456789abcdef0123456789abcdef.r2.dev/${r.body.key}`)
assert.equal(r.r2.puts.length, 1); assert.equal(r.r2.puts[0].o.contentType, 'image/jpeg')
assert.match(okImage.last.prompt, /#123456/, 'fallback style subset from admin_event_idea_source'); assert.equal(okImage.last.aspect_ratio, '3:4')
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

console.log('ideaFlyer tests ok')
