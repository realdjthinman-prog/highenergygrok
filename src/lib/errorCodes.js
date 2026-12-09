// ONE parser for the stable error codes of the roles / access / badges and the social-import backends.
// RPCs (supabase-js): the code is in error.details. /api responses: {code} (roles) or {error} (social-import endpoints).
// The OAuth callback redirects with ?error=<code>. Codes that both features share (sign_in, he_cannot_create,
// gate_unavailable, network) have their copy here, so the wording can't drift apart. Each feature keeps its own copy
// for its own codes, and its own error class (RoleError, ImportError).
export const SHARED_ERROR_COPY = {
  sign_in: 'Sign in first, then try again.',
  he_cannot_create: 'Only admins and approved promoters or venues can post or import events. Ask for access from your profile.',
  gate_unavailable: 'We couldn’t check your access just now. Give it a minute and try again.',
  network: 'You look offline. Check your connection and try again.',
  // account status + new-account approval (20261223000000_abuse_protection.sql)
  he_restricted: 'Your account is restricted: you can browse the site, but you can’t post or edit right now. If you think that’s a mistake, contact an admin.',
  he_banned: 'This account has been banned from posting and reserving. If you think that’s a mistake, contact an admin.',
  he_post_cap: 'You can post up to 10 new events every 24 hours, and you’ve reached that. Try again later.',
  he_pending_limit: 'You already have 3 events waiting for an admin to approve them. You can post more once one is approved.',
}

const CODE = /^[a-z][a-z_]+$/

/** -> the stable code, or '' when none can be found. */
export function parseErrorCode(err) {
  if (!err) return ''
  if (typeof err === 'string') return err
  const d = typeof err.details === 'string' ? err.details.trim() : ''
  if (d && /^[a-z_]+$/.test(d)) return d
  if (typeof err.code === 'string' && CODE.test(err.code)) return err.code
  if (typeof err.error === 'string' && CODE.test(err.error)) return err.error
  const m = String(err.message || '')
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'network'
  return ''
}
