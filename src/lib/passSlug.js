// Pass link names (the "afro-jan7" in highenergy.app/afro-jan7). Shared by the New pass screen, the API (pass-create), the middleware (root
// short links) and the App's /:slug route, so all four agree on what can be a short link. The database has the same rules
// (supabase/migrations/20270110000000_pass_slug_guard.sql), which is the one that cannot be skipped.
//   - 2 to 30 characters: lower-case letters, numbers and dashes, starting with a letter or number (the old /p/<name> rule).
//   - never a top-level page or file of the site (create, calendar, tickets, admin, api, assets, privacy ...): those must keep working.
//   - never a name that looks official or like account / payment / support pages (highenergy, official, verify, login, refund ...),
//     so a link can't pose as the site itself.
// Lookalikes of OTHER links and of other events' names are refused by the database (it can see every link and event).

export const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,29}$/

// Top-level paths the site already answers (src/App.jsx routes, src/lib/seoHtml.js app routes, public/ files, vercel.json rewrites, the API).
export const RESERVED_SLUGS = Object.freeze([
  'about', 'account', 'admin', 'api', 'app', 'apps', 'assets', 'auth', 'calendar', 'callback', 'checkout', 'cities', 'city', 'claim', 'create', 'dashboard', 'dj', 'door',
  'e', 'email', 'event', 'events', 'faq', 'favicon', 'fonts', 'genre', 'genres', 'help', 'home', 'import', 'index', 'login', 'logout', 'me', 'memorial',
  'my-tickets', 'new', 'p', 'pass', 'pass-stats', 'passes', 'pay', 'privacy', 'privacy-policy', 'profile', 'promoter', 'rentals', 'reserve', 'reset-password',
  'refund-policy', 'refunds', 'robots', 'rsvp', 'search', 'settings', 'shares', 'signin', 'signout', 'signup', 'sitemap', 'static', 'support', 't', 'terms', 'terms-of-service',
  'this-weekend', 'ticket', 'tickets', 'unsubscribe', 'users', 'venue', 'venues', 'welcome', 'www', '_vercel', 'push-sw', 'sw', 'manifest', 'og-default',
])

// Words that would make a link look like the site, its staff or a payment page. Refused anywhere in the name ("highenergy-vip", "free-verify").
export const IMPERSONATION_WORDS = Object.freeze(['highenergy', 'high-energy', 'official', 'verify', 'verified', 'support', 'admin', 'staff', 'security',
  'login', 'signin', 'password', 'refund', 'billing', 'paypal', 'cashapp', 'venmo', 'zelle', 'stripe', 'giveaway-winner', 'winner'])

// Undo the usual digit-for-letter swaps, so "afr0-jan7" and "afro-jan7" compare equal (used by the database too, with the same table).
const SWAPS = { 0: 'o', 1: 'l', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', 9: 'g' }
export function skeleton(slug) {
  return String(slug || '').toLowerCase().replace(/[01345789]/g, (c) => SWAPS[c] || c).replace(/i/g, 'l').replace(/-+/g, '')
}

// "" when the name may be used, else the reason (shown under the field and returned by the API).
export function slugProblem(raw) {
  const s = String(raw ?? '').trim().toLowerCase()
  if (!SLUG_RE.test(s) || /--/.test(s) || s.endsWith('-')) return 'Use 2 to 30 letters, numbers or dashes'
  if (RESERVED_SLUGS.includes(s)) return 'That name is a page of the site. Pick another'
  const flat = s.replace(/-/g, '')
  if (IMPERSONATION_WORDS.some((w) => flat.includes(w.replace(/-/g, '')))) return 'That name looks official. Pick another'
  return ''
}

// A path that could be a root short link: one segment, the right shape, not reserved. Anything else is left to the normal routes.
export function rootSlugOf(path) {
  const m = /^\/([A-Za-z0-9-]{2,30})\/?$/.exec(String(path || ''))
  if (!m) return ''
  const s = m[1].toLowerCase()
  return slugProblem(s) ? '' : s
}

// Where a named link lives: highenergy.app/<name>. A token link (32 characters, one person) keeps /p/<token>.
export const passPath = (key) => (SLUG_RE.test(String(key || '')) && !slugProblem(key) ? '/' + key : '/p/' + key)
