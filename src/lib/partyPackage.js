// Party packages (the Birthday Package): the pure rules, shared by the API, the pages and the tests. No I/O.
// A package is an ordinary ticket tier with a "package" block: { type: 'birthday' | 'celebration', slug, seats, needs: { honoree, birthday, photo, names } }.
// The database (supabase/deploy/birthday-packages) enforces the same cutoff, split and limits; these helpers are what the screens show.

export const PACKAGE_SEATS_MAX = 10
export const PROCESS_DAYS = 2            // business days: the cutoff before the night and the time to make the flyer
export const PACKAGE_TYPES = {
  birthday: { label: 'Birthday Package', short: 'Birthday', slug: 'birthday', occasion: 'birthday' },
  celebration: { label: 'Celebration Package', short: 'Celebration', slug: 'celebration', occasion: 'celebration' },
}
// the word a package's links, headings and previews use: 'celebration' only for a celebration package, else 'birthday'
export const packageOccasion = (type) => (String(type || '').toLowerCase() === 'celebration' ? 'celebration' : 'birthday')
// a package booking (tkt_party_json / share / invite info carries package_type) -> 'birthday' | 'celebration'
export const packageOccasionOf = (pkg) => packageOccasion(pkg?.package_type)
const SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/
// the guest's note on a booking: optional, plain text, 120 characters at most (the API and the database enforce the same limit).
// The host sets the question per package ("Any special requests?" unless they change it) and can switch the note off.
export const NOTE_MAX = 120
export const NOTE_LABEL_MAX = 60
export const NOTE_LABEL_DEFAULT = 'Any special requests?'
// plain text: control characters and line breaks become spaces, runs of spaces collapse, trimmed, cut at max characters (code points)
export function cleanNote(v, max = NOTE_MAX) {
  if (typeof v !== 'string') return ''
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  return Array.from(s).slice(0, max).join('').trim()
}
// the count the counter shows (code points, the same unit as the database's char_length)
export const noteLength = (v) => Array.from(String(v ?? '')).length
// the note settings of a package block: { on, label }. A package saved before this existed has the note on with the default question.
export function noteOf(p) {
  const n = p && typeof p === 'object' && p.note && typeof p.note === 'object' ? p.note : {}
  return { on: n.on !== false, label: cleanNote(typeof n.label === 'string' ? n.label : '', NOTE_LABEL_MAX) || NOTE_LABEL_DEFAULT }
}

const isoDay = (v) => {                                   // 'YYYY-MM-DD' of a date / ISO string (the event's own calendar day, UTC like the database)
  const s = typeof v === 'string' ? v : v instanceof Date ? v.toISOString() : ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  return m ? m[0] : ''
}
const toUtc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)) }
const fromUtc = (dt) => dt.toISOString().slice(0, 10)
const weekday = (iso) => toUtc(iso).getUTCDay()           // 0 Sun .. 6 Sat

// n business days (Monday to Friday, no holidays) before / after a 'YYYY-MM-DD' day
export function businessDaysBefore(day, n = PROCESS_DAYS) {
  const iso = isoDay(day)
  if (!iso || !Number.isInteger(n) || n < 0 || n > 30) return ''
  const d = toUtc(iso); let c = 0
  while (c < n) { d.setUTCDate(d.getUTCDate() - 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) c++ }
  return fromUtc(d)
}
export function businessDaysAfter(day, n = PROCESS_DAYS) {
  const iso = isoDay(day)
  if (!iso || !Number.isInteger(n) || n < 0 || n > 30) return ''
  const d = toUtc(iso); let c = 0
  while (c < n) { d.setUTCDate(d.getUTCDate() + 1); const w = d.getUTCDay(); if (w !== 0 && w !== 6) c++ }
  return fromUtc(d)
}

// today in America/Detroit as 'YYYY-MM-DD'
export function detroitDay(now = Date.now()) {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
  return p
}

// the last day bookings are taken (11:59 PM Detroit time): 2 business days before the event's first day
export const packageCutoff = (eventDate) => businessDaysBefore(eventDate, PROCESS_DAYS)
export const bookingsClosed = (eventDate, now = Date.now()) => { const c = packageCutoff(eventDate); return !!c && detroitDay(now) > c }
// when a paid booking is due: 2 business days after the payment day, never after the night, never before the payment day
export function dueBy(paidDay, eventDate) {
  const after = businessDaysAfter(paidDay, PROCESS_DAYS); const night = isoDay(eventDate)
  if (!after) return ''
  const d = night && night < after ? night : after
  return d < isoDay(paidDay) ? isoDay(paidDay) : d
}

// "Tue, Jan 5" from a 'YYYY-MM-DD'
export function dayLabel(iso) {
  const s = isoDay(iso); if (!s) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(toUtc(s))
}

