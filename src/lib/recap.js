// Past-event recap media & verified-attendee reviews helpers. Pure & node-tested.
import { eventStatus } from './eventTime.js'
import { MAX_UPLOAD_BYTES, UPLOAD_TYPES } from './mediaKeys.js'

export const VIBE_TAGS = ['Music', 'Crowd', 'Venue', 'Service', 'Energy']
export const REVIEW_MAX_CHARS = 600
export const CAPTION_MAX_CHARS = 300
export const RECAP_MAX_BYTES = MAX_UPLOAD_BYTES

const VIBE_MAP = new Map(VIBE_TAGS.map(t => [t.toLowerCase(), t]))

export function isPastEvent(ev, now = new Date()) {
  if (!ev || !ev.event_date) return false
  return eventStatus(ev, now) === 'past'
}

export function normalizeVibeTags(tags) {
  if (!Array.isArray(tags)) return []
  const seen = new Set()
  const out = []
  for (const raw of tags) {
    const canonical = VIBE_MAP.get(String(raw || '').trim().toLowerCase())
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical)
      out.push(canonical)
    }
  }
  return out.sort((a, b) => VIBE_TAGS.indexOf(a) - VIBE_TAGS.indexOf(b))
}

export function validateVibeTags(tags) {
  if (tags == null) return { ok: true, tags: [] }
  if (!Array.isArray(tags)) return { ok: false, error: 'Vibe tags must be a list', tags: [] }
  for (const raw of tags) {
    if (!VIBE_MAP.has(String(raw || '').trim().toLowerCase())) {
      return { ok: false, error: `Unknown vibe tag: ${String(raw).slice(0, 30)}`, tags: [] }
    }
  }
  return { ok: true, tags: normalizeVibeTags(tags) }
}

export function validateReviewInput({ rating, body = '', vibeTags = [] } = {}) {
  const r = Number(rating)
  if (!Number.isInteger(r) || r < 1 || r > 5) {
    return { ok: false, error: 'Pick a rating from 1 to 5 stars.' }
  }
  const trimmedBody = String(body || '').trim()
  if (trimmedBody.length > REVIEW_MAX_CHARS) {
    return { ok: false, error: `Keep your review under ${REVIEW_MAX_CHARS} characters.` }
  }
  const tv = validateVibeTags(vibeTags)
  if (!tv.ok) return { ok: false, error: tv.error }
  return {
    ok: true,
    value: {
      rating: r,
      body: trimmedBody || null,
      vibeTags: tv.tags,
    },
  }
}

export function summarizeReviews(reviews) {
  const list = Array.isArray(reviews) ? reviews : []
  let sum = 0
  let count = 0
  const vibeCounts = {}
  for (const r of list) {
    const n = Number(r?.rating)
    if (Number.isFinite(n) && n >= 1 && n <= 5) {
      sum += n
      count++
    }
    for (const tag of normalizeVibeTags(r?.vibe_tags || r?.vibeTags || [])) {
      vibeCounts[tag] = (vibeCounts[tag] || 0) + 1
    }
  }
  const avgRating = count > 0 ? Math.round((sum / count) * 100) / 100 : null
  const topVibes = Object.entries(vibeCounts)
    .sort((a, b) => b[1] - a[1] || VIBE_TAGS.indexOf(a[0]) - VIBE_TAGS.indexOf(b[0]))
    .map(([tag, n]) => ({ tag, count: n }))
  return { avgRating, reviewCount: count, vibeCounts, topVibes }
}

const RECAP_EXT_TYPES = [
  [/\.(jpe?g)$/, 'image/jpeg'],
  [/\.png$/, 'image/png'],
  [/\.webp$/, 'image/webp'],
  [/\.gif$/, 'image/gif'],
  [/\.mp4$/, 'video/mp4'],
  [/\.mov$/, 'video/quicktime'],
  [/\.webm$/, 'video/webm'],
  [/\.m4v$/, 'video/x-m4v'],
]

// Phone pickers (Android especially) sometimes hand over a real MP4/MOV with no type, a generic
// "application/octet-stream", or a type with codec parameters (video/mp4; codecs="...").
// Trust a known type; otherwise fall back to the file extension. A specific unsupported type
// (for example image/svg+xml or video/3gpp) is still rejected.
const GENERIC_TYPES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/download'])

function typeFromName(name) {
  for (const [re, mime] of RECAP_EXT_TYPES) if (re.test(name)) return mime
  return ''
}

