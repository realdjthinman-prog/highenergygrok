// Pure helpers for sign-in (no Supabase import, so node tests can load them).
import { PASSWORD_MIN_LENGTH, PASSWORD_HINT, joinWords, passwordProblem } from './passwordPolicy.js'
import { displayPhone, userPhone } from './phoneNumber.js'

// Minimum for a NEW password (sign-up, reset). Existing passwords still sign in whatever their length.
export const MIN_PASSWORD_LENGTH = PASSWORD_MIN_LENGTH // 8, matching Supabase Auth -> Email -> minimum password length

// Google / Facebook / Apple / X sign-in: which buttons show is read at runtime from Supabase's public auth settings (src/lib/socialAuth.js).

// Form attributes browsers and password managers look for (use these on the inputs, don't invent others).
export const emailFieldProps = {
  id: 'email', name: 'email', type: 'email', autoComplete: 'username', inputMode: 'email',
}
export const passwordFieldProps = (kind = 'current') => ({
  id: 'password', name: 'password', type: 'password',
  autoComplete: kind === 'new' ? 'new-password' : 'current-password',
  // only new passwords get the length rule from the browser; signing in must accept older, shorter passwords
  ...(kind === 'new' ? { minLength: MIN_PASSWORD_LENGTH } : {}),
})

// Only same-site paths are allowed as the "back to" target after sign-in (no open redirect).
export function safeNext(next, fallback = '/') {
  const s = typeof next === 'string' ? next.trim() : ''
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || /[\u0000-\u001f]/.test(s)) return fallback
  // belt and braces: it must still resolve to the same origin once a URL parser has had its say
  try { if (new URL(s, 'https://same-origin.invalid').origin !== 'https://same-origin.invalid') return fallback } catch { return fallback }
  return s
}

const originOf = (origin) => String(origin || '').replace(/\/+$/, '')

// Where the magic link / OAuth provider returns to. Must match an entry in Supabase Auth -> URL Configuration.
export function authRedirectUrl(origin, next) {
  return `${originOf(origin)}/signin?next=${encodeURIComponent(safeNext(next))}`
}

// Password-reset email lands here (not /signin). signInWithPassword itself has no redirect.
export function passwordResetRedirectUrl(origin) {
  return `${originOf(origin)}/reset-password`
}

// ---- bot check (Cloudflare Turnstile through Supabase Auth's captcha support) ----
// The widget gives a one-time token; supabase-js takes it as options.captchaToken on sign up, sign in and password reset.
// With no site key (VITE_TURNSTILE_SITE_KEY unset) there is no widget and no token: auth works as before.
export const captchaEnabled = (siteKey) => /^[0-9A-Za-z_-]{8,}$/.test(String(siteKey || '').trim())
export const captchaOptions = (token) => (token ? { captchaToken: String(token) } : {})
export const CAPTCHA_WAIT = 'One moment, we’re checking that you’re human. Try again in a second.'
export const CAPTCHA_LOAD_FAILED = 'We couldn’t load the human check. An ad blocker can cause this: turn it off for this site, reload and try again.'

export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim())

// Supabase says "weak_password" (AuthWeakPasswordError, with reasons: length | characters | pwned) when the server's
// password rules reject a new password. Name the unmet rules instead of showing the raw message.
const REASON_TEXT = {
  length: `at least ${PASSWORD_MIN_LENGTH} characters`,
  characters: 'a lowercase letter, an uppercase letter and a number',
}
export const PWNED_TEXT = 'That password has appeared in a data breach. Choose a different one.'

export function isWeakPasswordError(err) {
  if (!err || typeof err !== 'object') return false
  return err.code === 'weak_password' || err.name === 'AuthWeakPasswordError' || (Array.isArray(err.reasons) && err.reasons.length > 0 && /password/i.test(String(err.message || '')))
}

