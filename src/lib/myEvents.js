import { formInstants } from './tz.js'
import { SELL_NEEDS_TIER, cleanTiers, hasTier, tiersForSave, tiersWithQuantities, withTierIds, TIER_NOTES_MAX, TIER_MAX } from './tiers.js'
import { parseNames } from './lineup.js'
import { externalUrl } from './url.js'
import { dateParts } from './eventTime.js'
import { validateCapacity, validatePerk } from './rsvp.js'
import { cleanTicketLinkCode, ticketLinkCodeProblem } from './ticketLinkCode.js'
import { catsFromEvent, categoryPatch } from './categories.js'

// Fields the owner can edit (event page and My events). Must stay a subset of he_editable_columns() (20261209000000_auth_ownership.sql;
// end_date and event_dates are added by 20261216000000_multi_date_range.sql). The dates list (event_dates) is edited as rows, see below.
// The lineup (DJs, promoters) and the ticket tiers are edited as lists, see formFromEvent / editRequest below.
export const EDIT_FIELDS = [
  { key: 'title', label: 'Title' },
  { key: 'event_date', label: 'Date', type: 'date' },
  { key: 'end_date', label: 'Last date (only if it runs several days)', type: 'date' },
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
  f.rsvp_enabled = ev?.rsvp_enabled === true            // free reservations (20261220000000_rsvp.sql)
  f.rsvp_capacity = ev?.rsvp_capacity == null ? '' : String(ev.rsvp_capacity)
  f.rsvp_perk = ev?.rsvp_perk ?? ''
  f.ticket_link_code = ev?.ticket_link_code ?? ''   // High Energy code for the outside ticket link (creator-entered)
  f.reserve_pay_later = ev?.reserve_pay_later === true
  return f
}

// ───────────── several dates: one event from the earliest to the latest date ─────────────
// events.event_dates = [{date, start_time, end_time, label}], events.end_date = the latest date. The form edits the list as rows
// (form.dates). With two or more dated rows the event's own date / start / end / last date come from the EARLIEST row, so the
// card, the feed and starts_at always follow the first date. Fewer than two rows = an ordinary event (event_dates null).
export const MAX_DATES = 20
const blankRow = () => ({ date: '', start_time: '', end_time: '', label: '' })
const rowOf = (p) => ({ date: dayOf(p?.date) || '', start_time: timeOf(p?.start_time) || '', end_time: timeOf(p?.end_time) || '', label: String(p?.label ?? '').trim() })
export const datesFromEvent = (ev) => dateParts(ev).map(rowOf)

// Form rows -> the list to save: dated rows only, earliest first; [] when fewer than two (then it is not a multi-date event).
export function datesList(rows) {
  const out = (Array.isArray(rows) ? rows : []).filter(r => norm(r?.date)).map(r => ({
    date: dayOf(r.date), start_time: timeOf(r.start_time), end_time: timeOf(r.end_time), label: String(r.label ?? '').trim(),
  }))
  out.sort((a, b) => a.date.localeCompare(b.date) || String(a.start_time || '99:99').localeCompare(String(b.start_time || '99:99')))
  return out.length >= 2 ? out : []
}

// The form with its dates list applied: the earliest row drives date / start / end, the latest row the last date.
export function effectiveForm(form) {
  const list = datesList(form?.dates)
  if (!list.length) return form
  const first = list[0], last = list[list.length - 1]
  return { ...form, event_date: first.date, start_time: first.start_time || '', end_time: first.end_time || '', end_date: last.date > first.date ? last.date : '' }
}

// "Printed on several dates": start the list from the date and times already on the form, plus one empty row.
export function addDateRow(form) {
  const rows = Array.isArray(form?.dates) && form.dates.length ? form.dates : [{ date: form?.event_date || '', start_time: form?.start_time || '', end_time: form?.end_time || '', label: '' }]
  return { ...form, dates: rows.length >= MAX_DATES ? rows : [...rows, blankRow()] }
}
// Removing a row; down to one row it goes back to the ordinary date + times fields (that row's values).
export function removeDateRow(form, i) {
  const rows = (form?.dates || []).filter((_, j) => j !== i)
  if (rows.length >= 2) return { ...form, dates: rows }
  const keep = rows[0] || blankRow()
  return { ...form, dates: [], event_date: keep.date || form.event_date, start_time: keep.start_time, end_time: keep.end_time, end_date: '' }
}

