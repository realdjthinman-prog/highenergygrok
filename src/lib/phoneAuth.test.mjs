import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as N from './phoneNumber.js'
import * as P from './phoneAuth.js'
import * as S from './socialAuth.js'
import { userLabel } from './authCore.js'
import { accountPrefill, accountBookingName } from './rsvp.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')

// ---- E.164 ----
const ok = (s) => { const r = N.normalizePhone(s); assert.equal(r.ok, true, s); return r.e164 }
const bad = (s) => assert.equal(N.normalizePhone(s).ok, false, String(s))
assert.equal(ok('(313) 555-0142'), '+13135550142')
assert.equal(ok('313-555-0142'), '+13135550142')
assert.equal(ok('3135550142'), '+13135550142')
assert.equal(ok('1 313 555 0142'), '+13135550142')
assert.equal(ok('+1 (313) 555-0142'), '+13135550142')
assert.equal(ok(' +44 20 7946 0958 '), '+442079460958')
assert.equal(ok('0044 20 7946 0958'), '+442079460958')
for (const s of ['', '   ', null, undefined, '555-0142', '1135550142', '3131550142', '(313) 055-0142', '+1 313 555 014', '+0 313 555 0142', '+123', 'abc', '+1 (313) 555-0142 99']) bad(s)
assert.match(N.normalizePhone('12').error, /10-digit/)
assert.match(N.normalizePhone('').error, /Enter your phone/)

// ---- typing + display ----
assert.equal(N.formatTyping('3'), '3')
assert.equal(N.formatTyping('313'), '313')
assert.equal(N.formatTyping('3135'), '(313) 5')
assert.equal(N.formatTyping('3135550142'), '(313) 555-0142')
assert.equal(N.formatTyping('13135550142'), '(313) 555-0142', 'a leading 1 is the country code')
assert.equal(N.formatTyping('313555014299'), '(313) 555-0142', 'capped at 10 digits')
assert.equal(N.formatTyping('+44 20 7946 0958'), '+442079460958')
assert.equal(N.formatTyping('+'), '+')
assert.equal(N.formatTyping(null), '')
assert.equal(N.normalizePhone(N.formatTyping('3135550142')).e164, '+13135550142', 'what the box shows is accepted')
assert.equal(N.displayPhone('+13135550142'), '+1 (313) 555-0142')
assert.equal(N.displayPhone('+442079460958'), '+442079460958')
assert.equal(N.displayPhone(''), '')
assert.equal(N.maskPhone('+13135550142'), '+1 ••• ••• 0142')
assert.equal(N.maskPhone('+442079460958'), '+44 ••• ••• 0958')
assert.equal(N.maskPhone('12'), '')
assert.equal(N.userPhone({ phone: '13135550142' }), '+13135550142', 'Supabase stores the phone without the +')
assert.equal(N.userPhone({}), '')

// ---- the code box ----
assert.equal(P.otpDigits(' 12 34-56 78 '), '123456')
assert.equal(P.isOtp('123456'), true)
assert.equal(P.isOtp('123 456'), true)
assert.equal(P.isOtp('12345'), false)
assert.equal(P.isOtp('1234567'), false)
assert.equal(P.RESEND_SECONDS, 60)
assert.equal(P.resendLeft(0, 5000), 0)
assert.equal(P.resendLeft(1000, 1000), 60)
assert.equal(P.resendLeft(1000, 1500), 60)
assert.equal(P.resendLeft(1000, 31000), 30)
assert.equal(P.resendLeft(1000, 61000), 0)
assert.equal(P.resendLeft(1000, 99999), 0)

// ---- errors read as plain sentences ----
const e = (code, message, stage) => P.friendlyPhoneError({ code, message }, stage)
assert.match(e('over_sms_send_rate_limit', 'SMS rate limit exceeded', 'send'), /Too many texts/)
assert.match(e('', 'For security purposes, you can only request this after 42 seconds.', 'send'), /Too many texts/)
assert.match(e('sms_send_failed', 'Error sending confirmation OTP to provider', 'send'), /couldn’t text that number/)
assert.match(e('phone_provider_disabled', 'Unsupported phone provider', 'send'), /isn’t switched on/)
assert.match(e('otp_disabled', 'Phone signups are disabled', 'send'), /isn’t switched on/)
assert.match(e('otp_expired', 'Token has expired or is invalid', 'verify'), /isn’t right, or it has expired/)
assert.match(e('', 'Token has expired or is invalid', 'verify'), /Resend/)
assert.match(e('captcha_failed', 'captcha verification process failed', 'send'), /human check/)
assert.match(e('validation_failed', 'Invalid phone number', 'send'), /doesn’t look right/)
assert.match(e('signup_disabled', 'Signups not allowed for this instance', 'send'), /can’t be created/)
assert.match(e('', 'Failed to fetch', 'send'), /reach the server/)
assert.equal(P.friendlyPhoneError(new Error('[object Object]')), 'Something went wrong. Please try again.')

