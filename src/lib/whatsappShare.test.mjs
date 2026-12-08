import assert from 'node:assert/strict'
import { buildWhatsAppShare, whatsappUrl, WA_CTA, WA_CTA_PAST, WA_URL_MAX } from './whatsappShare.js'

const now = new Date('2026-12-08T12:00:00-05:00')
const A = { id: 'a', title: 'Bashment Party', event_date: '2026-12-12', start_time: '22:00:00', venue: 'The Norwood', entertainers: [{ name: 'High Energy Sound' }, { name: 'Blakito' }] }
const B = { id: 'b', title: 'Jeans & Blazers', event_date: '2026-12-12', description: 'Dress code: jeans and blazers.\nDoors at 9.', venue: '876 Community Center' }
const C = { id: 'c', title: 'Ugly Sweater Party', event_date: '2026-12-19', start_time: '21:00:00', venue: 'The Village', ticket_pricing_tiers: [{ name: 'Advance', price: 10 }, { name: 'Door', price: 15 }] }
const P = { id: 'p', title: 'Scorpio Sting', event_date: '2026-11-14', venue: 'The Village' }

// empty description -> the original's emoji field lines, then the link
let r = buildWhatsAppShare([A], { now })
assert.equal(r.text, ['*Bashment Party*', '📅 Sat, Dec 12', '📍 The Norwood', '⏰ 10 PM', '🎵 High Energy Sound, Blakito', 'https://highenergy.app/e/a', '', WA_CTA].join('\n'))

// field skipping: no venue, time, price, performers -> those lines are gone; no invented price / "Free"
r = buildWhatsAppShare([{ id: 'x', title: 'No Frills', event_date: '2026-12-20' }], { now })
assert.equal(r.text, ['*No Frills*', '📅 Sun, Dec 20', 'https://highenergy.app/e/x', '', WA_CTA].join('\n'))
assert.doesNotMatch(r.text, /free/i)
r = buildWhatsAppShare([{ ...C, ticket_pricing_tiers: [{ name: 'General Admission', price: 0 }] }], { now })
assert.doesNotMatch(r.text, /💵/)

// real printed tiers show
r = buildWhatsAppShare([C], { now })
assert.match(r.text, /💵 Advance \$10 · Door \$15/)

// description verbatim, with the bold title · date head, even for one event
r = buildWhatsAppShare([B], { now })
assert.equal(r.text, ['*Jeans & Blazers* · Sat, Dec 12', 'Dress code: jeans and blazers.', 'Doors at 9.', 'https://highenergy.app/e/b', '', WA_CTA].join('\n'))

// picked order kept; first event's link is the first link in the text
r = buildWhatsAppShare([C, A, B], { now })
const links = r.text.match(/https:\/\/\S+/g)
assert.deepEqual(links, ['https://highenergy.app/e/c', 'https://highenergy.app/e/a', 'https://highenergy.app/e/b'])
assert.ok(r.text.indexOf('*Ugly Sweater Party*') < r.text.indexOf('*Bashment Party*'))

// past CTA only when every picked event is past
assert.ok(buildWhatsAppShare([P], { now }).text.endsWith(WA_CTA_PAST))
assert.ok(buildWhatsAppShare([P, A], { now }).text.endsWith(WA_CTA))

// origin: always highenergy.app, never vercel
r = buildWhatsAppShare([A, B], { now, origin: 'https://highenergy.app/' })
assert.doesNotMatch(r.url, /vercel/)
assert.match(r.text, /https:\/\/highenergy\.app\/e\/a/)

// length: long descriptions are trimmed evenly with "…", every link and the CTA survive, encoded URL < 2000
const long = 'A long description line about the party and the music. '.repeat(60)
const short = 'Short note.'
r = buildWhatsAppShare([{ ...A, description: long }, { ...B, description: short }, { ...C, description: long }], { now })
assert.equal(r.trimmed, true)
assert.equal(r.tooLong, false)
assert.ok(r.url.length <= WA_URL_MAX, r.url.length)
assert.equal((r.text.match(/…/g) || []).length, 2) // only the two long ones were cut
assert.ok(r.text.includes(short))                   // the short one keeps its even share whole
assert.deepEqual(r.text.match(/https:\/\/\S+/g), ['https://highenergy.app/e/a', 'https://highenergy.app/e/b', 'https://highenergy.app/e/c'])
assert.ok(r.text.endsWith(WA_CTA))
assert.equal(whatsappUrl(r.text), r.url)

// emoji cost 3 bytes -> 9 encoded chars; still under the limit
const emoji = '🔥🎶 Party! '.repeat(400)
r = buildWhatsAppShare([{ ...A, description: emoji }, { ...B, description: emoji }], { now })
assert.ok(r.url.length <= WA_URL_MAX, r.url.length)

// flyer uploads without an event are skipped
assert.equal(buildWhatsAppShare([{ flyer_key: 'u/1/x.jpg' }, A], { now }).text.match(/https:\/\/\S+/g).length, 1)
console.log('whatsappShare tests ok')
