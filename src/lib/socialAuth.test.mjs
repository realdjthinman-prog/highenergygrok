import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { safeNext, authRedirectUrl } from './authCore.js'
import * as S from './socialAuth.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')

// ---- which providers show: only those the settings call says are on ----
const ext = (o) => ({ external: { email: true, anonymous_users: false, ...o } })
assert.deepEqual(S.enabledProviders(ext({})), [])
assert.deepEqual(S.enabledProviders(null), [])
assert.deepEqual(S.enabledProviders({}), [])
assert.deepEqual(S.enabledProviders({ external: 'nope' }), [])
assert.deepEqual(S.enabledProviders(ext({ google: 'true', apple: 1 })), [], 'only an explicit true counts')
assert.deepEqual(S.enabledProviders(ext({ google: true, facebook: true, apple: true, x: true })).map(p => [p.key, p.id]),
  [['google', 'google'], ['facebook', 'facebook'], ['apple', 'apple'], ['x', 'x']])
assert.deepEqual(S.enabledProviders(ext({ twitter: true })).map(p => [p.key, p.id]), [['x', 'twitter']], 'legacy twitter id when only it is on')
assert.deepEqual(S.enabledProviders(ext({ twitter: true, x: true })).map(p => p.id), ['x'], 'x (OAuth 2.0) wins when both are on')
assert.equal(S.enabledProviders(ext({ facebook: true }))[0].scopes, 'email public_profile', 'Facebook asks for email + public_profile only')
assert.equal(S.enabledProviders(ext({ google: true }))[0].scopes, undefined)
assert.deepEqual(S.enabledProviders(ext({ github: true, discord: true })), [], 'providers we have no button for stay hidden')
assert.deepEqual(S.SOCIAL_PROVIDERS.map(p => p.label), ['Continue with Google', 'Continue with Facebook', 'Continue with Apple', 'Continue with X'])

