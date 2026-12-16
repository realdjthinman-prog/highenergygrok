import assert from 'node:assert/strict'
import { maskEmail, sendEmailCode, verifyEmailCode } from './authCore.js'
import { markFinishAccount, wantsFinishAccount, clearFinishAccount, rememberGuestClaim, takeGuestClaim } from './guestClaim.js'

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) } }
// masking
assert.equal(maskEmail('jordan@example.com'), 'jo••••@example.com')
assert.equal(maskEmail('a@b.co'), 'a•@b.co')
assert.equal(maskEmail('nope'), '')
// sending: shouldCreateUser, the captcha token, the page to come back to; a bad address never calls Supabase
const calls = []
const client = { auth: {
  signInWithOtp: async (a) => { calls.push(['otp', a]); return { error: null } },
  verifyOtp: async (a) => { calls.push(['verify', a]); return a.token === '123456' ? { data: { session: {} }, error: null } : { data: null, error: { message: 'Token has expired or is invalid' } } },
} }
assert.equal(await sendEmailCode(client, ' g@example.test ', 'https://highenergy.app', '/afro-jan7', 'tok'), 'g@example.test')
assert.equal(calls[0][1].email, 'g@example.test'); assert.equal(calls[0][1].options.shouldCreateUser, true); assert.equal(calls[0][1].options.captchaToken, 'tok')
assert.match(calls[0][1].options.emailRedirectTo, /^https:\/\/highenergy\.app\//)
await assert.rejects(sendEmailCode(client, 'bad', 'https://x', '/'), /email/i); assert.equal(calls.length, 1)
// verifying: type email, digits only, friendly errors
await verifyEmailCode(client, 'g@example.test', '123 456'); assert.deepEqual(calls[1][1], { email: 'g@example.test', token: '123456', type: 'email' })
await assert.rejects(verifyEmailCode(client, 'g@example.test', '000000'), /didn’t work|expired/)
await assert.rejects(verifyEmailCode(client, 'g@example.test', '12'), /6-digit/)
// the finish-account flag and the pending claim (one link, once, 30 minutes)
const s = mem()
assert.equal(wantsFinishAccount(s), false); markFinishAccount(s); assert.equal(wantsFinishAccount(s), true); clearFinishAccount(s); assert.equal(wantsFinishAccount(s), false)
rememberGuestClaim('afro-jan7', true, 'g@example.test', ' Guest One ', s)
assert.equal(takeGuestClaim('other', s), null)
assert.deepEqual(takeGuestClaim('afro-jan7', s), { optIn: true, email: 'g@example.test', name: 'Guest One' })
assert.equal(takeGuestClaim('afro-jan7', s), null, 'read once')
rememberGuestClaim('afro-jan7', false, 'g@example.test', '', s)
assert.equal(takeGuestClaim('afro-jan7', s, Date.now() + 31 * 60e3), null, 'stale')
rememberGuestClaim('afro-jan7', 'yes', 'g@example.test', '', s); assert.equal(takeGuestClaim('afro-jan7', s).optIn, false, 'only a real tick opts in')
console.log('guest claim tests passed')
