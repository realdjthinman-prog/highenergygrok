// Listing kit: turns one event into ready-to-paste copy for each outside event calendar (see listingSites.js).
// Pure (no React, no Supabase), so it is tested in listingKit.test.mjs. Times are America/Detroit unless the event carries its own zone.
import { SITES, siteById } from './listingSites.js'
import { SITE_ORIGIN, slugify } from './pageUrls.js'
import { eventTitle, cityFromAddress } from './text.js'
import { dateKey, firstDay, startOn, hm, minPriceLabel, formatPrice } from './eventTime.js'
import { entertainersOf } from './entertainers.js'
import { cityOf, venueOf } from './eventSeo.js'

export const DEFAULT_TZ = 'America/Detroit'

// ---- text helpers ----
export const clean = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const oneLine = (s) => clean(s).replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim()
export const wordCount = (s) => (String(s ?? '').trim().match(/\S+/g) || []).length

// Cut to at most max characters at a word boundary, with an ellipsis when something was cut.
export function clip(text, max) {
  const s = String(text ?? '')
  if (!max || s.length <= max) return s
  const cut = s.slice(0, Math.max(1, max - 1))
  const at = cut.lastIndexOf(' ')
  return (at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–—]+$/, '') + '…'
}
// Cut to at most n words (keeps line breaks of what survives), with an ellipsis when something was cut.
export function clipWords(text, n) {
  const s = String(text ?? '')
  const re = /\S+/g
  let m, count = 0, end = 0
  while ((m = re.exec(s))) { count++; if (count > n) return s.slice(0, end).replace(/[\s,;:.\-–—]+$/, '') + '…'; end = m.index + m[0].length }
  return s
}

