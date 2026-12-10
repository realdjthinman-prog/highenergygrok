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
const str = (v) => (typeof v === 'string' ? v.trim() : '')
const codeOf = (v) => (CODE.test(str(v)) ? str(v) : '')

/** -> the stable code, or '' when none can be found.
 *  RPCs (supabase-js): the code is a STRING in error.details. /api responses: {error: <code>, message, details?: {...}} or
 *  {code}. Share-out's /api bodies carry an OBJECT in details ({event_id} / {flyer_key}, the offending item), so an object
 *  details never counts as a code: it's skipped and the string fields are read (string `details`, then `code`, then `error`, same order as before).
 *  A string `details` only wins if it looks like a code, so a JSON-encoded object in details falls through too. */
export function parseErrorCode(err) {
  if (!err) return ''
  if (typeof err === 'string') return err
  const d = typeof err.details === 'string' ? codeOf(err.details) : ''
  if (d) return d
  const c = codeOf(err.code)
  if (c) return c
  const e = codeOf(err.error)
  if (e) return e
  const m = String(err.message || '')
  if (/failed to fetch|networkerror|load failed/i.test(m)) return 'network'
  return ''
}

/** Share-out "offending item": the first picked item that caused the error, from an /api body
 *  { error: 'not_shareable', details: { event_id } | { flyer_key } }, from a supabase-js RPC error's hint (JSON), or from a
 *  thrown ShareError carrying { event_id } / { flyer_key }. -> { event_id } | { flyer_key } | null. */
export function parseOffendingItem(err) {
  if (!err || typeof err !== 'object') return null
  const fromObj = (o) => {
    if (!o || typeof o !== 'object') return null
    if (typeof o.event_id === 'string' && o.event_id) return { event_id: o.event_id }
    if (typeof o.flyer_key === 'string' && o.flyer_key) return { flyer_key: o.flyer_key }
    return null
  }
  let d = err.details
  if (typeof d === 'string' && d.trim().startsWith('{')) { try { d = JSON.parse(d) } catch { d = null } }
  const fromDetails = fromObj(d)
  if (fromDetails) return fromDetails
  let h = err.hint
  if (typeof h === 'string' && h.startsWith('{')) { try { h = JSON.parse(h) } catch { h = null } }
  return fromObj(h) || fromObj(err)
}
