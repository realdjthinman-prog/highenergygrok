// Collapsible sections for the Create (step 3) and Edit forms. Pure (node-tested in formSections.test.mjs); the screen is
// components/FormSection.jsx. Fields that are nearly always right (title, date and time, venue) start closed and show one line
// with their current values; a section that has a missing required value or a validation error opens by itself.
//
// Only what is already in the form is summarised: nothing is guessed, filled in or given a generic label. An empty value shows
// as "Not set", never as a made-up default.
import { effectiveForm, datesList } from './myEvents.js'
import { cleanTiers, formatTier } from './tiers.js'
import { formatDay, formatTimeRange } from './eventTime.js'

export const SECTIONS = [
  { id: 'title', label: 'Title' },
  { id: 'when', label: 'Date & time' },
  { id: 'venue', label: 'Venue' },
  { id: 'lineup', label: 'Lineup' },
  { id: 'tickets', label: 'Tickets' },
  { id: 'rsvp', label: 'Free reservations' },
  { id: 'details', label: 'Details' },
  { id: 'status', label: 'Status' },
]
// Which sections start OPEN (the user's choice, 2026-12-09): Lineup and Tickets, where a flyer reading most often needs a look.
// Every other section starts closed and shows its one-line summary. A problem still opens any section by itself.
export const DEFAULT_OPEN_SECTIONS = new Set(['lineup', 'tickets'])
export const sectionStartsOpen = (id) => DEFAULT_OPEN_SECTIONS.has(id)

export const SECTION_LABEL = Object.fromEntries(SECTIONS.map(s => [s.id, s.label]))

// which section holds which field (error keys of validateEventForm / missingRequired included)
export const FIELD_SECTION = {
  title: 'title',
  event_date: 'when', end_date: 'when', start_time: 'when', end_time: 'when', dates: 'when',
  venue: 'venue', venue_address: 'venue', city: 'venue', state: 'venue',
  entertainers: 'lineup', promoters: 'lineup', promoter: 'lineup', matches: 'lineup',
  ticket_url: 'tickets', tiers: 'tickets', ticket_link_code: 'tickets',
  rsvp_enabled: 'rsvp', rsvp_capacity: 'rsvp', rsvp_perk: 'rsvp',
  age_restriction: 'details', dress_code: 'details', category: 'details', description: 'details',
  status: 'status', status_reason: 'status',
}

// error / missing maps ({field: message}) -> the Set of section ids that must be open
export function sectionsWithProblems(...maps) {
  const open = new Set()
  for (const m of maps) for (const [k, v] of Object.entries(m || {})) if (v && FIELD_SECTION[k]) open.add(FIELD_SECTION[k])
  return open
}

const t = (v) => String(v ?? '').trim()
export const NOT_SET = 'Not set'

export function titleSummary(form) { return t(form?.title) || NOT_SET }

// 'Sat, Dec 12 · 9 PM – 2 AM'; several printed dates: '3 dates · Fri, Dec 11 – Sun, Dec 13'; a last date: 'Fri, Dec 11 – Sun, Dec 13'
export function whenSummary(rawForm) {
  const list = datesList(rawForm?.dates)
  const f = effectiveForm(rawForm)
  const day = t(f?.event_date)
  if (!day) return NOT_SET
  const first = formatDay(day), last = t(f.end_date) && f.end_date > day ? formatDay(f.end_date) : ''
  const span = last ? `${first} – ${last}` : first
  if (list.length >= 2) return `${list.length} dates · ${span}`
  const time = formatTimeRange(f.start_time, f.end_time)
  return time ? `${span} · ${time}` : span
}

export function venueSummary(form) {
  const venue = t(form?.venue)
  const place = [t(form?.city), t(form?.state)].filter(Boolean).join(', ')
  if (!venue && !place) return NOT_SET
  return [venue, place].filter(Boolean).join(' · ')
}

// names -> 'DJ One, DJ Two +2'
export function namesSummary(names, max = 2) {
  const list = (Array.isArray(names) ? names : []).map(t).filter(Boolean)
  if (!list.length) return ''
  return list.length > max ? `${list.slice(0, max).join(', ')} +${list.length - max}` : list.join(', ')
}

// entertainers / promoters (arrays, or the form's one-name-per-line text) -> 'DJ One, DJ Two +1 · Promo Co'
const asList = (v) => (Array.isArray(v) ? v.map(x => (x && typeof x === 'object' ? x.name : x)) : String(v ?? '').split(/\r?\n/))
export function lineupSummary({ entertainers, promoters } = {}) {
  const out = [namesSummary(asList(entertainers)), namesSummary(asList(promoters), 1)].filter(Boolean)
  return out.length ? out.join(' · ') : NOT_SET
}

export function ticketsSummary({ ticket_url, tiers } = {}) {
  const prices = cleanTiers(tiers).map(formatTier)
  const out = [prices.length > 2 ? `${prices.slice(0, 2).join(', ')} +${prices.length - 2}` : prices.join(', '), t(ticket_url) ? 'Ticket link' : ''].filter(Boolean)
  return out.length ? out.join(' · ') : 'None listed'
}

export function rsvpSummary(form) {
  if (!form?.rsvp_enabled) return 'Off'
  const cap = t(form.rsvp_capacity)
  return cap ? `On · limit ${cap}` : 'On · no limit'
}

export function detailsSummary(form) {
  const out = [t(form?.age_restriction), t(form?.dress_code), t(form?.category), t(form?.description) ? 'Description' : ''].filter(Boolean)
  return out.length ? out.join(' · ') : 'Nothing added'
}

export function statusSummary(form) {
  const s = form?.status
  return s === 'cancelled' ? 'Cancelled' : s === 'postponed' ? 'Postponed' : 'On'
}

// Does the value of a closed section need a second look (the flyer reading was unsure)? Shown as a small "Check" tag on the
// header; the section still stays closed unless something is missing or invalid.
export function checkTags({ dateMeta, lowConf = () => false } = {}) {
  const tags = new Set()
  if (dateMeta && (dateMeta.needs_review || dateMeta.year_inferred || !dateMeta.tz)) tags.add('when')
  if (lowConf('title')) tags.add('title')
  if (lowConf('venue') || lowConf('address')) tags.add('venue')
  if (lowConf('ticket_url') || lowConf('ticket_pricing_tiers')) tags.add('tickets')
  return tags
}
