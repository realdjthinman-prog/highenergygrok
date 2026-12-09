import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  authorizeUrl, b64u, buildVisionRequest, captionScore, checkSignature, combineVerdict, csrfCookie, importEnv, importKey, keyBytes,
  normalizeFbPost, normalizeIgMedia, openToken, parseSignedRequest, parseVisionVerdict, readCookie, sealToken, signState, verifyState,
  webhookTargets, FB_SCOPES,
} from './socialImport.js'
import { isOwnUploadKey } from '../../src/lib/mediaKeys.js'

const SECRET = 's'.repeat(40)
const UID = '00000000-0000-4000-a000-000000000002'
const now = 1_800_000_000_000

// ── state + CSRF ──
{
  const st = signState({ userId: UID, provider: 'facebook', nonce: 'nonce123', now }, SECRET)
  assert.deepEqual(verifyState(st, { secret: SECRET, cookieNonce: 'nonce123', now: now + 1000 }), { ok: true, userId: UID, provider: 'facebook', nonce: 'nonce123' })
  assert.equal(verifyState(st, { secret: SECRET, cookieNonce: 'other', now }).code, 'csrf', 'cookie nonce must match')
  assert.equal(verifyState(st, { secret: SECRET, cookieNonce: '', now }).code, 'csrf', 'missing cookie fails')
  assert.equal(verifyState(st, { secret: SECRET, cookieNonce: 'nonce123', now: now + 11 * 60 * 1000 }).code, 'state_expired', '10 minute TTL')
  assert.equal(verifyState(st, { secret: 'x'.repeat(40), cookieNonce: 'nonce123', now }).code, 'bad_state', 'other secret')
  const [p, s] = st.split('.')
  const forged = b64u(JSON.stringify({ u: '00000000-0000-4000-a000-000000000009', p: 'facebook', n: 'nonce123', t: now }))
  assert.equal(verifyState(`${forged}.${s}`, { secret: SECRET, cookieNonce: 'nonce123', now }).code, 'bad_state', 'payload swap detected')
  assert.equal(verifyState(`${p}.${s}x`, { secret: SECRET, cookieNonce: 'nonce123', now }).code, 'bad_state')
  assert.equal(verifyState('garbage', { secret: SECRET, cookieNonce: 'n', now }).code, 'bad_state')
  assert.throws(() => signState({ userId: UID, provider: 'facebook', nonce: 'n' }, 'short'), /32 characters/)
  assert.equal(readCookie({ headers: { cookie: 'a=1; he_si_csrf=abc%2B; b=2' } }, 'he_si_csrf'), 'abc+')
  const c = csrfCookie('abc')
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Lax/); assert.match(c, /Path=\/api\/social-import/); assert.match(c, /Max-Age=600/)
  assert.match(csrfCookie(''), /Max-Age=0/)
}

