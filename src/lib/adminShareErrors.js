// Human-readable messages for the admin share API (contract §0 items 9 and 13).
// 409 = conflict | needs_review | not_ready | not_approvable; 422 = no_flyer | event_not_shareable.
export const ERROR_STATUS = {
  validation: 400, unauthenticated: 401, unauthorized: 401, not_admin: 403, forbidden: 403,
  not_found: 404, conflict: 409, needs_review: 409, not_ready: 409, not_approvable: 409,
  no_flyer: 422, event_not_shareable: 422, not_configured: 500,
}

export const ERROR_MESSAGE = {
  unauthenticated: 'Sign in again to continue.',
  unauthorized: 'Sign in again to continue.',
  not_admin: 'Admins only.',
  forbidden: 'Admins only.',
  not_found: 'That set no longer exists.',
  conflict: 'This set is already posting, already posted, or already scheduled. It wasn’t sent again.',
  needs_review: 'A flyer or lineup changed since this was drafted. Check the order and caption, then try again.',
  not_ready: 'Approve the roundup first.',
  not_approvable: 'Only a roundup draft can be approved.',
  no_flyer: 'One of these events has no flyer, so it can’t be posted.',
  event_not_shareable: 'One of these events can’t be shared (it may be hidden, cancelled or postponed).',
  not_configured: 'Meta isn’t set up yet.',
  meta_not_configured: 'Meta isn’t set up yet.',
  meta_invalid: 'The Meta token was rejected. Check the system user in Business Manager.',
  meta_rate_limited: 'Instagram’s posting limit is used up. Try again later.',
  meta_timeout: 'Meta didn’t respond in time. Check the Page or Instagram before posting again.',
  meta_error: 'Meta couldn’t publish this post.',
}

const CODE_RE = /^(validation|not_found|conflict|needs_review|not_approvable|not_ready|no_flyer|event_not_shareable|not_configured|unauthenticated|unauthorized|forbidden|not_admin|meta_not_configured|meta_invalid|meta_rate_limited|meta_timeout|meta_error)\b/

export function parseErrorCode(msg, status) {
  const fromMsg = (String(msg || '').match(CODE_RE) || [])[1]
  if (fromMsg) return fromMsg
  if (status === 409) return 'conflict'
  if (status === 422) return 'no_flyer'
  if (status === 401) return 'unauthenticated'
  if (status === 403) return 'not_admin'
  return ''
}

export function explainError(code, fallback, status) {
  const c = code || parseErrorCode(fallback, status)
  if (c === 'validation') return (fallback && !/^validation\b/i.test(fallback) ? fallback : 'That request wasn’t valid.')
  if (c && ERROR_MESSAGE[c]) return ERROR_MESSAGE[c]
  if (status === 409) return ERROR_MESSAGE.conflict
  if (status === 422) return 'This event can’t be posted (no flyer, or it isn’t shareable).'
  return fallback || 'Something went wrong'
}

// /api/social/slide needs an admin token, so it must never be used as an <img src> or a bare ZIP fetch.
// Only public R2 URLs from POST /api/social/preview are safe to load as images.
export function publicSlideUrl(url) {
  const s = String(url || '').trim()
  if (!s || /\/api\/social\/slide(?:\?|$)/i.test(s)) return null
  return s
}
