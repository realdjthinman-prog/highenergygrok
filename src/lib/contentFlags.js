// Content flags (migration 20261222000000_content_flags.sql, analyse-flyer `moderation`). Pure helpers, node-tested.
import { parseErrorCode } from './errorCodes.js'

export const CATEGORY_LABEL = {
  nudity_sexual: 'Nudity', violence_gore: 'Violence', hate_symbols: 'Hate', drugs_weapons_promo: 'Drugs / weapons',
  not_an_event_flyer: 'Not a flyer', minors_sexual_context: 'Minors',
  // report reasons
  nudity: 'Nudity', violence: 'Violence', hate: 'Hate', drugs_weapons: 'Drugs / weapons', minors: 'Minors', not_event: 'Not an event', spam: 'Spam', other: 'Other',
}

// Report reason chips (report_event p_reason). The order is what the sheet shows.
export const REPORT_REASONS = ['nudity', 'violence', 'hate', 'drugs_weapons', 'minors', 'not_event', 'spam']
export const STRIKE_LIMIT = 3

const LEVELS = ['none', 'low', 'high']

// analyse-flyer answer -> { level, flagged, readId, strikes, suspended }. An older edge function (no moderation) = none.
export function moderationOf(analysis) {
  const m = analysis?.moderation && typeof analysis.moderation === 'object' ? analysis.moderation : null
  let level = LEVELS.includes(m?.level) ? m.level : 'none'
  if (analysis?.blocked === true) level = 'high'
  return {
    level,
    flagged: Array.isArray(m?.flagged) ? m.flagged : [],
    readId: typeof m?.read_id === 'string' ? m.read_id : null,
    strikes: Number.isFinite(m?.strikes) ? m.strikes : null,
    suspended: m?.suspended === true,
  }
}

// p_event for submit_flyer with the read it came from (the server checks it is the caller's own; the key is never stored).
export function withModeration(pEvent, mod) {
  if (!mod?.readId) return pEvent
  return { ...pEvent, moderation_read_id: mod.readId }
}

// submit_flyer / analyse error -> which sheet to show (null = not a content error)
export function flagErrorKind(err) {
  const c = parseErrorCode(err)
  return { content_blocked: 'blocked', posting_suspended: 'suspended', rules_not_accepted: 'rules' }[c] || null
}

// One short line + a small note per sheet. strikes: the count after this upload, when known.
export function sheetCopy(kind, { strikes = null } = {}) {
  const left = Number.isFinite(strikes) ? Math.max(0, STRIKE_LIMIT - strikes) : null
  switch (kind) {
    case 'blocked': return {
      text: 'This upload breaks the content rules and can’t be posted.',
      note: left === 0 ? 'Posting is now paused on your account.' : left != null ? `Repeat violations remove posting access (${strikes}/${STRIKE_LIMIT}).` : 'Repeat violations remove posting access.',
    }
    case 'review': return { text: 'Posted for review', note: 'It goes live once an admin checks it.' }
    case 'suspended': return { text: 'Posting is paused on your account', note: 'Uploads broke the content rules. An admin can restore it.' }
    case 'rules': return { text: 'Agree to the content rules to post', note: '' }
    case 'reported': return { text: 'Thanks. We’ll take a look.', note: '' }
    default: return { text: '', note: '' }
  }
}

// My events row: an event hidden by moderation. -> 'review' | 'removed' | null
export function reviewState(ev) {
  const r = String(ev?.hidden_reason || '')
  if (ev?.removed_at && /^Removed: content rules/.test(r)) return 'removed'
  if (!ev?.removed_at && ev?.is_hidden && /^Under review/.test(r)) return 'review'
  return null
}

// my_content_standing -> the small badge on My events (null = nothing to show)
export function standingBadge(st) {
  if (!st) return null
  if (st.suspended) return { tone: 'red', label: 'Posting paused', kind: 'suspended' }
  if (st.strikes > 0) return { tone: 'amber', label: `${st.strikes}/${STRIKE_LIMIT}`, kind: 'strikes' }
  return null
}

// admin_list_flags rows -> cards: every report on one event is ONE card (reasons + count); AI / admin rows stay one card each.
export function groupFlags(rows) {
  const out = []
  const byEvent = new Map()
  for (const r of Array.isArray(rows) ? rows : []) {
    if (r.source === 'report' && r.event_id) {
      let g = byEvent.get(r.event_id)
      if (!g) { g = { ...r, key: `rep:${r.event_id}`, ids: [], reasons: [] }; byEvent.set(r.event_id, g); out.push(g) }
      g.ids.push(r.id)
      if (r.reason && !g.reasons.includes(r.reason)) g.reasons.push(r.reason)
    } else {
      out.push({ ...r, key: r.id, ids: [r.id], reasons: (Array.isArray(r.categories) ? r.categories : []).map(c => c?.category).filter(Boolean) })
    }
  }
  return out.map(g => ({ ...g, count: g.source === 'report' ? Math.max(g.ids.length, g.reports || 0) : 1 }))
}

export const flagLabels = (g) => g.reasons.map(r => CATEGORY_LABEL[r] || r)
