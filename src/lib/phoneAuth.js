// Sign in with phone (SMS one-time code) and the contact details a phone-only account needs.
// Pure helpers plus supabase-js wrappers that take the client as an argument (so node tests can mock it).
import { friendlyAuthError, captchaOptions } from './authCore.js'
import { normalizePhone, userPhone, displayPhone } from './phoneNumber.js'

export const OTP_LENGTH = 6
export const RESEND_SECONDS = 60   // Supabase Auth: one SMS per number per 60 seconds by default

// What the person types in the code box -> just the digits, at most OTP_LENGTH.
export const otpDigits = (raw) => String(raw ?? '').replace(/\D/g, '').slice(0, OTP_LENGTH)
export const isOtp = (raw) => String(raw ?? '').replace(/\D/g, '').length === OTP_LENGTH

// Seconds left before "Resend" works again. sentAt = Date.now() when the last code went out.
export const resendLeft = (sentAt, now = Date.now(), seconds = RESEND_SECONDS) => (sentAt ? Math.max(0, Math.ceil((sentAt + seconds * 1000 - now) / 1000)) : 0)

const codeOf = (err) => String(err?.code || '')
const msgOf = (err) => (typeof err === 'string' ? err : String(err?.message || ''))

// stage: 'send' (asking for the text) | 'verify' (checking the code). Always a short sentence.
export function friendlyPhoneError(err, stage = 'send') {
  const code = codeOf(err), m = msgOf(err)
  if (code === 'over_sms_send_rate_limit' || (stage === 'send' && /rate limit|too many|security purposes|only request this (after|once)/i.test(m))) {
    return stage === 'send' ? 'Too many texts. Wait a minute, then ask for a new code.' : 'Too many tries. Wait a minute and try again.'
  }
  if (code === 'phone_provider_disabled' || code === 'otp_disabled' || /phone.*(provider|login|signups?).*(disabled|not enabled)|unsupported phone provider/i.test(m)) {
    return 'Phone sign-in isn’t switched on yet. Use another option.'
  }
  if (code === 'sms_send_failed' || /error sending (confirmation|sms|otp)|failed to send|sms.*(fail|error)|twilio|messagebird|vonage/i.test(m)) {
    return 'We couldn’t text that number. Check it and try again, or use another sign-in option.'
  }
  if (code === 'signup_disabled' || /signups? not allowed/i.test(m)) return 'New accounts can’t be created right now. Please try again later.'
  if (code === 'phone_exists') return 'That number is already linked to another account. Sign in with it instead.'
  if (code === 'validation_failed' || /invalid.*phone|phone.*invalid|unable to validate phone/i.test(m)) return 'That phone number doesn’t look right.'
  if (stage === 'verify' && (code === 'otp_expired' || /expired|invalid|incorrect|token/i.test(m))) return 'That code isn’t right, or it has expired. Check it, or tap Resend for a new one.'
  return friendlyAuthError(err)
}

// Text a 6-digit code. Creates the account on first use. captchaToken: the Turnstile token when the bot check is on.
export async function sendPhoneCode(client, phoneInput, captchaToken) {
  const n = normalizePhone(phoneInput)
  if (!n.ok) throw new Error(n.error)
  const opts = captchaOptions(captchaToken)
  const { error } = await client.auth.signInWithOtp({ phone: n.e164, ...(opts.captchaToken ? { options: opts } : {}) })
  if (error) throw new Error(friendlyPhoneError(error, 'send'))
  return n.e164
}

// Check the code. On success supabase-js stores the session and fires onAuthStateChange, like every other sign-in method.
export async function verifyPhoneCode(client, e164, token) {
  const n = normalizePhone(e164)
  if (!n.ok) throw new Error(n.error)
  const code = otpDigits(token)
  if (code.length !== OTP_LENGTH) throw new Error('Enter the 6-digit code from the text.')
  const { data, error } = await client.auth.verifyOtp({ phone: n.e164, token: code, type: 'sms' })
  if (error) throw new Error(friendlyPhoneError(error, 'verify'))
  return data
}

// ---- accounts with no email (phone-only) ----
// Every booking path in the database (reserve, tickets, birthday packages, pass claim / keep) needs a name and a valid email. A phone-only
// account has neither, so we ask once (the contact prompt) and keep them in user_metadata: full_name and contact_email. contact_email is not
// verified; it is where tickets and receipts are sent. It never signs anyone in.
export const CONTACT_EVENT = 'he:need-contact'

const metaOf = (user) => (user && typeof user.user_metadata === 'object' && user.user_metadata) || {}
export const isPhoneOnly = (user) => !!user && !!userPhone(user) && !String(user.email || '').trim()
export const contactEmailOf = (user) => String(user?.email || '').trim() || String(metaOf(user).contact_email || '').trim()
export const hasOwnName = (user) => !!String(metaOf(user).full_name || metaOf(user).name || '').trim()
// a booking cannot go through yet
export const needsContact = (user) => isPhoneOnly(user) && !contactEmailOf(user)
// the contact prompt still has something to ask
export const needsProfile = (user) => isPhoneOnly(user) && (!hasOwnName(user) || !contactEmailOf(user))
// Last-resort name for a ticket when a phone-only person skipped the prompt: "Guest 4567" (the database needs a non-empty name).
export const phoneGuestName = (user) => { const p = userPhone(user); return p ? 'Guest ' + p.slice(-4) : '' }
// What to show where the email would be: the email, else the phone number.
export const accountContactLine = (user) => String(user?.email || '').trim() || displayPhone(userPhone(user))

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
export function validateContact({ name, email }) {
  const n = String(name ?? '').trim(), e = String(email ?? '').trim()
  if (!n) return 'Enter your name.'
  if (n.length > 80) return 'Keep your name under 80 characters.'
  if (!EMAIL.test(e) || e.length > 254) return 'Enter a valid email address.'
  return ''
}

export async function saveContact(client, { name, email }) {
  const problem = validateContact({ name, email })
  if (problem) throw new Error(problem)
  const { error } = await client.auth.updateUser({ data: { full_name: String(name).trim(), contact_email: String(email).trim().toLowerCase() } })
  if (error) throw new Error(friendlyAuthError(error))
}

// Extra booking requirement registered by the profile module (user profiles phase 1: the 18+ tick). (user) => true when the booking
// check must open. Without the profile migration it is never true, so booking behaves exactly as before.
let bookingGate = null
export function setBookingGate(fn) { bookingGate = typeof fn === 'function' ? fn : null }
const gateSays = (user) => { try { return !!(bookingGate && bookingGate(user)) } catch { return false } }

// A booking flow calls this first: true = go ahead; false = the booking check opened (a phone-only account with no email yet, or,
// once profiles are live, an account that hasn't ticked 18+).
export function requireContact(user, target = typeof window !== 'undefined' ? window : null) {
  if (!needsContact(user) && !gateSays(user)) return true
  try { target?.dispatchEvent(new Event(CONTACT_EVENT)) } catch { /* no DOM */ }
  return false
}