// ── authorize URLs ──
{
  const cfg = importEnv({ META_APP_ID: '123', META_APP_SECRET: 'sec', META_IMPORT_STATE_SECRET: SECRET, META_IMPORT_TOKEN_KEY: 'ab'.repeat(32), META_GRAPH_VERSION: 'v27.0' })
  assert.equal(cfg.configured, true); assert.equal(cfg.enabled, false, 'dark by default'); assert.equal(cfg.dryRun, false)
  assert.equal(cfg.redirectUri, 'https://highenergy.app/api/social-import/callback')
  const u = new URL(authorizeUrl(cfg, { provider: 'facebook', state: 'S' }))
  assert.equal(u.origin + u.pathname, 'https://www.facebook.com/v27.0/dialog/oauth')
  assert.equal(u.searchParams.get('scope'), FB_SCOPES.join(',')); assert.equal(u.searchParams.get('state'), 'S'); assert.equal(u.searchParams.get('response_type'), 'code')
  const u2 = new URL(authorizeUrl({ ...cfg, configId: '999' }, { provider: 'facebook', state: 'S' }))
  assert.equal(u2.searchParams.get('config_id'), '999'); assert.equal(u2.searchParams.get('scope'), null, 'config_id replaces scope (Login for Business)')
  assert.equal(u.searchParams.get('auth_type'), 'rerequest', 'Facebook shows the Page selection again (as the original site)')
  assert.equal(u2.searchParams.get('auth_type'), 'rerequest', 'also with config_id')
  const u3 = new URL(authorizeUrl({ ...cfg, igAppId: '77' }, { provider: 'instagram', state: 'S' }))
  assert.equal(u3.origin + u3.pathname, 'https://www.instagram.com/oauth/authorize'); assert.equal(u3.searchParams.get('scope'), 'instagram_business_basic')
  const sep = importEnv({ META_APP_ID: '1', META_APP_SECRET: 'old', META_IMPORT_APP_ID: '2', META_IMPORT_APP_SECRET: 'new' })
  assert.equal(sep.appId, '2'); assert.equal(sep.appSecret, 'new')
  const bad = importEnv({ META_APP_ID: '1' })
  assert.deepEqual(bad.missing, ['META_IMPORT_APP_SECRET', 'META_IMPORT_STATE_SECRET', 'META_IMPORT_TOKEN_KEY'])
  assert.equal(importEnv({ META_IMPORT_ENABLED: '1', META_IMPORT_DRY_RUN: 'true' }).dryRun, true)
  assert.equal(importEnv({ META_IMPORT_RETURN_PATH: 'https://evil.example' }).returnPath, '/import', 'return path must be a local path')
  assert.equal(importEnv({ XAI_API_KEY: 'k' }).useVision, true); assert.equal(importEnv({ XAI_API_KEY: 'k', META_IMPORT_CLASSIFIER: 'heuristic' }).useVision, false)
}

// ── webhook signature ──
{
  const body = Buffer.from(JSON.stringify({ object: 'page', entry: [] }))
  const sig = 'sha256=' + createHmac('sha256', 'appsecret').update(body).digest('hex')
  assert.equal(checkSignature(body, sig, ['appsecret']), true)
  assert.equal(checkSignature(body, sig.toUpperCase().replace('SHA256=', 'sha256='), ['appsecret']), true, 'hex case-insensitive')
  assert.equal(checkSignature(body, sig, ['other', 'appsecret']), true, 'either secret (Meta app / Instagram app)')
  assert.equal(checkSignature(body, sig, ['other']), false)
  assert.equal(checkSignature(Buffer.concat([body, Buffer.from(' ')]), sig, ['appsecret']), false, 'body changed')
  assert.equal(checkSignature(body, 'sha1=' + 'a'.repeat(40), ['appsecret']), false, 'old sha1 header refused')
  assert.equal(checkSignature(body, '', ['appsecret']), false)
  assert.equal(checkSignature(body, sig, ['']), false, 'no secret, no pass')
  const t = webhookTargets({ object: 'page', entry: [
    { id: '111', changes: [{ field: 'feed', value: { item: 'photo', verb: 'add' } }] },
    { id: '222', changes: [{ field: 'feed', value: { item: 'comment', verb: 'add' } }] },
    { id: '333', changes: [{ field: 'feed', value: { item: 'post', verb: 'remove' } }] },
    { id: '111', changes: [{ field: 'feed', value: { item: 'status', verb: 'edited' } }] },
    { id: 'abc', changes: [{ field: 'feed', value: { item: 'post', verb: 'add' } }] }] })
  assert.deepEqual(t, { pages: ['111'], instagram: [] })
  assert.deepEqual(webhookTargets({ object: 'instagram', entry: [{ id: '178', changes: [{ field: 'mentions', value: {} }] }, { id: '179', changes: [{ field: 'comments' }] }] }), { pages: [], instagram: ['178'] })
  assert.deepEqual(webhookTargets(null), { pages: [], instagram: [] })
}

// ── signed_request ──
{
  const payload = b64u(JSON.stringify({ algorithm: 'HMAC-SHA256', issued_at: 1, user_id: 218471 }))
  const sr = `${b64u(createHmac('sha256', 'appsecret').update(payload).digest())}.${payload}`
  assert.equal(parseSignedRequest(sr, ['appsecret']).user_id, '218471')
  assert.equal(parseSignedRequest(sr, ['nope']), null)
  assert.equal(parseSignedRequest(sr.replace(/^./, c => (c === 'A' ? 'B' : 'A')), ['appsecret']), null)
  const p2 = b64u(JSON.stringify({ algorithm: 'none', user_id: 1 }))
  assert.equal(parseSignedRequest(`${b64u(createHmac('sha256', 'appsecret').update(p2).digest())}.${p2}`, ['appsecret']), null, 'algorithm must be HMAC-SHA256')
}

