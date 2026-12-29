// Admin posting targets: target resolution, token selection, scope checks, outcome summary (pure, no network).
import assert from 'node:assert/strict'
import { missingPostScopes, platformOf, resolveTargets, summarize, targetProblem, tokenFor, POST_SCOPES, POSTING_REQUEST_SCOPES } from './socialTargets.js'
import { FB_SCOPES, POSTING_SCOPES, authorizeUrl, importEnv, openToken, sealToken, signState, verifyState } from './socialImport.js'

const KEY = Buffer.alloc(32, 7).toString('base64')
const FULL_FB = ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_manage_metadata', 'instagram_basic', 'instagram_content_publish', 'business_management']
const READ_ONLY = ['pages_show_list', 'business_management', 'instagram_basic', 'pages_read_engagement', 'pages_manage_metadata', 'public_profile'] // what prod has today
const row = (o = {}) => ({ connection_id: 'c1', platform: 'facebook_page', auth_kind: 'facebook_login', account_id: '932000630007914', display_name: 'Brand Page',
  status: 'active', scopes: FULL_FB, token_ciphertext: sealToken('EAAPAGEONE1234567890abcdefghij', KEY), token_kind: 'page', enabled: true, owner_is_admin: true, ...o })
const ENV_META = { configured: true, pageId: '111', igId: '222', token: 'EAAENVTOKEN1234567890abcdefghij', dryRun: false, missing: [] }
const NO_META = { configured: false, pageId: '', igId: '', token: '', dryRun: false, missing: ['META_PAGE_ID'] }

// ── scopes ──
assert.equal(platformOf('facebook_page'), 'facebook'); assert.equal(platformOf('instagram'), 'instagram'); assert.equal(platformOf('x'), null)
assert.deepEqual(missingPostScopes({ platform: 'facebook_page', scopes: READ_ONLY }), ['pages_manage_posts'], 'today\'s read-only Page lacks pages_manage_posts')
assert.deepEqual(missingPostScopes({ platform: 'instagram', scopes: READ_ONLY }), ['instagram_content_publish'])
assert.deepEqual(missingPostScopes({ platform: 'instagram', scopes: FULL_FB }), [])
assert.deepEqual(missingPostScopes({ platform: 'instagram' }), POST_SCOPES.instagram)
assert.deepEqual(POSTING_REQUEST_SCOPES, POSTING_SCOPES, 'connect asks for what posting checks')
assert.ok(POSTING_REQUEST_SCOPES.includes('instagram_manage_insights'))
assert.ok(!POST_SCOPES.instagram.includes('instagram_manage_insights'), 'lookup permission is not required to post')
for (const s of [...POST_SCOPES.facebook_page, ...POST_SCOPES.instagram]) assert.ok([...FB_SCOPES, ...POSTING_SCOPES].includes(s), `the posting connect asks for ${s}`)

// ── problems ──
assert.equal(targetProblem(row()), null)
assert.equal(targetProblem(row({ scopes: READ_ONLY })).code, 'reconnect_for_posting')
assert.match(targetProblem(row({ scopes: READ_ONLY })).message, /Reconnect with posting permission/)
assert.deepEqual(targetProblem(row({ scopes: READ_ONLY })).missing, ['pages_manage_posts'])
assert.equal(targetProblem(row({ status: 'reauth_needed' })).code, 'reconnect')
assert.equal(targetProblem(row({ token_ciphertext: null })).code, 'reconnect')
assert.equal(targetProblem(row({ token_expires_at: '2020-01-01T00:00:00Z' })).code, 'reconnect')
assert.equal(targetProblem(row({ token_expires_at: '2999-01-01T00:00:00Z' })), null)
assert.equal(targetProblem(row({ auth_kind: 'instagram_login', platform: 'instagram' })).code, 'unsupported')
assert.equal(targetProblem(row({ owner_is_admin: false })).code, 'not_allowed')
assert.equal(targetProblem(null).code, 'not_found')
assert.match(targetProblem(row({ platform: 'instagram', username: 'brand', scopes: READ_ONLY })).message, /^@brand /)

// ── resolution order: picked accounts > env > dry run > nothing ──
{
  const rows = [row(), row({ connection_id: 'c2', account_id: '333', display_name: 'Second' }), row({ connection_id: 'c3', platform: 'instagram', account_id: '444' }),
                row({ connection_id: 'c1' }), row({ connection_id: 'c4', enabled: false, account_id: '555' })]
  const fb = resolveTargets('facebook', rows, ENV_META)
  assert.equal(fb.source, 'connections', 'picked accounts win over the env ids')
  assert.deepEqual(fb.targets.map(t => t.account_id), ['932000630007914', '333'], 'facebook only, de-duplicated, disabled skipped')
  assert.ok(fb.targets.every(t => t.problem === null && t.token_ciphertext.startsWith('v1.')))
  const ig = resolveTargets('instagram', rows, NO_META)
  assert.deepEqual(ig.targets.map(t => t.connection_id), ['c3'])
  const bad = resolveTargets('facebook', [row({ scopes: READ_ONLY })], ENV_META)
  assert.equal(bad.source, 'connections', 'a picked account that needs reconnecting is NOT silently replaced by the env Page')
  assert.equal(bad.targets[0].problem.code, 'reconnect_for_posting')
}
assert.deepEqual(resolveTargets('facebook', null, ENV_META).targets.map(t => [t.source, t.account_id]), [['env', '111']], 'RPC not deployed -> env')
assert.deepEqual(resolveTargets('instagram', [], ENV_META).targets.map(t => [t.source, t.account_id]), [['env', '222']])
assert.deepEqual(resolveTargets('instagram', [row()], ENV_META).targets.map(t => t.source), ['env'], 'a facebook target does not count for instagram')
assert.equal(resolveTargets('facebook', [], { ...ENV_META, pageId: '' }).source, 'none', 'env needs the id for this platform')
assert.deepEqual(resolveTargets('facebook', [], { ...NO_META, dryRun: true }).targets.map(t => [t.source, t.account_id]), [['dry', 'DRY_PAGE']])
{
  const none = resolveTargets('instagram', [], NO_META)
  assert.equal(none.source, 'none'); assert.equal(none.error.code, 'meta_not_configured'); assert.match(none.error.message, /Admin → Posting accounts/)
}
assert.throws(() => resolveTargets('tiktok', [], ENV_META))