// ---- send + verify call supabase-js the way the docs say ----
const calls = []
const client = (res = {}) => ({ auth: {
  signInWithOtp: async (a) => { calls.push(['otp', a]); return res.otp || { data: {}, error: null } },
  verifyOtp: async (a) => { calls.push(['verify', a]); return res.verify || { data: { session: { access_token: 'x' } }, error: null } },
  updateUser: async (a) => { calls.push(['update', a]); return res.update || { data: {}, error: null } },
} })
assert.equal(await P.sendPhoneCode(client(), '(313) 555-0142'), '+13135550142')
assert.deepEqual(calls.pop(), ['otp', { phone: '+13135550142' }], 'no options when the bot check is off')
await P.sendPhoneCode(client(), '3135550142', 'tok')
assert.deepEqual(calls.pop(), ['otp', { phone: '+13135550142', options: { captchaToken: 'tok' } }], 'Turnstile token rides along')
await assert.rejects(P.sendPhoneCode(client(), '123'), /10-digit/)
assert.equal(calls.length, 0, 'a bad number never reaches Supabase')
await assert.rejects(P.sendPhoneCode(client({ otp: { error: { code: 'over_sms_send_rate_limit', message: 'x' } } }), '3135550142'), /Too many texts/)
await P.verifyPhoneCode(client(), '+13135550142', '123 456')
assert.deepEqual(calls.pop(), ['verify', { phone: '+13135550142', token: '123456', type: 'sms' }])
await assert.rejects(P.verifyPhoneCode(client(), '+13135550142', '123'), /6-digit/)
await assert.rejects(P.verifyPhoneCode(client({ verify: { data: {}, error: { code: 'otp_expired', message: 'Token has expired or is invalid' } } }), '+13135550142', '123456'), /isn’t right/)

// ---- phone-only accounts ----
const phoneUser = { id: 'u1', phone: '13135550142', email: '', user_metadata: {} }
const named = { ...phoneUser, user_metadata: { full_name: 'Dee Jay', contact_email: 'Dee@Example.com' } }
const emailUser = { id: 'u2', email: 'a@b.co', phone: '', user_metadata: {} }
assert.equal(P.isPhoneOnly(phoneUser), true)
assert.equal(P.isPhoneOnly(emailUser), false)
assert.equal(P.isPhoneOnly(null), false)
assert.equal(P.isPhoneOnly({ ...emailUser, phone: '13135550142' }), false, 'an email account that also has a phone is not phone-only')
assert.equal(P.needsContact(phoneUser), true)
assert.equal(P.needsContact(named), false)
assert.equal(P.needsContact(emailUser), false, 'email accounts are never stopped')
assert.equal(P.needsProfile(phoneUser), true)
assert.equal(P.needsProfile({ ...phoneUser, user_metadata: { contact_email: 'a@b.co' } }), true, 'still no name')
assert.equal(P.needsProfile(named), false)
assert.equal(P.needsProfile(emailUser), false)
assert.equal(P.contactEmailOf(named), 'Dee@Example.com')
assert.equal(P.contactEmailOf(emailUser), 'a@b.co')
assert.equal(P.phoneGuestName(phoneUser), 'Guest 0142')
assert.equal(P.accountContactLine(phoneUser), '+1 (313) 555-0142')
assert.equal(P.accountContactLine(emailUser), 'a@b.co')
assert.equal(userLabel(phoneUser), '+1 (313) 555-0142', 'the header never says "undefined"')
assert.equal(userLabel(named), 'Dee Jay')
// bookings: the form values a phone-only account sends
assert.deepEqual(accountPrefill(named), { name: 'Dee Jay', email: 'Dee@Example.com' })
assert.deepEqual(accountPrefill(phoneUser), { name: '', email: '' })
assert.equal(accountBookingName(named), 'Dee Jay')
assert.equal(accountBookingName(phoneUser), 'Guest 0142', 'the database needs a non-empty name')
assert.equal(accountBookingName(emailUser), 'a')
assert.equal(accountBookingName(null), '')
// contact details
assert.match(P.validateContact({ name: '', email: 'a@b.co' }), /name/)
assert.match(P.validateContact({ name: 'Dee', email: 'nope' }), /email/)
assert.equal(P.validateContact({ name: 'Dee', email: ' a@b.co ' }), '')
await P.saveContact(client(), { name: ' Dee Jay ', email: ' Dee@Example.com ' })
assert.deepEqual(calls.pop(), ['update', { data: { full_name: 'Dee Jay', contact_email: 'dee@example.com' } }])
await assert.rejects(P.saveContact(client(), { name: 'x', email: 'bad' }), /email/)
const fired = []
const target = { dispatchEvent: (ev) => fired.push(ev.type) }
assert.equal(P.requireContact(named, target), true)
assert.equal(P.requireContact(emailUser, target), true)
assert.equal(fired.length, 0)
assert.equal(P.requireContact(phoneUser, target), false)
assert.deepEqual(fired, [P.CONTACT_EVENT], 'the details sheet is asked to open')

