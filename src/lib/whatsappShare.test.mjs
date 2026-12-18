import assert from 'node:assert/strict'
import { buildWhatsAppShare, eventBlock, whatsappUrl, eventLink, WA_URL_MAX, WA_BASE, phoneKind, openWhatsApp, openWhatsAppText, shareOnWhatsApp, whatsappAppUrl, WA_APP_BASE } from './whatsappShare.js'
import { openTab } from './shareIntents.js'
import { outboundRecent } from './updateGuard.js'

const now = new Date('2026-12-08T12:00:00-05:00')
const A = { id: 'a', title: 'BEST OF THE BEST 2026', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', venue: 'Club Caribbean', description: 'must never appear', performers: ['DJ X'], ticket_pricing_tiers: [{ name: 'Door', price: 15 }] }
const B = { id: 'b', title: 'Bashment Party', event_date: '2026-12-12', start_time: '22:00:00', venue: 'The Norwood' }
const C = { id: 'c', title: 'Ugly Sweater Party', event_date: '2026-12-19', venue: 'The Village' }

// one event: link only, using event name (no title/date/venue lines, no tracking tags)
let r = buildWhatsAppShare([A], { now })
assert.equal(r.text, 'https://highenergy.app/best-of-the-best-2026')
for (const bad of ['must never appear', 'DJ X', '$15', /free/i, /don.t miss/i, /were you there/i, '🎟', '💵', '🎵', 'utm_', 'ref=', 'src=']) assert.ok(typeof bad === 'string' ? !r.text.includes(bad) : !bad.test(r.text), String(bad))
assert.equal(r.trimmed, false); assert.equal(r.tooLong, false)
assert.equal(buildWhatsAppShare([{ id: '9fc049cf-ee22-43af-9c8a-c61ebc38e6f3', title: 'AFROXMAS PARTY', event_date: '2026-12-18', venue: 'CLUB CARIBBEAN' }], { now }).text, 'https://highenergy.app/afroxmas-party')
// disambiguated slug passed in; event without usable title falls back to /e/<id>
assert.equal(buildWhatsAppShare([C], { now, slug: 'ugly-sweater-party-2026-12-19' }).text, 'https://highenergy.app/ugly-sweater-party-2026-12-19')
assert.equal(buildWhatsAppShare([{ id: 'z', title: 'T', event_date: '2026-12-20', venue: '   ' }], { now }).text, 'https://highenergy.app/e/z')
// multi-event block formatting: empty fields are skipped
assert.equal(eventBlock(C, { now }), ['*Ugly Sweater Party*', '📅 Sat, Dec 19', '📍 The Village', 'https://highenergy.app/e/c'].join('\n'))
assert.equal(eventBlock({ id: 'x', title: 'No Venue', event_date: '2026-12-20', start_time: '19:30' }, { now }), ['*No Venue*', '📅 Sun, Dec 20 at 7:30 PM', 'https://highenergy.app/e/x'].join('\n'))
assert.equal(eventBlock({ id: 'y', title: 'Just A Name' }, { now }), ['*Just A Name*', 'https://highenergy.app/e/y'].join('\n'))
assert.equal(eventBlock({ id: 'z', title: 'T', event_date: '2026-12-20', venue: '   ' }, { now }).includes('📍'), false)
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
// opening (user, 2026-12-16: cancelling a WhatsApp share "crashed the browser")
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1' }
const IPAD = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', maxTouchPoints: 5 }
const MAC = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', maxTouchPoints: 0 }
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36' }
assert.equal(phoneKind(IPHONE), 'ios'); assert.equal(phoneKind(IPAD), 'ios'); assert.equal(phoneKind(MAC), ''); assert.equal(phoneKind(ANDROID), 'android')
// iPhone: straight to the app, no new tab / in-app browser (Cancel stays on our page)
{
  const went = []; const opened = []
  const r = await shareOnWhatsApp([A], { now, nav: IPHONE, go: (h) => went.push(h), openImpl: (...a) => { opened.push(a); return {} } })
  assert.equal(r, 'opened'); assert.equal(opened.length, 0); assert.equal(went.length, 1)
  assert.ok(went[0].startsWith(WA_APP_BASE)); assert.equal(decodeURIComponent(went[0].slice(WA_APP_BASE.length)), 'https://highenergy.app/best-of-the-best-2026')
  assert.equal(outboundRecent(), true) // a waiting app update holds while WhatsApp is up / after a cancel
}
// Android: intent:// with the web page as fallback
{ const went = []; openWhatsAppText('hi', { nav: ANDROID, go: (h) => went.push(h) }); assert.ok(went[0].startsWith('intent://send?text=hi#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=')); assert.ok(went[0].includes(encodeURIComponent(whatsappUrl('hi')))) }
assert.equal(whatsappAppUrl('a b'), 'whatsapp://send?text=a%20b')
// desktop: the web page in a new tab, WITHOUT 'noopener' (that made a working open read as "blocked")
{
  const calls = []; const tab = { opener: 'x' }
  assert.equal(await shareOnWhatsApp([A], { now, nav: MAC, openImpl: (...a) => { calls.push(a); return tab } }), 'opened')
  assert.equal(calls.length, 1); assert.ok(calls[0][0].startsWith(WA_BASE)); assert.equal(calls[0][1], '_blank'); assert.equal(calls[0].length, 2); assert.equal(tab.opener, null)
}
// desktop, really blocked: copy the message
{ let copied = ''; const nav = { ...MAC, clipboard: { writeText: async (t) => { copied = t } } }
  assert.equal(await shareOnWhatsApp([A], { now, nav, openImpl: () => null }), 'copied'); assert.equal(copied, 'https://highenergy.app/best-of-the-best-2026') }
// a reserved tab (admin multi-share) keeps the web page even on a phone
{ const win = { closed: false, location: {} }; const went = []
  assert.equal(await shareOnWhatsApp([A], { now, nav: IPHONE, win, go: (h) => went.push(h) }), 'opened'); assert.equal(went.length, 0); assert.ok(win.location.href.startsWith(WA_BASE)) }
assert.equal(openWhatsApp('u', null, () => { throw new Error('blocked') }), 'blocked')
// openTab: true when the tab opened, opener cut
{ const t = { opener: 1 }; assert.equal(openTab('https://x', () => t), true); assert.equal(t.opener, null); assert.equal(openTab('https://x', () => null), false) }
console.log('whatsappShare tests ok')
