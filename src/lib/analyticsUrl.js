// What Vercel Web Analytics is allowed to record for a page view (the <Analytics beforeSend> hook in src/main.jsx).
//   - Secret-bearing paths are replaced by a placeholder, so a ticket link, claim link or view id never reaches Vercel:
//       /ticket/<token>, /claim/<token>, /t/<id>, /pay/<slug>, /door/link/<id>, /reserve/<id>
//   - Staff pages (/admin/*, /door/*) and the password reset page are not counted at all (null).
//   - The #hash is always dropped (auth tokens can arrive there). The query string is dropped except utm_* and `s` (share channel).
// Pure: no React, no network.
export const SECRET_PATHS = [
  [/^\/ticket\/[^/]+/, '/ticket/:token'],
  [/^\/claim\/[^/]+/, '/claim/:token'],
  [/^\/t\/[^/]+/, '/t/:id'],
  [/^\/pay\/[^/]+/, '/pay/:slug'],
  [/^\/reserve\/[^/]+/, '/reserve/:id'],
]
const SKIP = /^\/(admin|door|reset-password)(\/|$)/
const KEEP_PARAMS = /^(utm_(source|medium|campaign|content|term)|s)$/

// Returns the url to record, or null to skip the event. Bad input is passed through untouched (never throws).
export function scrubAnalyticsUrl(raw) {
  let u
  try { u = new URL(raw) } catch { return raw }
  if (SKIP.test(u.pathname)) return null
  for (const [re, to] of SECRET_PATHS) if (re.test(u.pathname)) { u.pathname = to; break }
  for (const k of [...u.searchParams.keys()]) if (!KEEP_PARAMS.test(k)) u.searchParams.delete(k)
  u.hash = ''
  return u.toString()
}

export function analyticsBeforeSend(event) {
  const url = scrubAnalyticsUrl(event?.url)
  return url === null ? null : { ...event, url }
}
