// Friendly errors for the create flow (/create). The raw error always goes to the console for debugging; the user only
// sees one short line. Also: the client-side "title, date and venue are filled in" check before publishing.
import { parseErrorCode, SHARED_ERROR_COPY } from './errorCodes.js'

const GROK_CODES = new Set(['grok_auth', 'grok_quota', 'grok_rate_limit', 'grok_unavailable'])
const FILE_CODES = new Set(['type', 'size', 'duration', 'empty', 'none', 'heic', 'unreadable'])

export const CREATE_ERROR_TEXT = {
  offline: SHARED_ERROR_COPY.network,
  timeout: 'Reading the flyer took too long. Try again.',
  failed: 'Unable to gather event details.',
  sign_in: 'Please sign in again.',
  he_cannot_create: SHARED_ERROR_COPY.he_cannot_create,
  gate_unavailable: SHARED_ERROR_COPY.gate_unavailable,
  he_restricted: SHARED_ERROR_COPY.he_restricted,
  he_banned: SHARED_ERROR_COPY.he_banned,
  he_post_cap: SHARED_ERROR_COPY.he_post_cap,
  he_pending_limit: SHARED_ERROR_COPY.he_pending_limit,
  publish_failed: 'Couldn’t publish. Try again.',
  upload_failed: 'Couldn’t upload the flyer. Try again.',
  // the flyer reader (analyse-flyer) could not get an answer from xAI
  grok_auth: 'Flyer reader key isn’t working — the site owner needs to update the xAI key.',
  grok_quota: 'Flyer reader is out of xAI credits — top up at console.x.ai.',
  grok_rate_limit: 'Too many flyer reads right now — try again in a minute.',
  grok_unavailable: 'Flyer reader is temporarily down — try again shortly.',
}

// -> true when the browser says it has no connection
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false

const rawText = (err) => [err?.message, err?.details, err?.hint, err?.code].filter(v => typeof v === 'string' || typeof v === 'number').join(' ')

/**
 * Classify an error from the create flow.
 * phase: 'read' (analysing the flyer) | 'publish'
 * -> { kind, text } where kind is one of: cancelled, file, offline, timeout, sign_in, he_cannot_create,
 *    gate_unavailable, he_restricted, he_banned, he_post_cap, he_pending_limit, failed, publish_failed, upload_failed. text is '' for cancelled (show nothing).
 */
export function classifyCreateError(err, phase = 'read') {
  const msg = rawText(err)
  const code = typeof err?.code === 'string' ? err.code : ''
  if (err?.name === 'AbortError' || code === 'cancelled') return { kind: 'cancelled', text: '' }
  if (FILE_CODES.has(code)) return { kind: 'file', text: err.message } // the file checks already write plain messages
  // Grok (xAI) refused or failed: checked early so a 502 body that mentions a key / network never reads as sign-in / offline
  if (GROK_CODES.has(code)) return { kind: code, text: CREATE_ERROR_TEXT[code] }
  const gate = parseErrorCode(err)
  if (gate === 'he_cannot_create') return { kind: 'he_cannot_create', text: CREATE_ERROR_TEXT.he_cannot_create }
  if (gate === 'gate_unavailable') return { kind: 'gate_unavailable', text: CREATE_ERROR_TEXT.gate_unavailable }
  // abuse protection: account restricted / banned, daily cap, too many events waiting (before the generic 42501 -> sign in rule)
  if (gate === 'he_restricted' || gate === 'he_banned' || gate === 'he_post_cap' || gate === 'he_pending_limit') return { kind: gate, text: CREATE_ERROR_TEXT[gate] }
  if (code === 'sign_in' || gate === 'sign_in') return { kind: 'sign_in', text: CREATE_ERROR_TEXT.sign_in }
  if (gate === 'network' || isOffline() || /failed to fetch|networkerror|load failed|network request failed|ERR_INTERNET/i.test(msg)) {
    return { kind: 'offline', text: CREATE_ERROR_TEXT.offline }
  }
  if (/sign in|not authenticated|jwt|42501|row-level security/i.test(msg) || String(err?.status) === '401') {
    return { kind: 'sign_in', text: CREATE_ERROR_TEXT.sign_in }
  }
  if (phase === 'publish') {
    if (/upload/i.test(msg)) return { kind: 'upload_failed', text: CREATE_ERROR_TEXT.upload_failed }
    return { kind: 'publish_failed', text: CREATE_ERROR_TEXT.publish_failed }
  }
  if (err?.name === 'TimeoutError' || String(err?.status) === '504' || /timed? ?out|timeout|deadline/i.test(msg)) return { kind: 'timeout', text: CREATE_ERROR_TEXT.timeout }
  return { kind: 'failed', text: CREATE_ERROR_TEXT.failed }
}

/** Log the raw error (never shown) and return the friendly {kind, text}. */
export function friendlyCreateError(err, phase = 'read') {
  const out = classifyCreateError(err, phase)
  if (out.kind !== 'cancelled') console.error(`[create:${phase}] ${out.kind}`, err)
  return out
}

// ---- required fields before publishing ---------------------------------------------------------------------
const blank = (v) => !String(v ?? '').trim()

/**
 * Title, date and venue must be filled before publishing. `form` is the effective form (dates list applied).
 * -> { title?, event_date?, venue? } with a short message per missing field; {} when all are filled.
 */
export function missingRequired(form) {
  const e = {}
  if (blank(form?.title)) e.title = 'Add the title'
  if (blank(form?.event_date)) e.event_date = 'Add the date'
  if (blank(form?.venue)) e.venue = 'Add the venue'
  return e
}

export function missingSummary(missing) {
  const names = [['title', 'title'], ['event_date', 'date'], ['venue', 'venue']].filter(([k]) => missing?.[k]).map(([, n]) => n)
  if (!names.length) return ''
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return `Add the ${list} before publishing.`
}
