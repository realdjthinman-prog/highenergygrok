import { formInstants } from './tz.js'
import { cleanTiers } from './tiers.js'
import { parseNames } from './lineup.js'
import { externalUrl } from './url.js'

// Fields the owner can edit (event page and My events). Must stay a subset of he_editable_columns() in 20261209000000_auth_ownership.sql.
// The lineup (DJs, promoters) and the ticket tiers are edited as lists, see formFromEvent / editRequest below.
export const EDIT_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'event_date', label: 'Date', type: 'date' },
  { key: 'start_time', label: 'Starts', type: 'time' },
  { key: 'end_time', label: 'Ends', type: 'time' },
  { key: 'venue', label: 'Venue' },
  { key: 'venue_address', label: 'Address' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'ticket_url', label: 'Ticket link', type: 'url' },
  { key: 'age_restriction', label: 'Age' },
  { key: 'dress_code', label: 'Dress code' },
  { key: 'category', label: 'Category' },
  { key: 'description', label: 'Description', type: 'textarea' },
]
export const STATUS_CHOICES = [
  { value: 'active', label: 'On' },
  { value: 'postponed', label: 'Postponed' },
  { value: 'cancelled', label: 'Cancelled' },
]

const norm = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim())
const dayOf = (v) => (norm(v) ? String(v).slice(0, 10) : null) // live event_date is a midnight-UTC timestamptz
const timeOf = (v) => (norm(v) ? String(v).slice(0, 5) : null) // db 'HH:MM:SS' vs input 'HH:MM'

export function formFromEvent(ev) {
  const f = {}
  for (const { key, type } of EDIT_FIELDS) f[key] = type === 'time' ? timeOf(ev?.[key]) || '' : type === 'date' ? dayOf(ev?.[key]) || '' : ev?.[key] ?? ''
  f.status = ['active', 'postponed', 'cancelled'].includes(ev?.status) ? ev.status : 'active'
  f.status_reason = ev?.status_reason ?? ''
  return f
}

// -> only the changed fields, '' -> null; recomputes starts_at / ends_at when the date or times change.
export function editPatch(ev, form) {
  const patch = {}
  for (const { key, type } of EDIT_FIELDS) {
    const conv = type === 'time' ? timeOf : type === 'date' ? dayOf : norm
    const before = conv(ev?.[key]), after = conv(form[key])
    if (before !== after) patch[key] = after
  }
  if (key_changed(patch, 'title') && !patch.title) delete patch.title // a title can't be blanked
  if ((form.status || 'active') !== (ev?.status || 'active')) patch.status = form.status
  if (isOff(form.status) && norm(form.status_reason) !== norm(ev?.status_reason)) patch.status_reason = norm(form.status_reason)
  if ('event_date' in patch || 'start_time' in patch || 'end_time' in patch) {
    const date = patch.event_date ?? dayOf(ev?.event_date)
    if (!date) delete patch.event_date
    else {
      const { startsAt, endsAt } = formInstants(date, form.start_time, form.end_time, ev?.event_tz || 'America/Detroit')
      patch.starts_at = startsAt; patch.ends_at = endsAt
    }
  }
  return patch
}
function key_changed(p, k) { return Object.prototype.hasOwnProperty.call(p, k) }

const isOff = (s) => s === 'cancelled' || s === 'postponed'
// Cancelling or postponing needs a reason (as in the original); update_event refuses without one.
export function reasonMissing(ev, form) {
  return isOff(form?.status) && form.status !== (ev?.status || 'active') && !norm(form?.status_reason)
}

export function ownerState(ev) {
  if (ev?.removed_at || ev?.status === 'removed') return 'removed'
  return ev?.status === 'cancelled' || ev?.status === 'postponed' ? ev.status : 'live'
}

// ───────────── lists: DJs / lineup, promoters, ticket tiers ─────────────
// Lists are edited as text, one name per line (a single line with commas / semicolons / | is split on those, for pasted lists).
export function namesFromText(text) {
  const t = String(text ?? '').replace(/\r/g, '')
  const parts = t.includes('\n') ? t.split('\n') : t.split(/[,;|]+/)
  const out = []
  for (const p of parts) { const n = p.trim(); if (n && !out.some(x => x.toLowerCase() === n.toLowerCase())) out.push(n) }
  return out
}
export const textFromNames = (names) => (Array.isArray(names) ? names : []).map(n => (typeof n === 'string' ? n : n?.name)).filter(Boolean).join('\n')
const namesKey = (list) => list.map(n => n.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).join('|')

// events.ticket_pricing_tiers is a json array (or json text) of {name, price, quantity}
export function tiersOf(ev) {
  let t = ev?.ticket_pricing_tiers
  if (typeof t === 'string') { try { t = JSON.parse(t) } catch { t = [] } }
  return cleanTiers(t)
}
const tierRow = (t) => ({ name: t.name || '', price: t.price ?? '', quantity: t.quantity ?? '' })