// ---- Meta visitor detection ----
assert.equal(S.isMetaVisit({ search: '?fbclid=IwAR123' }), true)
assert.equal(S.isMetaVisit({ search: '?fbclid=' }), false)
for (const u of ['facebook', 'instagram', 'fb', 'ig', 'meta', 'Facebook', 'IG']) assert.equal(S.isMetaVisit({ search: '?utm_source=' + u }), true, u)
assert.equal(S.isMetaVisit({ search: '?utm_source=newsletter' }), false)
assert.equal(S.isMetaVisit({ search: '?utm_source=tiktok' }), false)
for (const r of ['https://www.facebook.com/', 'https://l.facebook.com/l.php?u=x', 'https://lm.facebook.com/l.php', 'https://m.facebook.com/', 'https://instagram.com/', 'https://l.instagram.com/?u=x', 'https://www.instagram.com/p/abc']) assert.equal(S.isMetaVisit({ referrer: r }), true, r)
for (const r of ['', 'not a url', 'https://notfacebook.com/', 'https://facebook.com.evil.example/', 'https://google.com/', 'https://highenergy.app/']) assert.equal(S.isMetaVisit({ referrer: r }), false, r)
assert.equal(S.isMetaVisit({ userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit [FBAN/FBIOS;FBAV/450.0]' }), true)
assert.equal(S.isMetaVisit({ userAgent: 'Mozilla/5.0 (iPhone) Instagram 300.0 (iPhone14,2)' }), true)
assert.equal(S.isMetaVisit({ userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120 Safari/537' }), false)
assert.equal(S.isMetaVisit(), false)

// the signal survives navigation (sessionStorage) and is never cleared by a later visit without it
const mem = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) } }
const st = mem()
assert.equal(S.cameFromMeta(st), false)
assert.equal(S.captureMetaVisit({ search: '', referrer: 'https://google.com/', storage: st }), false)
assert.equal(S.cameFromMeta(st), false)
assert.equal(S.captureMetaVisit({ search: '?fbclid=x', referrer: '', storage: st }), true)
assert.equal(S.cameFromMeta(st), true)
S.captureMetaVisit({ search: '', referrer: '', storage: st })
assert.equal(S.cameFromMeta(st), true, 'a later page load without the signal keeps it')
assert.equal(S.cameFromMeta({ getItem() { throw new Error('blocked') } }), false)
assert.doesNotThrow(() => S.captureMetaVisit({ search: '?fbclid=x', storage: { setItem() { throw new Error('blocked') } } }))

// ---- order ----
const all = S.enabledProviders(ext({ google: true, facebook: true, apple: true, x: true }))
assert.deepEqual(S.orderProviders(all).map(p => p.key), ['google', 'facebook', 'apple', 'x'])
assert.deepEqual(S.orderProviders(all, { meta: true }).map(p => p.key), ['facebook', 'google', 'apple', 'x'], 'Facebook first for Meta visitors, the rest keep their order')
assert.deepEqual(S.orderProviders(S.enabledProviders(ext({ google: true, apple: true })), { meta: true }).map(p => p.key), ['google', 'apple'], 'no Facebook, no reorder')
assert.deepEqual(S.orderProviders([], { meta: true }), [])
const fbIab = 'Mozilla/5.0 (iPhone) [FBAN/FBIOS;FBAV/450.0]'
assert.deepEqual(S.orderProviders(all, { meta: true, userAgent: fbIab }).map(p => p.key), ['facebook', 'apple', 'x'], 'Google refuses embedded webviews, so it is left out of the Meta in-app browser')
assert.deepEqual(all.map(p => p.key), ['google', 'facebook', 'apple', 'x'], 'input list is not mutated')

// ---- the settings fetch: briefly cached, fails closed ----
let calls = 0, clock = 1000
const okFetch = async (url, init) => { calls++; assert.equal(url, 'https://p.supabase.co/auth/v1/settings'); assert.equal(init.headers.apikey, 'anon'); return { ok: true, json: async () => ext({ google: true, apple: true }) } }
const cfg = (fetchFn, extra = {}) => S.createProviderSettings({ fetchFn, url: 'https://p.supabase.co/auth/v1/settings', anonKey: 'anon', now: () => clock, ...extra })
let ps = cfg(okFetch)
assert.equal(ps.peek(), null)
const [a, b] = await Promise.all([ps.get(), ps.get()])
assert.equal(calls, 1, 'concurrent calls share one request')
assert.deepEqual(a.map(p => p.key), ['google', 'apple']); assert.deepEqual(b, a)
clock += 60 * 1000; await ps.get(); assert.equal(calls, 1, 'cached for a few minutes')
assert.notEqual(ps.peek(), null)
clock += 5 * 60 * 1000; await ps.get(); assert.equal(calls, 2, 'refetched after the cache expires')
// a failure -> no buttons, retried soon
let fails = 0
ps = cfg(async () => { fails++; throw new Error('network') })
assert.deepEqual(await ps.get(), []); assert.deepEqual(await ps.get(), []); assert.equal(fails, 1)
clock += 61 * 1000; await ps.get(); assert.equal(fails, 2, 'a failed read is retried after a minute')
ps = cfg(async () => ({ ok: false, status: 500, json: async () => ({}) }))
assert.deepEqual(await ps.get(), [])
ps = cfg(async () => ({ ok: true, json: async () => { throw new Error('bad json') } }))
assert.deepEqual(await ps.get(), [])
ps = cfg(async (_u, init) => new Promise((_res, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted')))), { timeoutMs: 20 })
assert.deepEqual(await ps.get(), [], 'a hung request gives up and shows no social buttons')

// ---- same-origin next, kept through the round trip ----
for (const bad of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/\t/evil.example', '', null, undefined, 'evil', '/a\nb']) assert.equal(safeNext(bad), '/', String(bad))
for (const ok of ['/claim/abc123', '/p/benga', '/e/6a718b46-53f1-43d3-9efb-83a51376f364/birthday', '/reserve/xyz?tier=1&qty=2', '/p/a%20b?seat=1']) assert.equal(safeNext(ok), ok, ok)
assert.equal(authRedirectUrl('https://highenergy.app', '/claim/abc?x=1&y=2'), 'https://highenergy.app/signin?next=' + encodeURIComponent('/claim/abc?x=1&y=2'))
assert.equal(authRedirectUrl('https://highenergy.app/', 'https://evil.example/x'), 'https://highenergy.app/signin?next=%2F', 'an off-site target is replaced by /')
// the stash used when Supabase falls back to the Site URL
const s2 = mem()
S.rememberOAuthNext(s2, '/p/benga', 1000)
assert.equal(S.takeOAuthNext(s2, 2000), '/p/benga'); assert.equal(S.takeOAuthNext(s2, 2000), null, 'taken once')
S.rememberOAuthNext(s2, 'https://evil.example', 1000); assert.equal(S.takeOAuthNext(s2, 2000), '/', 'off-site target is neutralised')
S.rememberOAuthNext(s2, '/claim/x', 1000); assert.equal(S.takeOAuthNext(s2, 1000 + S.OAUTH_NEXT_MAX_AGE_MS + 1), null, 'stale stash is ignored')
S.rememberOAuthNext(s2, '/claim/x', 1000); S.forgetOAuthNext(s2); assert.equal(S.takeOAuthNext(s2, 1500), null)
s2.setItem(S.OAUTH_NEXT_KEY, '{not json'); assert.equal(S.takeOAuthNext(s2), null)
assert.equal(S.looksLikeOAuthReturn({ pathname: '/', hash: '#access_token=abc&refresh_token=def&token_type=bearer' }), true)
assert.equal(S.looksLikeOAuthReturn({ pathname: '/', search: '?code=1234abcd-5678' }), true)
assert.equal(S.looksLikeOAuthReturn({ pathname: '/signin', hash: '#access_token=abc' }), false, '/signin handles its own return')
assert.equal(S.looksLikeOAuthReturn({ pathname: '/e/1', search: '', hash: '' }), false)
assert.equal(S.looksLikeOAuthReturn({ pathname: '/', search: '?utm_source=fb' }), false)

// ---- errors and cancel on the way back ----
const prob = (qs, hash = '') => S.oauthReturnProblem({ search: qs, hash })
assert.equal(prob(''), null); assert.equal(prob('?next=%2Fclaim%2Fx'), null)
let p = prob('?next=%2Fx&error=access_denied&error_description=The+user+denied+access')
assert.equal(p.kind, 'cancelled'); assert.match(p.message, /cancelled/i)
assert.equal(prob('', '#error=access_denied&error_code=bad_oauth_callback&error_description=User+cancelled').kind, 'cancelled', 'also read from the #fragment')
assert.equal(prob('?error=user_cancelled_authorize').kind, 'cancelled', 'Apple')
p = prob('?error=server_error&error_code=unexpected_failure&error_description=Error+getting+user+email+from+external+provider')
assert.equal(p.kind, 'no_email'); assert.match(p.message, /email address/)
assert.equal(prob('?error=server_error&error_code=email_not_found').kind, 'no_email')
assert.equal(prob('?error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired').kind, 'expired')
assert.equal(prob('?error=server_error&error_description=Signups+not+allowed+for+this+instance').kind, 'failed')
assert.equal(prob('?error=server_error&error_description=A+user+with+this+email+already+exists').kind, 'failed')
p = prob('?error=server_error&error_description=Unable+to+exchange+external+code')
assert.equal(p.kind, 'failed'); assert.match(p.message, /^Sign-in didn’t finish\./); assert.doesNotMatch(p.message, /\[object/)
assert.match(prob('?error=unauthorized_client').message, /^Sign-in didn’t finish\./)

// ---- wiring (source checks): the screens use the runtime list, not a hard-coded switch ----
const panel = read('src/components/SignInPanel.jsx'), social = read('src/components/SocialSignIn.jsx'), authSrc = read('src/lib/auth.jsx')
const claim = read('src/pages/tix/Claim.jsx'), signin = read('src/pages/SignIn.jsx'), main = read('src/main.jsx'), core = read('src/lib/authCore.js')
const hook = read('src/lib/useSocialProviders.js'), supa = read('src/lib/supabase.js')
assert.doesNotMatch(core, /AUTH_OAUTH_ENABLED|AUTH_PROVIDERS/); assert.doesNotMatch(panel, /AUTH_OAUTH_ENABLED|AUTH_PROVIDERS/)
assert.match(panel, /<SocialSignIn /); assert.match(claim, /<SocialSignIn variant="claim"/)
assert.match(social, /useSocialProviders\(\)/); assert.match(social, /auth\.signInWithProvider\(p\.id, target/)
assert.match(social, /data-provider=\{p\.key\}/)
assert.match(hook, /\/auth\/v1\/settings/); assert.match(hook, /SUPABASE_ANON_KEY/)
assert.match(supa, /export const SUPABASE_URL = 'https:\/\/amcigukirevotwxzjlxq\.supabase\.co'/)
assert.match(authSrc, /scopes/); assert.match(authSrc, /redirectTo: authRedirectUrl\(window\.location\.origin, next\)/)
assert.match(signin, /oauthReturnProblem/); assert.match(signin, /safeNext\(params\.get\('next'\)\)/)
assert.match(main, /captureAcquisition\(\)/); assert.match(main, /<OAuthResume \/>/)
assert.doesNotMatch(read('api/rsvp/[action].js'), /socialAuth/, 'no server code involved: no new serverless functions')
console.log('socialAuth tests passed')
