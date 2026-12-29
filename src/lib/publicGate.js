// Public visibility gate for High Energy events (user rule, 2026-12-17):
// An event cannot appear publicly on the site (upcoming feed, swipe deck, search, calendar, carousels, public lists)
// unless it has ALL THREE of: title, date, and venue.
// Events missing any of those three can still be created and shared with their media via direct link (/e/:id).
// Pure helpers (no React, no Supabase), node-tested.

export const DATE_MISSING_PLACEHOLDER = '1970-01-01'

const trimmed = (v) => String(v ?? '').trim()

export function hasPublicTitle(ev) {
  return trimmed(ev?.title).length > 0
}

export function hasPublicDate(ev) {
  if (!ev || typeof ev !== 'object') return false
  const raw = trimmed(ev.event_date)
  if (!raw || !/^\d{4}-\d{2}-\d{2}/.test(raw)) return false
  const day = raw.slice(0, 10)
  if (day === DATE_MISSING_PLACEHOLDER) return false
  if (ev.primary_extracted && typeof ev.primary_extracted === 'object' && ev.primary_extracted.date_missing === true && day === ev.primary_extracted.date_missing_placeholder) {
    return false
  }
  return true
}

// A venue counts when the event has a venue name OR a venue (street) address: a flyer that prints only the
// address, or whose venue name the reader missed, still clearly has a venue.
export function hasPublicVenue(ev) {
  return trimmed(ev?.venue).length > 0 || trimmed(ev?.venue_address).length > 0
}

/** Ordered list of missing required public-listing fields: subset of ['title', 'date', 'venue']. */
export function missingPublicFields(ev) {
  const out = []
  if (!hasPublicTitle(ev)) out.push('title')
  if (!hasPublicDate(ev)) out.push('date')
  if (!hasPublicVenue(ev)) out.push('venue')
  return out
}

/** True when the event may appear in public listings (feed, search, calendar, carousels). */
export function isPubliclyListable(ev) {
  if (ev?.hidden_by_reports === true) return false
  return missingPublicFields(ev).length === 0
}

/** Creator-only gate copy: e.g. "Add venue to list publicly", "Add date & venue to list publicly", or "" when public. */
export function linkOnlyGateText(ev) {
  const miss = missingPublicFields(ev)
  if (!miss.length) return ''
  if (miss.length === 1) return `Add ${miss[0]} to list publicly`
  if (miss.length === 2) return `Add ${miss[0]} & ${miss[1]} to list publicly`
  return `Add ${miss[0]}, ${miss[1]} & ${miss[2]} to list publicly`
}

/** First Edit Event section to open when the creator taps the link-only gate bar. */
export function firstMissingSection(ev) {
  const miss = missingPublicFields(ev)
  if (!miss.length) return ''
  if (miss[0] === 'title') return 'title'
  if (miss[0] === 'date') return 'when'
  return 'where'
}