// ── token sealing ──
{
  const key = Buffer.alloc(32, 7).toString('base64')
  assert.ok(keyBytes(key)); assert.ok(keyBytes('ab'.repeat(32))); assert.equal(keyBytes('short'), null)
  const sealed = sealToken('EAAsecret-token', key)
  assert.match(sealed, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  assert.ok(!sealed.includes('EAA'), 'ciphertext does not contain the token')
  assert.notEqual(sealToken('EAAsecret-token', key), sealed, 'fresh IV each time')
  assert.equal(openToken(sealed, key), 'EAAsecret-token')
  assert.throws(() => openToken(sealed, Buffer.alloc(32, 8).toString('base64')), 'wrong key fails (GCM tag)')
  const parts = sealed.split('.'); parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('AA') ? 'BB' : 'AA')
  assert.throws(() => openToken(parts.join('.'), key), 'tampered ciphertext fails')
  assert.throws(() => sealToken('x', 'bad'), /32 bytes/)
}

// ── media normalisation ──
{
  const img = normalizeIgMedia({ id: '1789', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/a.jpg', permalink: 'https://www.instagram.com/p/X/', caption: 'Fri', timestamp: '2026-12-05T20:00:00+0000' })
  assert.deepEqual(img, { media_id: '1789', source: 'post', media_type: 'IMAGE', permalink: 'https://www.instagram.com/p/X/', caption: 'Fri', posted_at: '2026-12-05T20:00:00.000Z',
    images: [{ child_id: '1789', url: 'https://scontent.cdninstagram.com/a.jpg', media_type: 'IMAGE' }] })
  const car = normalizeIgMedia({ id: '1790', media_type: 'CAROUSEL_ALBUM', permalink: 'https://www.instagram.com/p/Y/', timestamp: '2026-12-05T20:00:00+0000',
    children: { data: [{ id: 'c1', media_type: 'IMAGE', media_url: 'https://x.cdninstagram.com/1.jpg' }, { id: 'c2', media_type: 'VIDEO', media_url: 'https://x/v.mp4', thumbnail_url: 'https://x.cdninstagram.com/t.jpg' }, { id: 'c3', media_type: 'VIDEO' }] } })
  assert.deepEqual(car.images.map(i => [i.child_id, i.url]), [['c1', 'https://x.cdninstagram.com/1.jpg'], ['c2', 'https://x.cdninstagram.com/t.jpg']], 'carousel children; video child -> thumbnail; no image -> skipped')
  const reel = normalizeIgMedia({ id: '1791', media_type: 'VIDEO', media_product_type: 'REELS', media_url: 'https://x/v.mp4', thumbnail_url: 'https://x.cdninstagram.com/t.jpg' })
  assert.equal(reel.media_type, 'REELS'); assert.equal(reel.images[0].url, 'https://x.cdninstagram.com/t.jpg')
  assert.equal(normalizeIgMedia({ id: '1792', media_type: 'VIDEO', media_url: 'https://x/v.mp4' }), null, 'copyrighted video without a thumbnail: nothing to import')
  assert.equal(normalizeIgMedia({ id: '1793', media_type: 'IMAGE', media_url: 'https://x/a.jpg' }, { source: 'story' }).source, 'story')
  assert.equal(normalizeIgMedia({ id: '../x', media_type: 'IMAGE', media_url: 'https://x/a.jpg' }), null, 'odd ids refused')
  const fb = normalizeFbPost({ id: '111_222', message: 'Sat', created_time: '2026-12-05T20:00:00+0000', permalink_url: 'https://www.facebook.com/111/posts/222',
    attachments: { data: [{ media_type: 'album', subattachments: { data: [{ media_type: 'photo', media: { image: { src: 'https://scontent.fbcdn.net/1.jpg' } }, target: { id: '9001' } }, { media_type: 'video', media: { image: { src: 'https://scontent.fbcdn.net/v.jpg' } } }] } }] } })
  assert.equal(fb.media_type, 'PHOTO'); assert.deepEqual(fb.images.map(i => i.child_id), ['9001'], 'album -> photos only')
  const plain = normalizeFbPost({ id: '111_223', full_picture: 'https://scontent.fbcdn.net/p.jpg' })
  assert.equal(plain.images[0].url, 'https://scontent.fbcdn.net/p.jpg')
  assert.equal(normalizeFbPost({ id: '111_224', message: 'text only' }), null)
  assert.equal(normalizeFbPost({ id: '111_225', attachments: { data: [{ media_type: 'share', media: { image: { src: 'https://x/l.jpg' } } }] } }), null, 'link shares skipped')
}

// ── classifier ──
{
  const f = captionScore('SATURDAY DEC 19 | doors 9pm | $20 tickets, link in bio | 21+ @djone @djtwo')
  assert.ok(f.score >= 0.8, `flyer caption scores high: ${JSON.stringify(f)}`)
  assert.ok(captionScore('Celebrating the life of Monica. Viewing Sun 12/6 4-7 PM, service Mon 12/7 11 AM').score >= 0.5, 'funeral program counts')
  const n = captionScore('Blessed to be here with family ❤️')
  assert.ok(n.score < 0.45, `plain caption low: ${JSON.stringify(n)}`)
  assert.deepEqual(captionScore(''), { score: 0.35, reasons: ['no caption'] })
  assert.deepEqual(parseVisionVerdict({ choices: [{ message: { content: '{"is_flyer":true,"confidence":0.92,"reason":"party flyer with date"}' } }] }), { is_flyer: true, confidence: 0.92, reason: 'party flyer with date' })
  assert.deepEqual(parseVisionVerdict('```json\n{"is_flyer": "no", "confidence": 85, "reason": "selfie"}\n```'), { is_flyer: false, confidence: 0.85, reason: 'selfie' })
  assert.equal(parseVisionVerdict({ choices: [{ message: { content: 'I think so' } }] }), null)
  assert.equal(parseVisionVerdict({ choices: [{ message: { content: '{"confidence":1}' } }] }), null, 'no verdict -> null')
  assert.equal(parseVisionVerdict(null), null)
  assert.equal(parseVisionVerdict({ choices: [{ message: { content: [{ type: 'text', text: '{"is_flyer":false,"confidence":"x"}' }] } }] }).confidence, 0.7, 'content parts + default confidence')
  const v = combineVerdict(n, { is_flyer: true, confidence: 0.9, reason: 'poster' })
  assert.equal(v.is_flyer, true); assert.equal(v.classify_method, 'vision'); assert.match(v.classify_reason, /^flyer: poster/)
  const v2 = combineVerdict(f, { is_flyer: false, confidence: 0.95, reason: 'photo' })
  assert.equal(v2.is_flyer, false, 'vision outweighs the caption')
  assert.deepEqual(combineVerdict(f, null).classify_method, 'heuristic')
  const req = buildVisionRequest({ imageUrl: 'https://pub-x.r2.dev/u/a.jpg', model: 'm' })
  assert.equal(req.messages[0].content[0].image_url.detail, 'low', 'cheap: low detail'); assert.equal(req.response_format.type, 'json_schema'); assert.equal(req.max_tokens, 120)
}

// ── storage key = the owner's own upload folder ──
{
  const k = importKey(UID, 'instagram', '17895695668004550', 0)
  assert.equal(k, `u/${UID}/social-ig-17895695668004550-0.jpg`); assert.ok(isOwnUploadKey(k, UID), 'publishable as the owner\'s flyer_url')
  assert.ok(isOwnUploadKey(importKey(UID, 'facebook_page', '111_222', 3), UID))
  const odd = importKey(UID, 'instagram', '../../x', 0)
  assert.ok(isOwnUploadKey(odd, UID) && !odd.slice(39).includes('/') && !odd.includes('..'), 'odd ids cannot escape the folder: ' + odd)
}
console.log('socialImport: all tests passed')
