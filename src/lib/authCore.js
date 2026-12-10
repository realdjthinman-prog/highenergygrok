// Pure helpers for sign-in (no Supabase import, so node tests can load them).

export const MIN_PASSWORD_LENGTH = 6 // Supabase Auth default

// Google and Apple are parked until those providers are switched on in the dashboard.
export const AUTH_OAUTH_ENABLED = false
export const AUTH_PROVIDERS = [
  { id: 'google', label: 'Continue with Google' },
  { id: 'apple', label: 'Continue with Apple' },
]

// Form attributes browsers and password managers look for (use these on the inputs, don't invent others).
export const emailFieldProps = {
  id: 'email', name: 'email', type: 'email', autoComplete: 'username', inputMode: 'email',
}
export const passwordFieldProps = (kind = 'current') => ({
  id: 'password', name: 'password', type: 'password',
  autoComplete: kind === 'new' ? 'new-password' : 'current-password',
  minLength: MIN_PASSWORD_LENGTH,
})

// Only same-site paths are allowed as the "back to" target after sign-in (no open redirect).
export function safeNext(next, fallback = '/') {
  const s = typeof next === 'string' ? next.trim() : ''
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || /[\u0000-\u001f]/.test(s)) return fallback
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

export function friendlyAuthError(err) {
  const m = String(err?.message || err || '')
  if (/captcha/i.test(m)) return 'The human check didn’t pass. Wait for it to finish, then try again.'
  if (/invalid login credentials|invalid_credentials/i.test(m)) return 'Wrong email or password.'
  if (/email not confirmed|email_not_confirmed/i.test(m)) return 'Check your email and confirm your account, then try again.'
  if (/user already registered|already been registered|already registered/i.test(m)) return 'An account with that email already exists. Sign in, or reset your password.'
  if (/password.*(too short|at least|6 character)|weak password/i.test(m)) return `Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`
  if (/same password|should be different/i.test(m)) return 'Choose a password you haven’t used on this account.'
  if (/expired|invalid.*(token|link)|otp_expired/i.test(m)) return 'That link has expired. Request a new one and try again.'
  if (/rate limit|too many|security purposes/i.test(m)) return 'Too many tries. Wait a minute and try again.'
  if (/provider is not enabled|unsupported provider/i.test(m)) return 'That sign-in option isn’t switched on yet. Use your email and password.'
  if (/invalid.*email|email address.*invalid/i.test(m)) return 'That email address doesn’t look right.'
  if (/sign in to post|sign in first|jwt|not authenticated|42501/i.test(m)) return 'Please sign in again.'
  return m || 'Sign-in failed. Try again.'
}

export function userLabel(user) {
  if (!user) return 'Guest'
  const meta = user.user_metadata || {}
  return meta.full_name || meta.name || user.email || 'Signed in'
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

export async function signUpWithPassword(client, email, password, origin, next, captchaToken) {
  if (!isEmail(email)) throw new Error('Enter your email address.')
  if (String(password || '').length < MIN_PASSWORD_LENGTH) throw new Error(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
  const { data, error } = await client.auth.signUp({
    email: trimEmail(email), password,
    // `next`: where to land after confirming the email (e.g. back on the reserve page). /signin reads it and goes on.
    options: { emailRedirectTo: next ? authRedirectUrl(origin, next) : `${originOf(origin)}/signin`, ...captchaOptions(captchaToken) },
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
  if (String(password || '').length < MIN_PASSWORD_LENGTH) throw new Error(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`)
  const { error } = await client.auth.updateUser({ password })
  if (error) throw new Error(friendlyAuthError(error))
}

// The reset page: ready once Auth reports PASSWORD_RECOVERY or a session from the link.
export function recoveryReady({ event, session, hashError } = {}) {
  if (hashError) return 'error'
  if (event === 'PASSWORD_RECOVERY' || session) return 'ready'
  return 'waiting'
}