// -> only the changed fields, '' -> null; recomputes starts_at / ends_at when the date or times change.
export function editPatch(ev, rawForm) {
  const form = effectiveForm(rawForm)
  const patch = {}
  for (const { key, type } of EDIT_FIELDS) {
    const conv = type === 'time' ? timeOf : type === 'date' ? dayOf : norm
    const before = conv(ev?.[key]), after = conv(form[key])
    if (before !== after) patch[key] = after
  }
  const listAfter = datesList(rawForm?.dates), listBefore = datesList(datesFromEvent(ev))
  if (JSON.stringify(listAfter) !== JSON.stringify(listBefore)) patch.event_dates = listAfter.length ? listAfter : null
  if (key_changed(patch, 'title') && !patch.title) delete patch.title // a title can't be blanked
  if ((form.status || 'active') !== (ev?.status || 'active')) patch.status = form.status
  // RSVP: only sent when it changed, so events (and databases without the migration) never see these keys otherwise
  if ('rsvp_enabled' in rawForm && (rawForm.rsvp_enabled === true) !== (ev?.rsvp_enabled === true)) patch.rsvp_enabled = rawForm.rsvp_enabled === true
  if ('rsvp_capacity' in rawForm) {
    const capAfter = norm(rawForm.rsvp_capacity) === null ? null : Number(rawForm.rsvp_capacity)
    if (capAfter !== (ev?.rsvp_capacity ?? null)) patch.rsvp_capacity = capAfter
  }
  if ('rsvp_perk' in rawForm && norm(rawForm.rsvp_perk) !== norm(ev?.rsvp_perk)) patch.rsvp_perk = norm(rawForm.rsvp_perk)
  // High Energy code: only sent when it changed (so databases without the column never see the key otherwise)
  if ('ticket_link_code' in rawForm && cleanTicketLinkCode(rawForm.ticket_link_code) !== cleanTicketLinkCode(ev?.ticket_link_code)) patch.ticket_link_code = cleanTicketLinkCode(rawForm.ticket_link_code) || null
  // "Reserve · pay on use" (events.reserve_pay_later, ticket engine 01_seats_schema): only sent once the column exists on the row, so
  // saving never fails on a database without the engine SQL.
  if ('reserve_pay_later' in rawForm && ev && 'reserve_pay_later' in ev && (rawForm.reserve_pay_later === true) !== (ev.reserve_pay_later === true)) patch.reserve_pay_later = rawForm.reserve_pay_later === true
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
  return tiersWithQuantities(ev, cleanTiers(t))
}
// One editable tier row. id / currency / package ride along unchanged so an untouched list saves as it was; notes = the "fine print".
// (package: a Birthday Package tier must open in Edit as a package, or saving any other change would turn it back into a plain tier.)
const tierRow = (t) => ({ ...(t.id ? { id: t.id } : {}), name: t.name || '', price: t.price ?? '', ...(t.currency ? { currency: t.currency } : {}), notes: t.notes || '', quantity: t.quantity ?? '', ...(t.discount != null && t.discount !== '' ? { discount: t.discount } : {}), ...(t.max_per_person != null && t.max_per_person !== '' ? { max_per_person: t.max_per_person } : {}), ...(t.package && typeof t.package === 'object' ? { package: t.package } : {}) })
// A new row from "+ Tier" (the owner names it; a flyer-read tier may have only a price).
export const newTierRow = () => ({ name: '', price: '', notes: '', quantity: '', discount: '', _new: true })
export function moveTier(tiers, i, by) {
  const list = [...(Array.isArray(tiers) ? tiers : [])]
  const j = i + by
  if (i < 0 || j < 0 || i >= list.length || j >= list.length) return list
  ;[list[i], list[j]] = [list[j], list[i]]
  return list
}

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
  f.cats = catsFromEvent(ev)   // genres / occasions / themes (saved only when the categories SQL is applied: opts.categories)
  const l = currentLineup(ev, people)
  f.entertainers = textFromNames(l.entertainers)
  f.promoters = textFromNames(l.promoters)
  f.tiers = tiersOf(ev).map(tierRow)
  const rows = datesFromEvent(ev)
  f.dates = rows.length >= 2 ? rows : []
  return f
}