export function weakPasswordMessage(err) {
  const reasons = Array.isArray(err?.reasons) ? err.reasons.map(String) : []
  const m = String(err?.message || '')
  const unmet = []
  for (const r of ['length', 'characters']) if (reasons.includes(r)) unmet.push(REASON_TEXT[r])
  const pwned = reasons.includes('pwned')
  if (!unmet.length && !pwned) {
    // no reasons given: read the message, else fall back to all our rules
    const len = m.match(/at least (\d+) characters/i)
    if (len) unmet.push(`at least ${len[1]} characters`)
    if (/lowercase|uppercase|digit|character of each|characters:/i.test(m)) unmet.push(REASON_TEXT.characters)
    if (/pwned|data breach|leaked|known to be weak|easy to guess/i.test(m)) return PWNED_TEXT
    if (!unmet.length) return `That password doesn’t meet the requirements. ${PASSWORD_HINT}`
  }
  const parts = []
  if (unmet.length) parts.push(`Your password needs ${joinWords(unmet)}.`)
  if (pwned) parts.push(PWNED_TEXT)
  return parts.join(' ')
}

const GENERIC_AUTH_ERROR = 'Something went wrong. Please try again.'

// Always returns a short, human sentence. Never returns "[object Object]" or a JSON dump.
export function friendlyAuthError(err) {
  if (isWeakPasswordError(err)) return weakPasswordMessage(err)
  const raw = err && typeof err === 'object' ? err.message : err
  const m = typeof raw === 'string' ? raw.trim() : ''
  const code = err && typeof err === 'object' ? String(err.code || '') : ''
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') return 'Too many tries. Wait a minute and try again.'
  if (code === 'email_exists' || code === 'user_already_exists') return 'An account with that email already exists. Sign in, or reset your password.'
  if (code === 'email_address_invalid') return 'That email address doesn’t look right.'
  if (code === 'signup_disabled' || code === 'email_provider_disabled') return 'Creating accounts with email is switched off right now. Please try again later.'
  if (/captcha/i.test(m)) return 'The human check didn’t pass. Wait for it to finish, then try again.'
  if (/invalid login credentials|invalid_credentials/i.test(m)) return 'Wrong email or password.'
  if (/email not confirmed|email_not_confirmed/i.test(m)) return 'Check your email and confirm your account, then try again.'
  if (/user already registered|already been registered|already registered|already exists/i.test(m)) return 'An account with that email already exists. Sign in, or reset your password.'
  if (/weak password|password.*(too short|at least \d+ character|should contain)|should contain at least one character/i.test(m)) return `That password doesn’t meet the requirements. ${PASSWORD_HINT}`
  if (/same password|should be different/i.test(m)) return 'Choose a password you haven’t used on this account.'
  if (/expired|invalid.*(token|link)|otp_expired/i.test(m)) return 'That link has expired. Request a new one and try again.'
  if (/rate limit|too many|security purposes/i.test(m)) return 'Too many tries. Wait a minute and try again.'
  if (/provider is not enabled|unsupported provider/i.test(m)) return 'That sign-in option isn’t switched on yet. Use your email and password.'
  if (/invalid.*email|email address.*invalid/i.test(m)) return 'That email address doesn’t look right.'
  if (/sign in to post|sign in first|jwt|not authenticated|42501/i.test(m)) return 'Please sign in again.'
  if (/failed to fetch|network|load failed/i.test(m)) return 'We couldn’t reach the server. Check your connection and try again.'
  // Unknown: show a plain sentence only if it reads like one; otherwise a generic message.
  if (m && m.length <= 160 && !/^[[{]/.test(m) && !/\[object/.test(m)) return m
  return GENERIC_AUTH_ERROR
}

export function userLabel(user) {
  if (!user) return 'Guest'
  const meta = user.user_metadata || {}
  return meta.full_name || meta.name || user.email || displayPhone(userPhone(user)) || 'Signed in'
}

// ---- supabase-js wrappers (pass a client, so tests can mock it) ----
const trimEmail = (email) => String(email || '').trim()

export async function signInWithPassword(client, email, password, captchaToken) {
  if (!isEmail(email)) throw new Error('Enter your email address.')
  if (!password) throw new Error('Enter your password.')
  const opts = captchaOptions(captchaToken)
  const { error } = await client.auth.signInWithPassword({ email: trimEmail(email), password, ...(opts.captchaToken ? { options: opts } : {}) })
  if (error) throw new Error(friendlyAuthError(error))
}

// marketing === true: the person ticked "Email me about upcoming High Energy events". It rides in user_metadata until the first session exists (auth.jsx saves it then).
export async function signUpWithPassword(client, email, password, origin, next, captchaToken, marketing) {
  if (!isEmail(email)) throw new Error('Enter your email address.')
  const problem = passwordProblem(password)
  if (problem) throw new Error(problem)
  const { data, error } = await client.auth.signUp({
    email: trimEmail(email), password,
    // `next`: where to land after confirming the email (e.g. back on the reserve page). /signin reads it and goes on.
    options: { emailRedirectTo: next ? authRedirectUrl(origin, next) : `${originOf(origin)}/signin`, ...captchaOptions(captchaToken), ...(marketing === true ? { data: { marketing_opt_in: true, marketing_opt_in_at: new Date().toISOString() } } : {}) },
  })
  if (error) throw new Error(friendlyAuthError(error))
  // Supabase may return a user with no identities when the email is already registered.
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error(friendlyAuthError({ message: 'User already registered' }))
  }
  return { needsEmailConfirm: !data?.session }
}

export async function requestPasswordReset(client, email, origin, captchaToken) {
  if (!isEmail(email)) throw new Error('Enter your email address.')
  const { error } = await client.auth.resetPasswordForEmail(trimEmail(email), { redirectTo: passwordResetRedirectUrl(origin), ...captchaOptions(captchaToken) })
  if (error) throw new Error(friendlyAuthError(error))
}

export async function updatePassword(client, password) {
  const problem = passwordProblem(password)
  if (problem) throw new Error(problem)
  const { error } = await client.auth.updateUser({ password })
  if (error) throw new Error(friendlyAuthError(error))
}

// The reset page: ready once Auth reports PASSWORD_RECOVERY or a session from the link.
export function recoveryReady({ event, session, hashError } = {}) {
  if (hashError) return 'error'
  if (event === 'PASSWORD_RECOVERY' || session) return 'ready'
  return 'waiting'
}

// ---- email code (claim and checkout for guests) ------------------------------------------------------------------------
// A guest types only an email. Supabase e-mails a 6-digit code (the Magic link / Confirm sign up templates must show {{ .Token }});
// typing it signs them in to a real account (created the first time), so per-account limits, holder_id and My Tickets keep working.
// No ticket is issued before the code is checked: one inbox, one account, one claim.
export const maskEmail = (email) => {
  const [u, d] = String(email || '').trim().split('@')
  if (!u || !d) return ''
  return (u.length <= 2 ? u[0] + '•' : u.slice(0, 2) + '•'.repeat(Math.min(4, u.length - 2))) + '@' + d
}
export async function sendEmailCode(client, email, origin, next, captchaToken) {
  if (!isEmail(email)) throw new Error('Enter your email address.')
  const { error } = await client.auth.signInWithOtp({ email: trimEmail(email), options: { shouldCreateUser: true, emailRedirectTo: authRedirectUrl(origin, next), ...captchaOptions(captchaToken) } })
  if (error) throw new Error(friendlyAuthError(error))
  return trimEmail(email)
}
export async function verifyEmailCode(client, email, code) {
  const token = String(code ?? '').replace(/\D/g, '')
  if (token.length !== 6) throw new Error('Enter the 6-digit code from the e-mail.')
  const { data, error } = await client.auth.verifyOtp({ email: trimEmail(email), token, type: 'email' })
  if (error) throw new Error(/expired|invalid|otp/i.test(String(error.message || error.code || '')) ? 'That code didn’t work or has expired. Check the newest e-mail or send a new code.' : friendlyAuthError(error))
  return data
}