export function validateRecapFile(file) {
  if (!file || typeof file !== 'object') return { ok: false, error: 'Choose a photo or video.' }
  const rawType = String(file.type || '').toLowerCase().split(';')[0].trim()
  const aliased = ({ 'video/mov': 'video/quicktime', 'video/x-quicktime': 'video/quicktime', 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg' })[rawType] || rawType
  const name = String(file.name || '').toLowerCase()
  let resolvedType = aliased
  if (!UPLOAD_TYPES[resolvedType] && GENERIC_TYPES.has(aliased)) resolvedType = typeFromName(name)
  else if (!UPLOAD_TYPES[resolvedType] && aliased.startsWith('video/') && /\.(mp4|mov|m4v|webm)$/.test(name)) {
    // e.g. video/3gpp reported for a file named .mp4
    resolvedType = typeFromName(name)
  }
  if (!UPLOAD_TYPES[resolvedType]) {
    return { ok: false, error: 'Use a JPG, PNG, WebP, GIF photo or MP4, MOV, WebM video.' }
  }
  const size = Number(file.size)
  if (!Number.isFinite(size) || size <= 0) {
    return { ok: false, error: 'That file appears to be empty.' }
  }
  if (size > RECAP_MAX_BYTES) {
    return { ok: false, error: 'Files can be up to 50 MB.' }
  }
  const mediaType = resolvedType.startsWith('video/') ? 'video' : 'image'
  return { ok: true, mediaType, contentType: resolvedType }
}

export function formatDuration(seconds) {
  const s = Number(seconds)
  if (!Number.isFinite(s) || s <= 0) return ''
  const mins = Math.floor(s / 60)
  const secs = Math.floor(s % 60)
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export function formatRecapBadge(stat) {
  if (!stat) return null
  const reviews = Number(stat.review_count || 0)
  const media = Number(stat.recap_media_count || 0)
  const avg = Number(stat.avg_rating)
  if (reviews <= 0 && media <= 0) return null
  const parts = []
  if (reviews > 0 && Number.isFinite(avg)) {
    parts.push(`★ ${avg.toFixed(1)} (${reviews})`)
  }
  if (media > 0) {
    parts.push(`${media} recap`)
  }
  return parts.join(' · ')
}

// Graceful degradation when event_recaps.sql has not been applied to prod yet
export function isRecapSchemaMissing(err) {
  if (!err) return false
  const code = String(err.code || '')
  const msg = String(err.message || err || '')
  return code === '42883' || code === '42P01' || code === 'PGRST202' || /could not find the function|does not exist/i.test(msg)
}

export const HIGHLIGHT_MAX_CHARS = 800
export const REPORT_DETAILS_MAX_CHARS = 300

export const RECAP_REPORT_REASONS = [
  { id: 'inappropriate', label: 'Inappropriate or explicit' },
  { id: 'abusive', label: 'Abusive or harassment' },
  { id: 'different_event', label: 'Different event' },
  { id: 'spam', label: 'Spam or unrelated promo' },
  { id: 'other', label: 'Other' },
]

export const RECAP_REPORT_REASON_LABELS = Object.fromEntries(
  RECAP_REPORT_REASONS.map(r => [r.id, r.label]),
)

export function validateManualHighlightInput({ rating = null, body = '', vibeTags = [], authorLabel = 'High Energy' } = {}) {
  const trimmedBody = String(body || '').trim()
  if (!trimmedBody) return { ok: false, error: 'Write the High Energy highlight review first.' }
  if (trimmedBody.length > HIGHLIGHT_MAX_CHARS) {
    return { ok: false, error: `Keep the highlight under ${HIGHLIGHT_MAX_CHARS} characters.` }
  }
  const label = String(authorLabel || '').trim() || 'High Energy'
  if (label.length > 60) {
    return { ok: false, error: 'Author label must be 60 characters or fewer.' }
  }
  let parsedRating = null
  if (rating !== null && rating !== undefined && rating !== '' && rating !== 0) {
    const n = Number(rating)
    if (!Number.isInteger(n) || n < 1 || n > 5) {
      return { ok: false, error: 'Pick a rating from 1 to 5 stars (or leave unrated).' }
    }
    parsedRating = n
  }
  const tv = validateVibeTags(vibeTags)
  if (!tv.ok) return { ok: false, error: tv.error }
  return {
    ok: true,
    value: {
      rating: parsedRating,
      body: trimmedBody,
      vibeTags: tv.tags,
      authorLabel: label,
    },
  }
}

export function validateRecapReportInput({ reason = '', details = '' } = {}) {
  const r = String(reason || '').trim().toLowerCase()
  if (!RECAP_REPORT_REASON_LABELS[r]) {
    return { ok: false, error: 'Choose a reason for your report.' }
  }
  const trimmed = String(details || '').trim()
  if (trimmed.length > REPORT_DETAILS_MAX_CHARS) {
    return { ok: false, error: `Keep details under ${REPORT_DETAILS_MAX_CHARS} characters.` }
  }
  return {
    ok: true,
    value: {
      reason: r,
      details: trimmed || null,
    },
  }
}

// Recap upload batch: a signed-in user can pick up to this many photos/videos at once.
export const RECAP_BATCH_MAX = 10

/**
 * Takes the files chosen in the picker plus how many are already selected.
 * Only the first RECAP_BATCH_MAX files of the whole selection are considered; extras are counted in `overLimit`.
 * Each considered file is validated on its own, so one bad file does not drop the good ones.
 * Returns { accepted: [{ file, mediaType }], rejected: [{ name, error }], overLimit }.
 */
export function selectRecapBatch(files, alreadySelected = 0) {
  const list = Array.from(files || [])
  const room = Math.max(0, RECAP_BATCH_MAX - Math.max(0, alreadySelected))
  const considered = list.slice(0, room)
  const accepted = []
  const rejected = []
  for (const file of considered) {
    const check = validateRecapFile(file)
    if (check.ok) accepted.push({ file, mediaType: check.mediaType })
    else rejected.push({ name: String(file?.name || 'File'), error: check.error })
  }
  return { accepted, rejected, overLimit: Math.max(0, list.length - room) }
}