// -> { title?: msg, event_date?: msg, start_time?, end_time?, ticket_url?, tiers?: msg } ; {} when the form can be saved.
// Start time stays optional: leaving it empty saves a date-only event (no start time is ever made up).
export function validateEventForm(rawForm) {
  const form = effectiveForm(rawForm) // with a dates list, the earliest row is the event's date and times
  const e = {}
  if (!norm(form.title)) e.title = 'Add a title'
  const d = norm(form.event_date)
  if (!d) e.event_date = 'Pick the date'
  else if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) e.event_date = 'That date is not valid'
  for (const k of ['start_time', 'end_time']) {
    const v = norm(form[k])
    if (v && !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) e[k] = 'Use a time like 9:00 PM'
  }
  const eDay = norm(form.end_date)
  if (eDay) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(eDay) || Number.isNaN(Date.parse(`${eDay}T00:00:00Z`))) e.end_date = 'That date is not valid'
    else if (d && eDay < d && !datesList(form.dates).length) e.end_date = 'The last date is before the first'
  }
  const rows = (Array.isArray(form.dates) ? form.dates : []).filter(r => r && (norm(r.date) || norm(r.start_time) || norm(r.end_time) || norm(r.label)))
  if (rows.length > 1) {
    const timeOk = (v) => !norm(v) || /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(norm(v))
    if (rows.length > MAX_DATES) e.dates = `Up to ${MAX_DATES} dates`
    else if (rows.some(r => !norm(r.date) || !/^\d{4}-\d{2}-\d{2}$/.test(norm(r.date)) || Number.isNaN(Date.parse(`${norm(r.date)}T00:00:00Z`)))) e.dates = 'Pick a date for every row'
    else if (rows.some(r => !timeOk(r.start_time) || !timeOk(r.end_time))) e.dates = 'Use a time like 9:00 PM'
    else if (rows.some(r => String(r.label ?? '').length > 120)) e.dates = 'A label can be up to 120 characters'
  }
  const capProblem = validateCapacity(form.rsvp_capacity)
  if (capProblem) e.rsvp_capacity = capProblem
  const perkProblem = validatePerk(form.rsvp_perk)
  if (perkProblem) e.rsvp_perk = perkProblem
  if (norm(form.ticket_url) && !externalUrl(form.ticket_url)) e.ticket_url = 'That does not look like a web address'
  const codeProblem = 'ticket_link_code' in form ? ticketLinkCodeProblem(form.ticket_link_code) : ''
  if (codeProblem) e.ticket_link_code = codeProblem
  const tierRows = Array.isArray(form.tiers) ? form.tiers : []
  if (tierRows.length > TIER_MAX) e.tiers = `Up to ${TIER_MAX} tiers`
  for (const t of e.tiers ? [] : tierRows) {
    const named = String(t?.name ?? '').trim() !== ''
    // A tier with a price and no name is a door price the flyer printed (e.g. "$5 AT THE DOOR"): it is valid, whether or not it has fine print.
    // Only a tier the owner added in this session ("+ Tier") and left without a name, or fine print with neither name nor price, asks for a name.
    const hasPrice = String(t?.price ?? '').trim() !== ''
    if (!named && !hasPrice && (t?._new || String(t?.notes ?? '').trim())) { e.tiers = 'Give each tier a name'; break }
    if (!named && hasPrice && t?._new) { e.tiers = 'Give each tier a name'; break }
    if (String(t?.name ?? '').trim().length > 200) { e.tiers = 'A tier name can be up to 200 characters'; break }
    if (String(t?.notes ?? '').trim().length > TIER_NOTES_MAX) { e.tiers = `Fine print can be up to ${TIER_NOTES_MAX} characters`; break }
    const p = t?.price
    if (p !== '' && p !== null && p !== undefined && !(Number.isFinite(Number(p)) && Number(p) >= 0)) { e.tiers = 'A ticket price must be a number, 0 or more'; break }
    const q = t?.quantity
    if (q !== '' && q !== null && q !== undefined && !(Number.isFinite(Number(q)) && Number(q) > 0)) { e.tiers = 'A ticket quantity must be a number above 0'; break }
    const d = t?.discount
    if (d !== '' && d !== null && d !== undefined && !(Number.isFinite(Number(d)) && Number(d) >= 0 && (p === '' || p === null || p === undefined || Number(d) <= Number(p)))) { e.tiers = 'A discount must be 0 or more and not above the price'; break }
  }
  // Sell tickets needs at least one tier (a label alone counts). form.want_sell is the Edit screen's pending Sell switch (saved on Save).
  // Soft rule (user, 2026-12-12): an event that was LOADED with Sell already on and no tier is only warned; its other edits still save.
  // Only Sell newly turned on in this edit (form.sell_loaded_on !== true) with zero tiers blocks saving.
  if (form.want_sell === true && form.sell_loaded_on !== true && !hasTier(form.tiers)) e.tiers = SELL_NEEDS_TIER
  return e
}

// What to send to edit_event: { patch, lineup } with only what changed (lineup = null when neither list changed).
// `people` = the lists as they were when the form opened (currentLineup). starts_at / ends_at follow date + start time + end time
// in the event's timezone (lib/tz.js); a cleared start time sends null for both.
export function editRequest(ev, form, people = {}, opts = {}) {
  const patch = editPatch(ev, form)
  const after = tiersForSave(form.tiers, tiersOf(ev)), before = tiersOf(ev)
  // a changed list: every tier gets an id (kept from then on), so a reservation keeps pointing at the same tier after a reorder
  if (JSON.stringify(after) !== JSON.stringify(before)) patch.ticket_pricing_tiers = withTierIds(after, opts.rand)
  // opts.categories = the categories SQL is applied: only then may genres / occasions / themes go to edit_event
  Object.assign(patch, categoryPatch(ev, form.cats, opts.categories === true))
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
  // privacy step 12: the saved row carries the private per-tier quantities; keep them so Edit shows the numbers again
  if (row && typeof row === 'object' && 'ticket_tier_quantities' in row) next.ticket_tier_quantities = row.ticket_tier_quantities
  if (row && typeof row === 'object' && 'rsvp_capacity' in row) next.rsvp_capacity = row.rsvp_capacity   // the ticket total is host-only too (oversell.sql)
  if (lineup?.entertainers) next.performers = lineup.entertainers.map(name => ({ name }))
  if (lineup?.promoters) { next.organizers = lineup.promoters; next.promoter = lineup.promoters[0] ?? null }
  return next
}
