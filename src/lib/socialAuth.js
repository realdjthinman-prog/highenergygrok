// Social sign-in (Google, Facebook, Apple, X) and phone (SMS code): which buttons to show, in what order, and how a failed or cancelled return reads.
// Pure helpers (no Supabase import, no React) so node tests can load them.
import { friendlyAuthError, safeNext } from './authCore.js'

// Order shown by default. "key" is ours; "settingsKeys" are the names Supabase Auth lists in GET /auth/v1/settings (external map),
// in preference order; the first one that is switched on is also the provider id passed to signInWithOAuth().
// X: Supabase now has "X / Twitter (OAuth 2.0)" with id "x" and keeps the older "twitter" (OAuth 1.0a, to be deprecated).
// Prefer "x" when it is on; fall back to "twitter" so whichever one the owner switches on works.
export const SOCIAL_PROVIDERS = [
  { key: 'google', label: 'Continue with Google', settingsKeys: ['google'] },
  { key: 'facebook', label: 'Continue with Facebook', settingsKeys: ['facebook'], scopes: 'email public_profile' },
  { key: 'apple', label: 'Continue with Apple', settingsKeys: ['apple'] },
  { key: 'x', label: 'Continue with X', settingsKeys: ['x', 'twitter'] },
]

export const PHONE_LABEL = 'Continue with phone'

// settings = the JSON from /auth/v1/settings. Anything other than an explicit true counts as off.
export function enabledProviders(settings) {
  const ext = settings && typeof settings === 'object' && settings.external && typeof settings.external === 'object' ? settings.external : null
  if (!ext) return []
  const out = []
  for (const p of SOCIAL_PROVIDERS) {
    const id = p.settingsKeys.find(k => ext[k] === true)
    if (id) out.push({ key: p.key, id, label: p.label, ...(p.scopes ? { scopes: p.scopes } : {}) })
  }
  // Phone (SMS code) is not an OAuth provider: it has no redirect, so it carries kind 'phone' and always sits last.
  if (ext.phone === true) out.push({ key: 'phone', id: 'phone', kind: 'phone', label: PHONE_LABEL })
  return out
}

// ---- Meta (Facebook / Instagram) visitors ----
export const META_UTM_SOURCES = ['facebook', 'instagram', 'fb', 'ig', 'meta']
export const META_REFERRER_DOMAINS = ['facebook.com', 'instagram.com'] // also matches l.facebook.com, lm.facebook.com, m.facebook.com, l.instagram.com
export const META_VISIT_KEY = 'he_from_meta'

const hostMatches = (host, domain) => host === domain || host.endsWith('.' + domain)

export function referrerIsMeta(referrer) {
  try {
    const host = new URL(String(referrer || '')).hostname.toLowerCase()
    return META_REFERRER_DOMAINS.some(d => hostMatches(host, d))
  } catch { return false }
}

// The Facebook / Instagram / Messenger in-app browser (a webview). Google refuses OAuth sign-in inside embedded webviews
// ("disallowed_useragent"), so the Google button is left out there.
export const isMetaInAppBrowser = (userAgent) => /\b(FBAN|FBAV|FB_IAB|FBIOS|FBSS|Instagram)\b/i.test(String(userAgent || ''))

// search = location.search. fbclid is added by Facebook / Instagram to every outbound link.
export function isMetaVisit({ search = '', referrer = '', userAgent = '' } = {}) {
  let q
  try { q = new URLSearchParams(search) } catch { q = new URLSearchParams('') }
  if ((q.get('fbclid') || '').trim()) return true
  const utm = (q.get('utm_source') || '').trim().toLowerCase()
  if (utm && META_UTM_SOURCES.includes(utm)) return true
  if (referrerIsMeta(referrer)) return true
  return isMetaInAppBrowser(userAgent)
}

// Remember the signal for the rest of the tab session (the visitor may click around before signing in). Never clears it.
export function captureMetaVisit({ search, referrer, userAgent, storage } = {}) {
  if (!isMetaVisit({ search, referrer, userAgent })) return false
  try { storage?.setItem(META_VISIT_KEY, '1') } catch { /* private mode: the live signals still apply to this page load */ }
  return true
}
export function cameFromMeta(storage) {
  try { return storage?.getItem(META_VISIT_KEY) === '1' } catch { return false }
}

// Final list for the screen: Facebook first for Meta visitors, otherwise the default order; Google dropped inside Meta's own browser.
export function orderProviders(list, { meta = false, userAgent = '' } = {}) {
  let out = Array.isArray(list) ? list.slice() : []
  if (isMetaInAppBrowser(userAgent)) out = out.filter(p => p.key !== 'google')
  if (meta) out.sort((a, b) => (b.key === 'facebook') - (a.key === 'facebook'))
  return out
}