// ── token selection: each picked account uses its own stored Page token; env uses the env token ──
{
  const t2 = row({ connection_id: 'c2', token_ciphertext: sealToken('EAAPAGETWO1234567890abcdefghij', KEY) })
  const [a, b] = resolveTargets('facebook', [row(), t2], NO_META).targets
  assert.equal(tokenFor(a, { meta: NO_META, tokenKey: KEY, openToken }), 'EAAPAGEONE1234567890abcdefghij')
  assert.equal(tokenFor(b, { meta: NO_META, tokenKey: KEY, openToken }), 'EAAPAGETWO1234567890abcdefghij')
  assert.ok(!JSON.stringify(a).includes('EAAPAGE'), 'targets carry only ciphertext')
  const [e] = resolveTargets('facebook', [], ENV_META).targets
  assert.equal(tokenFor(e, { meta: ENV_META, tokenKey: KEY, openToken }), ENV_META.token)
  assert.throws(() => tokenFor(a, { meta: NO_META, tokenKey: '', openToken }), (x) => x.code === 'meta_not_configured')
  assert.throws(() => tokenFor(a, { meta: NO_META, tokenKey: Buffer.alloc(32, 9).toString('base64'), openToken }), (x) => x.code === 'reconnect' && !String(x.message).includes('EAA'))
}

// ── summary ──
assert.deepEqual(summarize([{ label: 'A', status: 'posted', external_id: '1', permalink: 'p1' }, { label: 'B', status: 'skipped', external_id: '2' }]), { ok: true, external_id: '1', permalink: 'p1' })
assert.deepEqual(summarize([{ label: 'A', status: 'skipped', external_id: '2', permalink: 'p2' }]), { ok: true, external_id: '2', permalink: 'p2' })
{
  const s = summarize([{ label: 'A', status: 'posted', external_id: '1' }, { label: 'B', status: 'failed', code: 'reconnect_for_posting', error: 'B is missing posting permission' }])
  assert.equal(s.ok, false); assert.equal(s.code, 'reconnect_for_posting'); assert.equal(s.rateLimitedOnly, false)
  assert.match(s.error, /^reconnect_for_posting: B: B is missing posting permission \(posted to A; posting again only retries the failed account\)$/)
  assert.equal(summarize([{ label: 'A', status: 'failed', code: 'meta_rate_limited', error: 'x' }]).rateLimitedOnly, true)
  assert.equal(summarize([]).ok, false)
}

// ── the posting connect: publish scopes, admin purpose carried in the signed state ──
{
  const cfg = importEnv({ META_APP_ID: '123', META_IMPORT_STATE_SECRET: 's'.repeat(40) })
  const plain = new URL(authorizeUrl(cfg, { provider: 'facebook', state: 'st' }))
  assert.ok(!plain.searchParams.get('scope').includes('pages_manage_posts'), 'import connect stays read-only')
  const post = new URL(authorizeUrl(cfg, { provider: 'facebook', state: 'st', purpose: 'posting' }))
  assert.deepEqual(post.searchParams.get('scope').split(','), [...FB_SCOPES, ...POSTING_SCOPES]); assert.equal(post.searchParams.get('auth_type'), 'rerequest')
  const lfb = importEnv({ META_APP_ID: '123', META_IMPORT_CONFIG_ID: 'cfg-import', META_POSTING_CONFIG_ID: 'cfg-post' })
  assert.equal(new URL(authorizeUrl(lfb, { provider: 'facebook', state: 's', purpose: 'posting' })).searchParams.get('config_id'), 'cfg-post')
  assert.equal(new URL(authorizeUrl(lfb, { provider: 'facebook', state: 's' })).searchParams.get('config_id'), 'cfg-import')
  const secret = 's'.repeat(40), now = Date.now(), UID = '00000000-0000-4000-a000-000000000002'
  const st = signState({ userId: UID, provider: 'facebook', nonce: 'n', now, purpose: 'posting' }, secret)
  assert.deepEqual(verifyState(st, { secret, cookieNonce: 'n', now }), { ok: true, userId: UID, provider: 'facebook', nonce: 'n', purpose: 'posting' })
  assert.deepEqual(verifyState(signState({ userId: UID, provider: 'facebook', nonce: 'n', now }, secret), { secret, cookieNonce: 'n', now }), { ok: true, userId: UID, provider: 'facebook', nonce: 'n' })
}
console.log('socialTargets: all tests passed')