// the package block of a raw tier, cleaned; null when the tier is not a package
export function packageOf(tier) {
  const p = tier && typeof tier === 'object' ? tier.package : null
  if (!p || typeof p !== 'object') return null
  const seats = Math.floor(Number(p.seats))
  if (!Number.isFinite(seats) || seats < 1 || seats > PACKAGE_SEATS_MAX) return null
  const type = Object.hasOwn(PACKAGE_TYPES, p.type) ? p.type : 'birthday'
  const n = p.needs && typeof p.needs === 'object' ? p.needs : {}
  return { type, slug: cleanSlug(p.slug) || PACKAGE_TYPES[type].slug, seats,
    needs: { honoree: n.honoree !== false, birthday: n.birthday === true, photo: n.photo !== false, names: n.names === true }, note: noteOf(p) }
}
export const isPackageTier = (tier) => !!packageOf(tier)
export function cleanSlug(v) {
  const s = String(v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return SLUG.test(s) ? s : ''
}
export const packageTiers = (tiers) => (Array.isArray(tiers) ? tiers.filter(isPackageTier) : [])
export const tierBySlug = (tiers, slug) => packageTiers(tiers).find((t) => packageOf(t).slug === String(slug || '').toLowerCase()) || null

// what the editor writes for a package tier. quantity = packages per night x seats (the database counts seats). perNight '' = no limit.
export function packageTierFrom({ id, name, price, notes, seats, perNight, needs, note, slug, type = 'birthday' }) {
  const s = Math.min(PACKAGE_SEATS_MAX, Math.max(1, Math.floor(Number(seats) || 4)))
  const nn = Math.floor(Number(perNight))
  const t = { id, name: String(name || PACKAGE_TYPES[type]?.label || 'Package').trim(), price, ...(notes ? { notes } : {}), max_per_person: 1,
    package: { type, slug: cleanSlug(slug) || PACKAGE_TYPES[type].slug, seats: s,
      needs: { honoree: needs?.honoree !== false, birthday: needs?.birthday === true, photo: needs?.photo !== false, names: needs?.names === true }, note: noteOf({ note }) } }
  if (Number.isFinite(nn) && nn > 0) t.quantity = nn * s
  return t
}
// packages per night back out of a stored quantity (seats)
export function perNightOf(tier) {
  const p = packageOf(tier); const q = Number(tier?.quantity)
  return p && Number.isFinite(q) && q > 0 ? Math.floor(q / p.seats) : null
}
// the seat prices of a package (cents): even split, the remainder on entry 1
export function splitCents(totalCents, seats) {
  const n = Math.max(1, Math.floor(seats)); const base = Math.floor(totalCents / n)
  return Array.from({ length: n }, (_, i) => base + (i === 0 ? totalCents - base * n : 0))
}

export const STAGES = ['awaiting_payment', 'processing', 'flyer_review', 'live', 'cancelled', 'refunded']
export const STAGE_LABEL = {
  awaiting_payment: 'Waiting for payment', processing: 'Making your flyer', flyer_review: 'Flyer ready for your OK', live: 'Flyer is live',
  cancelled: 'Closed', refunded: 'Refunded',
}
// the share link of a package page
export const packagePath = (eventId, slug) => '/e/' + eventId + '/' + (cleanSlug(slug) || 'birthday')
// "Jasmine D." / "Keisha" -> first name for a title
export const firstName = (v) => String(v || '').trim().split(/\s+/)[0].slice(0, 40)
export const possessive = (n) => (/s$/i.test(n) ? n + "'" : n + "'s")

// the four steps the host sees on the confirmation (mockup 03): done / now / todo, with "Ready by" while the flyer is being made
export function packageSteps(p) {
  const stage = p?.stage
  const paid = stage === 'processing' || stage === 'flyer_review' || stage === 'live'
  const review = stage === 'flyer_review' || stage === 'live'
  const live = stage === 'live'
  const due = isoDay(p?.due_by)
  const paidDay = p?.paid_at ? detroitDay(Date.parse(p.paid_at)) : ''
  return [
    { key: 'paid', label: paid ? 'Paid' + (paidDay ? ' · ' + dayLabel(paidDay) : '') : 'Waiting for payment', state: paid ? 'done' : 'now' },
    { key: 'processing', label: 'Processing your photo and flyer', sub: due && !review ? 'Ready by ' + dayLabel(due) : '', state: review ? 'done' : paid ? 'now' : 'todo' },
    { key: 'review', label: 'Flyer ready for your OK', state: live ? 'done' : stage === 'flyer_review' ? 'now' : 'todo' },
    { key: 'live', label: 'Flyer & link are live', state: live ? 'done' : 'todo' },
  ]
}
// a booking still in processing after its due day
export const packageOverdue = (p, now = Date.now()) => p?.stage === 'processing' && !!isoDay(p?.due_by) && detroitDay(now) > isoDay(p.due_by)