// ---- the button shows only when Supabase lists phone as on ----
const ext = (o) => ({ external: { email: true, ...o } })
assert.deepEqual(S.enabledProviders(ext({ phone: false })), [])
assert.deepEqual(S.enabledProviders(ext({ phone: 'true' })), [], 'only an explicit true counts')
assert.deepEqual(S.enabledProviders(ext({ phone: true })).map(p => [p.key, p.kind, p.label]), [['phone', 'phone', 'Continue with phone']])
const mixed = S.enabledProviders(ext({ phone: true, google: true, facebook: true }))
assert.deepEqual(mixed.map(p => p.key), ['google', 'facebook', 'phone'], 'phone is last')
assert.deepEqual(S.orderProviders(mixed, { meta: true }).map(p => p.key), ['facebook', 'google', 'phone'], 'Meta visitors: Facebook first, phone still last')
assert.deepEqual(S.orderProviders(mixed, { userAgent: 'Mozilla/5.0 FBAN/FBIOS;FBAV/400' }).map(p => p.key), ['facebook', 'phone'], 'Google is dropped in the Meta browser; phone stays')

// ---- wiring (source checks, like the social sign-in tests) ----
const ph = read('src/components/PhoneSignIn.jsx')
assert.doesNotMatch(ph, /<form/, 'the claim page card is already a form')
assert.match(ph, /autoComplete="one-time-code"/)
assert.match(ph, /autoComplete="tel"/)
assert.match(ph, /sendPhoneCode\(number, captchaToken \|\| undefined\)/, 'the bot-check token is sent')
assert.match(ph, /resendLeft/)
const soc = read('src/components/SocialSignIn.jsx')
assert.match(soc, /kind === 'phone'/)
assert.match(soc, /<PhoneSignIn variant=\{variant\}/)
assert.doesNotMatch(soc.slice(soc.indexOf('async function pick'), soc.indexOf('const shape')), /signInWithProvider\(p\.id[^)]*\)\s*}\s*catch[\s\S]*kind === 'phone'/, 'phone never goes to the OAuth call')
const auth = read('src/lib/auth.jsx')
assert.match(auth, /sendPhoneCode\(phone, captchaToken\)/)
assert.match(auth, /verifyPhoneCode\(e164, token\)/)
assert.match(read('src/components/AppShell.jsx'), /<ContactPrompt \/>/)
for (const f of ['src/components/tix/TierPickerSheet.jsx', 'src/components/tix/BirthdayPackage.jsx', 'src/components/tix/PartyRequest.jsx', 'src/pages/passes/PassLink.jsx', 'src/pages/passes/PassNew.jsx', 'src/pages/passes/MyPasses.jsx']) {
  assert.match(read(f), /requireContact\(user\)/, f + ' asks a phone-only account for its email first')
}
// the pass screens send an email (the database rejects a claim, keep or create without one)
assert.match(read('src/pages/passes/PassLink.jsx'), /passClaim\(\{ key, name: fname, email: accountPrefill\(user\)\.email \}\)/)
assert.match(read('src/pages/passes/PassNew.jsx'), /email: accountPrefill\(user\)\.email/)
console.log('phoneAuth tests ok')