// The lists as they are saved right now. `people` (optional) = { entertainers: [name], promoters: [name] } read from
// event_people (what the card shows); without it the text columns are used.
export function currentLineup(ev, people = {}) {
  const ent = people.entertainers?.length ? people.entertainers : parseNames(ev?.performers ?? ev?.entertainers).map(n => (typeof n === 'string' ? n : n.name))
  const pro = people.promoters?.length ? people.promoters : (Array.isArray(ev?.organizers) && ev.organizers.length ? ev.organizers : parseNames(ev?.promoter).map(n => (typeof n === 'string' ? n : n.name)))
  return { entertainers: ent, promoters: pro }
}

// Everything the form shows, from the saved event. -> the same shape the form edits.
export function fullFormFromEvent(ev, people = {}) {
  const f = formFromEvent(ev)
  const l = currentLineup(ev, people)
  f.entertainers = textFromNames(l.entertainers)
  f.promoters = textFromNames(l.promoters)
  f.tiers = tiersOf(ev).map(tierRow)
  return f
}

// -> { title?: msg, event_date?: msg, start_time?, end_time?, ticket_url?, tiers?: msg } ; {} when the form can be saved.
// Start time stays optional: leaving it empty saves a date-only event (no start time is ever made up).
export function validateEventForm(form) {
  const e = {}
  if (!norm(form.title)) e.title = 'Add a title'
  const d = norm(form.event_date)
  if (!d) e.event_date = 'Pick the date'
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) e.event_date = 'That date is not valid'
  for (const k of ['start_time', 'end_time']) {
    const v = norm(form[k])
    if (v && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) e[k] = 'Use a time like 9:00 PM'
  }
  if (norm(form.ticket_url) && !externalUrl(form.ticket_url)) e.ticket_url = 'That does not look like a web address'
  for (const t of Array.isArray(form.tiers) ? form.tiers : []) {
    const p = t?.price
    if (p !== '' && p !== null && p !== undefined && !(Number.isFinite(Number(p)) && Number(p) >= 0)) { e.tiers = 'A ticket price must be a number, 0 or more'; break }
    const q = t?.quantity
    if (q !== '' && q !== null && q !== undefined && !(Number.isFinite(Number(q)) && Number(q) > 0)) { e.tiers = 'A ticket quantity must be a number above 0'; break }
  }
  return e
}

// What to send to edit_event: { patch, lineup } with only what changed (lineup = null when neither list changed).
// `people` = the lists as they were when the form opened (currentLineup). starts_at / ends_at follow date + start time + end time
// in the event's timezone (lib/tz.js); a cleared start time sends null for both.
export function editRequest(ev, form, people = {}) {
  const patch = editPatch(ev, form)
  const after = cleanTiers(form.tiers), before = tiersOf(ev)
  if (JSON.stringify(after) !== JSON.stringify(before)) patch.ticket_pricing_tiers = after
  const was = currentLineup(ev, people)
  const lineup = {}
  const ent = namesFromText(form.entertainers), pro = namesFromText(form.promoters)
  if (namesKey(ent) !== namesKey(was.entertainers)) lineup.entertainers = ent
  if (namesKey(pro) !== namesKey(was.promoters)) lineup.promoters = pro
  return { patch, lineup: Object.keys(lineup).length ? lineup : null }
}
export const hasChanges = (req) => Object.keys(req.patch).length > 0 || !!req.lineup

// ───────────── what the flyer analysis said ─────────────
// events.primary_extracted = {event, people, venue, ai}; `ai` is the analysis as it was read from the flyer (the posting form's
// fields, or the full analysis on a re-read). -> { fields: {formKey: text}, entertainers?: [...], promoters?: [...] } or null for
// events posted before the analysis was kept (legacy events) or without one.
export function analysedValues(ev) {
  const ai = ev?.primary_extracted?.ai
  if (!ai || typeof ai !== 'object') return null
  const fields = {}
  for (const { key, type } of EDIT_FIELDS) {
    const v = norm(ai[key])
    if (v) fields[key] = type === 'time' ? timeOf(v) : type === 'date' ? dayOf(v) : v
  }
  const out = { fields }
  const names = (v) => (Array.isArray(v) ? v : []).map(n => String(n && typeof n === 'object' ? n.name : n ?? '').trim()).filter(Boolean)
  if (Array.isArray(ai.entertainers)) out.entertainers = names(ai.entertainers)
  const pro = Array.isArray(ai.promoters) ? names(ai.promoters) : norm(ai.promoter) ? [norm(ai.promoter)] : null
  if (pro) out.promoters = pro
  return Object.keys(fields).length || out.entertainers || out.promoters ? out : null
}

// The event row as the app holds it after a successful edit_event: the saved fields (and the lists) replace the old ones;
// everything else (the flyer, a chosen cover, counts) stays. `row` = what edit_event returned (may be null).
export function applySaved(ev, row, patch, lineup) {
  const next = { ...ev }
  for (const k of Object.keys(patch || {})) next[k] = row && k in row ? row[k] : patch[k]
  if (lineup?.entertainers) next.performers = lineup.entertainers.map(name => ({ name }))
  if (lineup?.promoters) { next.organizers = lineup.promoters; next.promoter = lineup.promoters[0] ?? null }
  return next
}