// ---- runtime settings (which providers are switched on in the Supabase dashboard) ----
// get() resolves to the enabled providers. A failed or slow request resolves to [] (no social buttons; email + password still works).
export function createProviderSettings({ fetchFn, url, anonKey, ttlMs = 5 * 60 * 1000, failTtlMs = 60 * 1000, timeoutMs = 4000, now = () => Date.now() }) {
  let cached = null // { at, ttl, list }
  let inflight = null
  const fresh = () => cached && now() - cached.at < cached.ttl
  async function load() {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null
    try {
      const res = await fetchFn(url, { headers: { apikey: anonKey }, signal: ctl?.signal })
      if (!res.ok) throw new Error('settings ' + res.status)
      cached = { at: now(), ttl: ttlMs, list: enabledProviders(await res.json()) }
    } catch {
      cached = { at: now(), ttl: failTtlMs, list: [] }
    } finally { if (timer) clearTimeout(timer) }
    return cached.list
  }
  return {
    peek: () => (fresh() ? cached.list : null),
    get() {
      if (fresh()) return Promise.resolve(cached.list)
      if (!inflight) inflight = load().finally(() => { inflight = null })
      return inflight
    },
    clear() { cached = null },
  }
}

// ---- coming back from the provider ----
// Supabase sends failures back to the redirect URL as ?error=...&error_code=...&error_description=... (query or #fragment).
export function oauthReturnProblem({ search = '', hash = '' } = {}) {
  let q, h
  try { q = new URLSearchParams(search) } catch { q = new URLSearchParams('') }
  try { h = new URLSearchParams(String(hash).replace(/^#/, '')) } catch { h = new URLSearchParams('') }
  const get = (k) => q.get(k) || h.get(k) || ''
  const error = get('error'), code = get('error_code'), desc = get('error_description')
  if (!error && !code && !desc) return null
  if (code === 'otp_expired' || /expired/i.test(desc)) return { kind: 'expired', message: 'That sign-in link has expired. Try again.' }
  if (code === 'email_not_found' || /error getting user email|no email|email.*(not (found|provided|shared)|missing|required)/i.test(desc)) {
    return { kind: 'no_email', message: 'That account didn’t share an email address with us, so we can’t create your account from it. Choose another option, or sign up with your email and a password.' }
  }
  if (code === 'signup_disabled' || /signups? not allowed/i.test(desc)) return { kind: 'failed', message: 'New accounts can’t be created right now. Please try again later.' }
  if (/^(access_denied|user_cancelled_authorize|user_cancelled_login|consent_required|login_required)$/i.test(error) || /denied|cancel/i.test(desc)) {
    return { kind: 'cancelled', message: 'You cancelled the sign-in. Pick an option to try again, or use your email and password.' }
  }
  if (code === 'identity_already_exists' || code === 'email_exists' || /already (exists|registered|linked)/i.test(desc)) {
    return { kind: 'failed', message: 'An account with that email already exists. Sign in with your email and password, or reset your password.' }
  }
  const text = friendlyAuthError({ message: desc || error, code })
  return { kind: 'failed', message: 'Sign-in didn’t finish. ' + text }
}

// After /auth/v1/authorize Supabase returns to /signin?next=... on the same origin. If that URL is not on Supabase's redirect allow-list
// the person lands on the Site URL instead (with the session in the #fragment). We keep the target in sessionStorage so we can still
// send them on. Only used when the page we landed on carries tokens.
export const OAUTH_NEXT_KEY = 'he_oauth_next'
export const OAUTH_NEXT_MAX_AGE_MS = 15 * 60 * 1000

export function rememberOAuthNext(storage, next, at = Date.now()) {
  try { storage?.setItem(OAUTH_NEXT_KEY, JSON.stringify({ next: safeNext(next), at })) } catch { /* ignore */ }
}
export function forgetOAuthNext(storage) { try { storage?.removeItem(OAUTH_NEXT_KEY) } catch { /* ignore */ } }
export function takeOAuthNext(storage, at = Date.now()) {
  let raw = null
  try { raw = storage?.getItem(OAUTH_NEXT_KEY) } catch { return null }
  forgetOAuthNext(storage)
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    if (!v || typeof v.at !== 'number' || at - v.at > OAUTH_NEXT_MAX_AGE_MS || at < v.at - 1000) return null
    return safeNext(v.next, null)
  } catch { return null }
}
// True when this page load is Supabase handing a session back to us on a page other than /signin.
export function looksLikeOAuthReturn({ pathname = '', search = '', hash = '' } = {}) {
  if (pathname === '/signin') return false
  return /(^|[#&])access_token=/.test(hash) || /(^|[#&])refresh_token=/.test(hash) || /(^|[?&])code=[\w-]{8,}/.test(search)
}
