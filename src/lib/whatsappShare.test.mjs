import assert from 'node:assert/strict'
import { buildWhatsAppShare, eventBlock, whatsappUrl, eventLink, WA_URL_MAX, WA_BASE } from './whatsappShare.js'

const now = new Date('2026-12-08T12:00:00-05:00')
const A = { id: 'a', title: 'BEST OF THE BEST 2026', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', venue: 'Club Caribbean', description: 'must never appear', performers: ['DJ X'], ticket_pricing_tiers: [{ name: 'Door', price: 15 }] }
const B = { id: 'b', title: 'Bashment Party', event_date: '2026-12-12', start_time: '22:00:00', venue: 'The Norwood' }
const C = { id: 'c', title: 'Ugly Sweater Party', event_date: '2026-12-19', venue: 'The Village' }

// one event: name, date + 12h time, venue, link on its own line. No description / price / performers / CTA.
let r = buildWhatsAppShare([A], { now })
assert.equal(r.text, ['*Best of the Best 2026*', '📅 Sat, Dec 12 at 9 PM', '📍 Club Caribbean', 'https://highenergy.app/e/a'].join('\n'))
for (const bad of ['must never appear', 'DJ X', '$15', /free/i, /don.t miss/i, /were you there/i, '🎟', '💵', '🎵']) assert.ok(typeof bad === 'string' ? !r.text.includes(bad) : !bad.test(r.text), String(bad))
assert.equal(r.trimmed, false); assert.equal(r.tooLong, false)

// empty fields are skipped: no start time -> date only; no venue -> no venue line; no date -> no date line
assert.equal(buildWhatsAppShare([C], { now }).text, ['*Ugly Sweater Party*', '📅 Sat, Dec 19', '📍 The Village', 'https://highenergy.app/e/c'].join('\n'))
assert.equal(buildWhatsAppShare([{ id: 'x', title: 'No Venue', event_date: '2026-12-20', start_time: '19:30' }], { now }).text, ['*No Venue*', '📅 Sun, Dec 20 at 7:30 PM', 'https://highenergy.app/e/x'].join('\n'))
assert.equal(buildWhatsAppShare([{ id: 'y', title: 'Just A Name' }], { now }).text, ['*Just A Name*', 'https://highenergy.app/e/y'].join('\n'))
assert.equal(buildWhatsAppShare([{ id: 'z', title: 'T', event_date: '2026-12-20', venue: '   ' }], { now }).text.includes('📍'), false)
// city is added only when real, and not repeated
assert.match(eventBlock({ ...B, city: 'Detroit' }, { now }), /📍 The Norwood, Detroit/)
assert.match(eventBlock({ ...B, venue: 'Club Alpha, Detroit', city: 'Detroit' }, { now }), /📍 Club Alpha, Detroit\n/)

// several events: blocks in picked order separated by a blank line; the first pick's link is the first link
r = buildWhatsAppShare([B, A, C], { now })
assert.deepEqual(r.text.match(/https:\/\/\S+/g), ['https://highenergy.app/e/b', 'https://highenergy.app/e/a', 'https://highenergy.app/e/c'])
assert.equal(r.text.split('\n\n').length, 3)
assert.ok(r.text.startsWith('*Bashment Party*'))
assert.ok(r.text.indexOf('*Bashment Party*') < r.text.indexOf('*Best of the Best 2026*'))

// origin: always highenergy.app, never vercel
r = buildWhatsAppShare([A, B], { now })
assert.doesNotMatch(r.url, /vercel/); assert.match(r.url, /^https:\/\/api\.whatsapp\.com\/send\?text=/); assert.equal(WA_BASE.includes('wa.me'), false)
assert.equal(eventLink({ id: 'q' }), 'https://highenergy.app/e/q'); assert.equal(eventLink({}), '')
assert.equal(eventLink({ id: 'q' }, 'https://x.example/'), 'https://x.example/e/q')

// markup safety: * in a title can't break the bold; names are one line
assert.match(eventBlock({ id: 'k', title: 'A *B*\n C' }, { now }), /^\*A B C\*\n/)

// emoji + punctuation survive the encoding (api.whatsapp.com keeps them; wa.me does not)
assert.ok(whatsappUrl('📅 — é').includes('%F0%9F%93%85'))

// 10 events with long names and venues: stays under the limit by dropping detail in steps, every link survives
const many = Array.from({ length: 10 }, (_, i) => ({ id: `d0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, title: `Afro + Dancehall Christmas Bash Number ${i + 1} Edition`, event_date: '2026-12-25', start_time: '22:00', venue: 'The Office Ultra Lounge Detroit Downtown' }))
const full = buildWhatsAppShare(many.slice(0, 3), { now }); assert.equal(full.trimmed, false)
r = buildWhatsAppShare(many, { now })
assert.equal(r.trimmed, true); assert.equal(r.tooLong, false); assert.ok(r.url.length <= WA_URL_MAX, r.url.length)
assert.equal(r.text.match(/https:\/\/\S+/g).length, 10)
assert.deepEqual(r.text.match(/https:\/\/\S+/g), many.map(e => `https://highenergy.app/e/${e.id}`))
assert.ok(r.text.includes('*Afro + Dancehall Christmas Bash Number 1 Edition*') || r.text.includes('…'), 'titles kept or cut with …')
// the steps in order: a tighter limit drops emoji first, then times, then venues
const l1 = buildWhatsAppShare(many, { now, maxUrl: 2600 }); assert.ok(!l1.text.includes('📅') && l1.text.includes(' at 10 PM'))
const l2 = buildWhatsAppShare(many, { now, maxUrl: 2300 }); assert.ok(!l2.text.includes(' at ') && l2.text.includes('The Office'))
const l3 = buildWhatsAppShare(many, { now, maxUrl: 1900 }); assert.ok(!l3.text.includes('The Office') && l3.text.includes('Dec 25'))

// rows without an id (uploads without an event) are skipped; nothing to share -> empty text
assert.equal(buildWhatsAppShare([{ flyer_key: 'u/1/x.jpg' }, A], { now }).text.match(/https:\/\/\S+/g).length, 1)
assert.equal(buildWhatsAppShare([], { now }).text, '')
console.log('whatsappShare tests ok')
