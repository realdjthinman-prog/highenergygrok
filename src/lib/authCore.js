// Pure helpers for sign-in (no Supabase import, so node tests can load them).

export const AUTH_PROVIDERS = [
  { id: 'google', label: 'Continue with Google' },
  { id: 'apple', label: 'Continue with Apple' },
]

// Only same-site paths are allowed as the "back to" target after sign-in (no open redirect).
export function safeNext(next, fallback = '/') {
  const s = typeof next === 'string' ? next.trim() : ''
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\') || /[\u0000-\u001f]/.test(s)) return fallback
  return s
}

// Where the magic link / OAuth provider returns to. Must match an entry in Supabase Auth -> URL Configuration
// (see docs/auth-flyer-dedup/DEPLOY.md: https://highenergygrok.vercel.app/** and http://localhost:5173/**).
export function authRedirectUrl(origin, next) {
  const base = String(origin || '').replace(/\/+$/, '')
  return `${base}/signin?next=${encodeURIComponent(safeNext(next))}`
}

export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(s || '').trim())

export function friendlyAuthError(err) {
  const m = String(err?.message || err || '')
  if (/rate limit|too many|security purposes/i.test(m)) return 'Too many tries. Wait a minute and try again.'
  if (/provider is not enabled|unsupported provider/i.test(m)) return 'That sign-in option isn’t switched on yet. Use the email link.'
  if (/invalid.*email|email address.*invalid/i.test(m)) return 'That email address doesn’t look right.'
  if (/sign in to post|sign in first|jwt|not authenticated|42501/i.test(m)) return 'Please sign in again.'
  return m || 'Sign-in failed. Try again.'
}

export function userLabel(user) {
  if (!user) return 'Guest'
  const meta = user.user_metadata || {}
  return meta.full_name || meta.name || user.email || 'Signed in'
}
