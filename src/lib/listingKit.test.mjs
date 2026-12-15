import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SITES, LINK_SITES, RESTRICTED_SITES, siteById } from './listingSites.js'
import * as K from './listingKit.js'
import * as I from './listingImage.js'
import * as S from './listingStatus.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const read = (p) => readFileSync(join(root, p), 'utf8')

const EV = {
  id: '11111111-2222-3333-4444-555555555555', title: 'Afro Plus Dancehall', event_date: '2027-01-07', start_time: '22:00', end_time: '02:00',
  venue: 'The Shrine Lounge', venue_address: '1234 Woodward Ave, Detroit, MI 48226, United States', event_tz: 'America/Detroit',
  description: 'Afrobeats, dancehall and amapiano all night. Dress to impress. 21+ with ID.', performers: '["DJ Benga","DJ Stiflah"]',
  rsvp_enabled: true, ticket_pricing_tiers: [], flyer_url: 'https://x.test/f.jpg', promoter: 'High Energy Events',
}

// ---- registry sanity ----
assert.equal(SITES.length, LINK_SITES.length + RESTRICTED_SITES.length)
assert.equal(new Set(SITES.map(s => s.id)).size, SITES.length, 'unique ids')
assert.deepEqual(SITES.map(s => s.rank), SITES.map((_, i) => i + 1), 'ranks are 1..n in order')
for (const s of SITES) {
  assert.match(s.submitUrl, /^https:\/\//, s.id)
  assert.ok(s.sources.length > 0 && s.sources.every(u => /^https:\/\//.test(u)), s.id + ' sources')
  assert.ok(['link', 'restricted'].includes(s.group), s.id)
  assert.ok(s.linkOut && s.summary && s.review, s.id + ' text')
  for (const f of s.fields) assert.ok(K.FIELD_BUILDERS[f], s.id + ' field ' + f)
  assert.match(s.id, /^[a-z0-9][a-z0-9-]{0,39}$/, 'ids fit the table check')
  if (s.how === 'email') assert.ok(s.email?.to, s.id)
}
assert.deepEqual(RESTRICTED_SITES.map(s => s.id), ['eventbrite', 'resident-advisor'])
assert.equal(siteById('nope'), null)

// ---- text helpers ----
assert.equal(K.clip('short', 10), 'short')
assert.ok(K.clip('word '.repeat(50), 30).length <= 30)
assert.ok(K.clip('word '.repeat(50), 30).endsWith('…'))
assert.equal(K.wordCount(' a  b\nc '), 3)
assert.equal(K.clipWords('one two three four', 2), 'one two…')
assert.equal(K.clipWords('one two', 5), 'one two')

// ---- time (Detroit, date read straight off the string: no off-by-one) ----
assert.equal(K.dateLongOf('2027-01-07'), 'Thursday, January 7, 2027')
assert.equal(K.dateShortOf('2027-01-07'), 'Thu, Jan 7')
assert.equal(K.dateUsOf('2027-01-07'), '01/07/2027')
assert.equal(K.time12('22:00'), '10:00 PM'); assert.equal(K.time12('00:30'), '12:30 AM'); assert.equal(K.time12('12:00'), '12:00 PM'); assert.equal(K.time12(''), '')
assert.equal(K.time24('9:05 PM'), '21:05')
assert.equal(K.dateLongOf(''), '')

// ---- link with utm ----
const link = K.listingLink(EV, 'allevents')
const u = new URL(link)
assert.equal(u.origin + u.pathname, 'https://highenergy.app/e/' + EV.id)
assert.equal(u.searchParams.get('utm_source'), 'allevents')
assert.equal(u.searchParams.get('utm_medium'), 'listing')
assert.equal(u.searchParams.get('utm_campaign'), 'afro-plus-dancehall-2027-01-07')
assert.notEqual(K.listingLink(EV, 'metro-times'), link)

// ---- price / age ----
assert.equal(K.priceInfo(EV).line, 'Free RSVP')
assert.equal(K.priceInfo({ ...EV, rsvp_enabled: false }).line, 'See the link for entry details')
const paid = K.priceInfo({ ...EV, rsvp_enabled: false, ticket_pricing_tiers: [{ id: 'a', name: 'GA', price: 20 }, { id: 'b', name: 'VIP', price: 40 }] })
assert.match(paid.line, /^Tickets from \$20$/); assert.equal(paid.range, '$20–40'); assert.equal(paid.number, '20'); assert.equal(paid.free, false)
assert.equal(K.priceInfo({ ...EV, rsvp_enabled: false, ticket_price: 15 }).line, 'Tickets $15')
assert.equal(K.ageInfo(EV), '21+')
assert.equal(K.ageInfo({ ...EV, description: 'All ages welcome' }), 'All ages')
assert.equal(K.ageInfo({ ...EV, description: 'no policy' }), '')
assert.equal(K.ageInfo({ ...EV, age_restriction: '18+' }), '18+')

// ---- every site's kit ----
for (const s of SITES) {
  const kit = K.siteKit(EV, s)
  assert.equal(new URL(kit.link).searchParams.get('utm_source'), s.id)
  assert.ok(kit.fields.length === s.fields.length)
  const t = kit.fields.find(f => f.key === 'title')
  if (t) assert.equal(t.value, 'Afro Plus Dancehall')
  for (const f of kit.fields) assert.equal(f.over, false, s.id + ' ' + f.key + ' is within its limit')
  // our link is in each site's copy: its own field or inside the description
  assert.ok(kit.text.includes('highenergy.app/e/' + EV.id) || s.id === 'bandsintown', s.id + ' has the link')
}
const get = (id, key) => K.siteKit(EV, id).fields.find(f => f.key === key)?.value
assert.equal(get('metro-times', 'dateUS'), '01/07/2027')
assert.equal(get('metro-times', 'startTime12'), '10:00 PM')
assert.equal(get('metro-times', 'endTime12'), '2:00 AM')
assert.ok(K.wordCount(get('metro-times', 'shortWords')) <= 100)
assert.ok(get('metro-times', 'shortWords').includes('highenergy.app/e/'))
assert.doesNotMatch(get('metro-times', 'shortWords'), /When:/, 'compact: the form has its own date and venue fields')
assert.equal(get('313-events', 'dateISO'), '2027-01-07')
assert.equal(get('313-events', 'priceNumber'), '')            // free RSVP: no number
assert.equal(get('313-events', 'streetAddress'), '1234 Woodward Ave')
assert.equal(get('313-events', 'cityState'), 'Detroit, MI')
assert.equal(get('facebook-events', 'ticketLink'), K.listingLink(EV, 'facebook-events'))
assert.match(get('facebook-events', 'longDesc'), /Lineup: DJ Benga, DJ Stiflah/)
assert.match(get('facebook-events', 'longDesc'), /When: Thursday, January 7, 2027 · 10:00 PM – 2:00 AM \(next day\) · Detroit time \(ET\)/)
assert.match(get('facebook-events', 'longDesc'), /Age: 21\+/)
assert.match(get('facebook-events', 'longDesc'), /Entry: Free RSVP/)
assert.equal(get('facebook-events', 'endTime'), '2:00 AM')
const eb = K.siteKit(EV, 'eventbrite')
assert.ok(eb.fields.find(f => f.key === 'title').max === 75)
const ebShort = eb.fields.find(f => f.key === 'shortDesc'); assert.ok(ebShort.value.length <= 140 && ebShort.max === 140, ebShort.value)
const ra = get('resident-advisor', 'raTitle')
assert.equal(K.siteKit({ ...EV, title: 'Afro Plus Dancehall 🔥 (free entry)' }, 'resident-advisor').fields.find(f => f.key === 'raTitle').value, 'Afro Plus Dancehall')
assert.equal(ra, 'Afro Plus Dancehall')

// too-long titles are flagged, not silently cut
const longTitle = K.siteKit({ ...EV, title: 'A very long event title '.repeat(5) }, 'eventbrite').fields.find(f => f.key === 'title')
assert.equal(longTitle.over, true)
// a long flyer description is cut to the limit, the facts and the link stay
const bigDesc = 'word '.repeat(400)
const mt = K.siteKit({ ...EV, description: bigDesc }, 'metro-times').fields.find(f => f.key === 'shortWords')
assert.ok(K.wordCount(mt.value) <= 100 && mt.over === false); assert.ok(mt.value.includes('highenergy.app/e/')); assert.ok(mt.value.includes('Lineup:'))

// email sites
const lrm = K.siteKit(EV, 'live-reggae-music')
assert.equal(lrm.email.to, 'shows@livereggaemusic.com')
assert.match(K.mailtoHref(lrm.email), /^mailto:shows@livereggaemusic\.com\?subject=Show%20submission/)
assert.match(lrm.email.body, /Price: Free/)
assert.equal(K.mailtoHref(null), '')

// age override reaches every site
assert.match(K.siteKit({ ...EV, description: 'x' }, 'facebook-events', { age: '18+' }).fields.find(f => f.key === 'longDesc').value, /Age: 18\+/)

// ---- warnings ----
assert.deepEqual(K.kitWarnings(EV).map(w => w.key), [])
assert.deepEqual(K.kitWarnings({ ...EV, start_time: '', venue_address: '', flyer_url: '', description: '' }).map(w => w.key).sort(), ['address', 'age', 'flyer', 'start'])
assert.ok(K.kitWarnings({ ...EV, status: 'cancelled' }).some(w => w.key === 'status'))

// ---- images ----
assert.deepEqual(I.fitLayout(1000, 1500, 1920, 1005), { x: 625, y: 0, w: 670, h: 1005, scale: 0.67 })
assert.deepEqual(I.targetSize({ w: 1920, h: 1005 }, 1000, 1500), { w: 1920, h: 1005 })
assert.deepEqual(I.targetSize({ w: null, h: null }, 4000, 2000), { w: 2000, h: 1000 })
assert.deepEqual(I.targetSize({}, 800, 1000), { w: 800, h: 1000 })
assert.equal(I.isSameShape(1080, 1350, 1080, 1350), true); assert.equal(I.isSameShape(1000, 1500, 1920, 1005), false)
assert.equal(I.imageFilename(EV, { id: 'cover' }), 'afro-plus-dancehall-2027-01-07-cover.jpg')
for (const s of SITES) for (const im of s.images) assert.ok((im.w && im.h) || (!im.w && !im.h), s.id)

// ---- posted tracking (localStorage shape, no table needed) ----
const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) } }
const st = mem()
assert.deepEqual(S.readLocal('e1', st), {})
let status = S.setSite({}, 'allevents', { posted: true }, new Date('2026-12-15T12:00:00Z'))
status = S.setSite(status, 'allevents', { url: 'https://allevents.in/detroit/x' })
assert.equal(status.allevents.posted, true); assert.equal(status.allevents.url, 'https://allevents.in/detroit/x'); assert.equal(status.allevents.at, '2026-12-15T12:00:00.000Z')
assert.equal(S.writeLocal('e1', status, st), true)
assert.deepEqual(S.readLocal('e1', st), status)
assert.deepEqual(S.readLocal('e2', st), {}, 'per event')
assert.equal(S.setSite(status, 'allevents', { posted: false }).allevents.at, '')
assert.equal(S.postedCount(['allevents', 'metro-times'], status), 1)
assert.deepEqual(S.readLocal('e1', { getItem: () => '{bad json' }), {})
assert.deepEqual(S.fromRows([{ site: 'metro-times', posted: true, url: 'https://x.test', posted_at: '2026-12-15T00:00:00Z' }, { nope: 1 }]), { 'metro-times': { posted: true, url: 'https://x.test', at: '2026-12-15T00:00:00Z' } })
assert.equal(S.mergeStatus({ a: { posted: false, url: '', at: '' }, b: { posted: true, url: '', at: '' } }, { a: { posted: true, url: '', at: 'x' } }).a.posted, true)
assert.equal(S.normalizeListingUrl('allevents.in/x'), 'https://allevents.in/x')
assert.equal(S.normalizeListingUrl('javascript:alert(1)'), ''); assert.equal(S.normalizeListingUrl('not a url'), ''); assert.equal(S.normalizeListingUrl(''), '')

// ---- wiring ----
assert.match(read('src/App.jsx'), /path="\/admin\/events\/:id\/listings"[^>]*RequireAuth[^]*ListingKit/)
assert.match(read('src/pages/MyEvents.jsx'), /listing-kit-open/)
assert.match(read('src/components/EventEditSheet.jsx'), /id: 'listings'/)
const page = read('src/pages/ListingKit.jsx')
assert.match(page, /auth\.isAdmin/, 'admins only')
assert.match(page, /Admins only/)
// the migration is admin-only and never granted to anon
const mig = read('supabase/migrations/20270108120000_event_listings.sql')
assert.match(mig, /he_require_admin\(\)/); assert.match(mig, /revoke all on public\.event_listings from public, anon, authenticated/)
assert.doesNotMatch(mig, /grant [^;]*to[^;]*\banon\b/i)
assert.equal(mig, read('supabase/deploy/listing-kit/event_listings.sql'))
console.log('listingKit ok')