// ---- when ----
const ymdParts = (key) => { const [y, m, d] = String(key).split('-').map(Number); return { y, m, d } }
const fmtUtc = (key, opts) => { const { y, m, d } = ymdParts(key); return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...opts }).format(new Date(Date.UTC(y, m - 1, d))) }
export const dateLongOf = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(key) ? fmtUtc(key, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '')
export const dateShortOf = (key) => (/^\d{4}-\d{2}-\d{2}$/.test(key) ? fmtUtc(key, { weekday: 'short', month: 'short', day: 'numeric' }) : '')
export const dateUsOf = (key) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return ''; const { y, m, d } = ymdParts(key); return String(m).padStart(2, '0') + '/' + String(d).padStart(2, '0') + '/' + y }
// "10:00 PM" (always with minutes: what most forms expect)
export function time12(t) {
  const v = hm(t)
  if (v === null) return ''
  const h = Math.floor(v / 60), m = v % 60
  return String(h % 12 === 0 ? 12 : h % 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'AM' : 'PM')
}
export const time24 = (t) => { const v = hm(t); return v === null ? '' : String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0') }
export const tzLabel = (tz) => (!tz || tz === DEFAULT_TZ ? 'Detroit time (ET)' : tz)

// ---- price / age ----
// What to say about getting in. Free RSVP when the event takes RSVPs and prints no price; else the printed price; else a neutral line.
export function priceInfo(ev) {
  const label = minPriceLabel(ev)           // "$20" | "From $20" | "Free" | "Free–$40" | ''
  const rsvp = ev?.rsvp_enabled === true
  if (!label) return { line: rsvp ? 'Free RSVP' : 'See the link for entry details', range: rsvp ? 'Free' : '', number: rsvp ? '0' : '', free: rsvp, label: '', rsvp }
  if (label === 'Free') return { line: rsvp ? 'Free RSVP' : 'Free', range: 'Free', number: '0', free: true, label, rsvp }
  const prices = (Array.isArray(ev?.ticket_pricing_tiers) ? ev.ticket_pricing_tiers : []).map(t => Number(t?.price)).filter(n => Number.isFinite(n) && n >= 0)
  const single = Number(ev?.ticket_price)
  const all = prices.length ? prices : (Number.isFinite(single) && single > 0 ? [single] : [])
  const lo = all.length ? Math.min(...all) : null, hi = all.length ? Math.max(...all) : null
  const range = lo === null ? label : lo === hi ? formatPrice(lo) : formatPrice(lo) + '–' + formatPrice(hi).replace(/^\$/, '')
  return { line: (rsvp ? 'Free RSVP, or tickets ' : 'Tickets ') + (label.startsWith('From') ? label.toLowerCase() : label), range, number: lo === null ? '' : String(lo), free: false, label, rsvp }
}
export function ageInfo(ev) {
  const direct = oneLine(ev?.age_restriction)
  if (direct) return direct
  const hay = [ev?.special_details, ev?.description, ev?.raw_date_text].map(s => String(s ?? '')).join(' ')
  const m = hay.match(/\b(18|19|21)\s?\+|\ball ages\b/i)
  return m ? (/all ages/i.test(m[0]) ? 'All ages' : m[1] + '+') : ''
}

// ---- link with tracking ----
// https://highenergy.app/e/<id>?utm_source=<site>&utm_medium=listing&utm_campaign=<event slug>. The share-buttons worker counts these.
export function campaignSlug(ev) {
  const base = slugify(eventTitle(ev)) || 'event'
  const day = dateKey(firstDay(ev) || ev?.event_date)
  return (base + (day ? '-' + day : '')).slice(0, 80).replace(/-+$/, '')
}
export function listingLink(ev, siteId) {
  const q = new URLSearchParams({ utm_source: siteId, utm_medium: 'listing', utm_campaign: campaignSlug(ev) })
  return SITE_ORIGIN + '/e/' + encodeURIComponent(ev.id) + '?' + q.toString()
}

// ---- the event as one flat object every field builder reads ----
export function kitContext(ev, over = {}) {
  const tz = ev?.event_tz || DEFAULT_TZ
  const day = dateKey(firstDay(ev) || ev?.event_date)
  const startRaw = (day && startOn(ev, day)) || ev?.start_time || ''
  const start = time12(startRaw), end = time12(ev?.end_time)
  const venue = oneLine(ev?.venue || venueOf(ev)?.name)
  const v = venueOf(ev)
  const addr = oneLine(v?.address || ev?.venue_address)
  const city = oneLine(cityOf(ev) || cityFromAddress(ev?.venue_address) || '')
    const zip = oneLine(v?.zip || '')
  const price = priceInfo(ev)
  const age = typeof over.age === 'string' ? oneLine(over.age) : ageInfo(ev)
  const lineup = entertainersOf(ev).map(e => e.name)
  const promoter = oneLine(ev?.promoter || (Array.isArray(ev?.organizers) ? ev.organizers.map(o => o?.name).filter(Boolean).join(', ') : ''))
  const title = oneLine(eventTitle(ev))
  // street: the address without a trailing "City, ST 48201" so forms with separate city / state fields do not repeat it
  const street = addr.replace(/,\s*[A-Za-z .'-]+,\s*(MI|Michigan)\.?\s*\d{0,5}(-\d{4})?\s*(,\s*(USA|United States))?\s*$/i, '').replace(/,\s*$/, '') || addr
  const stateOf = oneLine(v?.state || (addr.match(/,\s*([A-Z]{2})\b/) || [])[1] || (city ? 'MI' : ''))
  const cityState = [city, stateOf].filter(Boolean).join(', ')
  const fullAddress = [venue, addr].filter(Boolean).join(', ')
  return { ev, tz, day, start, end, startRaw, endRaw: ev?.end_time || '', venue, addr, street, city, state: stateOf, zip, cityState, fullAddress, price, age, lineup, promoter, title, desc: clean(ev?.description), category: oneLine(ev?.category), endsNextDay: !!(hm(ev?.end_time) !== null && hm(startRaw) !== null && hm(ev?.end_time) <= hm(startRaw)) }
}

const lineupText = (c) => (c.lineup.length ? c.lineup.join(', ') : '')
export function whenLine(c) {
  if (!c.day) return ''
  const t = c.start ? c.start + (c.end ? ' – ' + c.end + (c.endsNextDay ? ' (next day)' : '') : '') : ''
  return [dateLongOf(c.day), t, tzLabel(c.tz)].filter(Boolean).join(' · ')
}

// The facts block that goes under the flyer's own words.
function factsBlock(c, link, compact = false) {
  const lines = []
  if (c.lineup.length) lines.push('Lineup: ' + lineupText(c))
  const when = whenLine(c); if (when && !compact) lines.push('When: ' + when)
  if ((c.venue || c.addr) && !compact) lines.push('Where: ' + [c.venue, c.addr].filter(Boolean).join(', '))
  if (c.age) lines.push('Age: ' + c.age)
  lines.push('Entry: ' + c.price.line)
  lines.push((c.price.free ? 'RSVP: ' : 'RSVP / tickets: ') + link)
  return lines.join('\n')
}
export function longDescription(c, link, { max = 0, words = 0, compact = false } = {}) {
  const facts = factsBlock(c, link, compact)
  let body = c.desc
  let out = body ? body + '\n\n' + facts : facts
  if (words && wordCount(out) > words) {
    const room = words - wordCount(facts)
    body = room > 12 ? clipWords(body, room) : ''
    out = body ? body + '\n\n' + facts : clipWords(facts, words)
  }
  if (max && out.length > max) { const room = max - facts.length - 2; out = room > 40 && body ? clip(body, room) + '\n\n' + facts : clip(out, max) }
  return out
}
// One or two plain sentences (no line breaks): "<title>: Friday, Jan 8 at 10 PM at <venue>, <city>. Free RSVP. <link>"
export function shortDescription(c, link, max = 0) {
  const when = [dateShortOf(c.day), c.start ? 'at ' + c.start : ''].filter(Boolean).join(' ')
  const where = c.venue ? 'at ' + c.venue + (c.city ? ', ' + c.city : '') : ''
  const head = [c.title + (when || where ? ':' : ''), when, where].filter(Boolean).join(' ').replace(/:\s*$/, '')
  const full = head + '. ' + c.price.line + (link ? '. ' + link : '.')
  if (!max || full.length <= max) return full
  const tail = '. ' + c.price.line + '.'
  return clip(head, max - tail.length) + tail.replace(/\.\.$/, '.') // the link is dropped when it would not fit: it has its own field
}

// ---- field builders: each returns { value, max?, maxWords?, note?, multiline? } ----
const lim = (site, k) => site.limits?.[k] || 0
export const FIELD_LABELS = {
  title: 'Event title', raTitle: 'Event title (RA rules)', dateLong: 'Date', dateUS: 'Date (MM/DD/YYYY)', dateISO: 'Date (YYYY-MM-DD)',
  startTime: 'Start time', endTime: 'End time', startTime12: 'Start time (HH:MM AM/PM)', endTime12: 'End time (HH:MM AM/PM)',
  venue: 'Venue name', address: 'Venue address', streetAddress: 'Street address', cityState: 'City, state',
  shortDesc: 'Short description', shortWords: 'Description (100 words max)', longDesc: 'Full description', detailsDesc: 'What attendees should know',
  ticketLink: 'Ticket / RSVP link', eventLink: 'Event page link', priceLine: 'Price', priceNumber: 'Lowest ticket price (number)', priceRange: 'Price',
  ageLine: 'Age policy', category: 'Category', promoter: 'Promoter / organizer', genres: 'Music', lineupLine: 'Lineup', ticketType: 'Ticket link type',
}
export const FIELD_BUILDERS = {
  title: (c, s) => ({ value: c.title, max: lim(s, 'title') }),
  raTitle: (c) => ({ value: oneLine(c.title.replace(/\b(free (entry|tickets?)|free rsvp)\b/ig, '').replace(/[^\p{L}\p{N}\s&'’:+\-.,!?/]/gu, '').replace(/\s{2,}/g, ' ')), note: 'No venue, date, emoji or "free entry" in the title.' }),
  dateLong: (c) => ({ value: dateLongOf(c.day) }),
  dateUS: (c) => ({ value: dateUsOf(c.day) }),
  dateISO: (c) => ({ value: c.day }),
  startTime: (c) => ({ value: c.start, note: c.start ? '' : 'No start time on the event: add one before you post.' }),
  endTime: (c) => ({ value: c.end, note: c.end && c.endsNextDay ? 'Ends after midnight: pick the next day if the form asks.' : '' }),
  startTime12: (c) => ({ value: c.start, note: c.start ? '' : 'Leave blank and they list 9:00 PM: add the real start time to the event first.' }),
  endTime12: (c) => ({ value: c.end }),
  venue: (c) => ({ value: c.venue }),
  address: (c) => ({ value: c.addr, note: c.addr ? '' : 'No address on the event.' }),
  streetAddress: (c) => ({ value: c.street }),
  cityState: (c) => ({ value: c.cityState, note: c.city ? '' : 'No city on the event or its venue.' }),
  shortDesc: (c, s, link) => ({ value: shortDescription(c, '', lim(s, 'short')), max: lim(s, 'short'), multiline: false }),
  shortWords: (c, s, link) => ({ value: longDescription(c, link, { words: lim(s, 'words'), compact: true }), maxWords: lim(s, 'words'), multiline: true }),
  longDesc: (c, s, link) => ({ value: longDescription(c, link), multiline: true }),
  detailsDesc: (c, s, link) => ({ value: [c.desc ? clip(c.desc, 900) : '', c.lineup.length ? 'Lineup: ' + lineupText(c) : '', c.age ? 'Age: ' + c.age : '', 'Entry: ' + c.price.line + (c.price.range && !c.price.free ? ' (' + c.price.range + ')' : ''), 'RSVP: ' + link].filter(Boolean).join('\n'), multiline: true }),
  ticketLink: (c, s, link) => ({ value: link, note: 'RSVP and tickets happen on highenergy.app; this link is tagged so we can count visits from this site.' }),
  eventLink: (c, s, link) => ({ value: link }),
  priceLine: (c) => ({ value: c.price.line + (c.price.range && !c.price.free && c.price.range !== c.price.label ? ' (' + c.price.range + ')' : ''), note: c.price.label ? '' : (c.price.rsvp ? '' : 'No price on the event: check before you post.') }),
  priceNumber: (c) => ({ value: c.price.free ? '' : c.price.number, note: c.price.free ? 'Free: leave the price empty and choose "Free" for admission.' : '' }),
  priceRange: (c) => ({ value: c.price.range || (c.price.rsvp ? 'Free' : '') }),
  ageLine: (c) => ({ value: c.age, note: c.age ? '' : 'No age policy on the event: add one (like 21+ or All ages) before you post.' }),
  category: (c) => ({ value: 'Nightlife / Music / Dance party', note: 'Pick the closest category the site offers (music, nightlife, party).' }),
  promoter: (c) => ({ value: c.promoter || 'High Energy Events' }),
  genres: (c) => ({ value: [c.category, 'Afrobeats, dancehall, soca, reggae (confirm on the flyer)'].filter(Boolean).join(' · '), note: 'Edit to the genres actually on the flyer. These sites only list events where reggae, dancehall, soca or Afrobeats is the main music.' }),
  lineupLine: (c) => ({ value: lineupText(c), note: c.lineup.length ? '' : 'No lineup on the event: write "TBA" if the site insists.' }),
  ticketType: (c) => ({ value: c.price.free ? 'Free' : 'Tickets', note: 'Choose this type next to the link.' }),
}

// One site's kit: { site, link, fields:[{key,label,value,max,maxWords,over,note,multiline,missing}], images, text, email }
export function siteKit(ev, siteOrId, over = {}) {
  const site = typeof siteOrId === 'string' ? siteById(siteOrId) : siteOrId
  const c = kitContext(ev, over)
  const link = listingLink(ev, site.id)
  const fields = site.fields.map((key) => {
    const b = (FIELD_BUILDERS[key] || (() => ({ value: '' })))(c, site, link)
    const value = b.value || ''
    const tooLong = (b.max && value.length > b.max) || (b.maxWords && wordCount(value) > b.maxWords) || false
    return { key, label: FIELD_LABELS[key] || key, value, max: b.max || 0, maxWords: b.maxWords || 0, over: !!tooLong, note: b.note || '', multiline: !!b.multiline, missing: !value }
  })
  const text = fields.filter(f => f.value).map(f => f.label + ': ' + f.value).join('\n\n')
  const email = site.email ? { to: site.email.to, subject: site.email.subject + ': ' + c.title, body: emailBody(site, c, fields, link) } : null
  return { site, link, fields, images: site.images || [], text, email }
}
function emailBody(site, c, fields, link) {
  const get = (k) => fields.find(f => f.key === k)?.value || ''
  const rows = [['Event', get('title')], ['Date', get('dateLong')], ['Time', get('startTime')], ['Venue', get('venue')], ['Street address', get('streetAddress') || get('address')], ['City, state', get('cityState')], ['Price', get('priceRange') || get('priceLine')], ['Ticket / RSVP page', link], ['Music', get('genres')]]
  return 'Hi,\n\nPlease list this event (flyer attached):\n\n' + rows.filter(r => r[1]).map(r => r[0] + ': ' + r[1]).join('\n') + '\n\nThanks,\nHigh Energy Events\nhttps://highenergy.app'
}
export const mailtoHref = (e) => (e ? 'mailto:' + e.to + '?subject=' + encodeURIComponent(e.subject) + '&body=' + encodeURIComponent(e.body) : '')

// What is missing on the event itself and would leave a hole in many listings. [{ key, text }]
export function kitWarnings(ev, over = {}) {
  const c = kitContext(ev, over), out = []
  if (!c.day) out.push({ key: 'date', text: 'The event has no date.' })
  if (!c.start) out.push({ key: 'start', text: 'No start time: listings will be vague (Metro Times would show 9:00 PM).' })
  if (!c.venue) out.push({ key: 'venue', text: 'No venue name.' })
  if (!c.addr) out.push({ key: 'address', text: 'No street address: most calendars need one.' })
  if (!c.age) out.push({ key: 'age', text: 'No age policy (21+, 18+, All ages) on the event.' })
  if (!c.price.label && !c.price.rsvp) out.push({ key: 'price', text: 'No price and RSVP is off: the copy says "See the link".' })
  if (!ev?.flyer_url) out.push({ key: 'flyer', text: 'No flyer on the event.' })
  if (ev?.status === 'cancelled' || ev?.status === 'postponed') out.push({ key: 'status', text: 'This event is ' + ev.status + '. Do not post it.' })
  return out
}

export const allSites = () => SITES
