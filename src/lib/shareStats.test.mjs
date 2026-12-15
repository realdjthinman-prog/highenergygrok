// The share-results roll-ups. Run: node src/lib/shareStats.test.mjs
import assert from 'node:assert/strict'
import { totals, byChannel, byRef, byEvent, refLabel, conversions, money, sourceLabel } from './shareStats.js'

const row = (o) => ({ event_id: 'e1', event_title: 'Afro Night', event_date: '2027-01-07T01:00:00Z', source: 'whatsapp', ref: '', ref_label: null, shares: 0, visits: 0, visitors: 0, rsvps: 0, orders: 0, tickets: 0, pass_claims: 0, sales_cents: 0, ...o })
const rows = [
  row({ source: 'whatsapp', ref: 'u6a718b46', ref_label: 'DJ Benga', shares: '3', visits: '10', rsvps: '2', orders: '1', tickets: '2', sales_cents: '5000' }),
  row({ source: 'whatsapp', ref: '', visits: 4 }),
  row({ source: 'sms', ref: 'u6a718b46', ref_label: 'DJ Benga', shares: 1, visits: 2, rsvps: 1 }),
  row({ source: 'link', ref: 'pass-benga', ref_label: 'Benga 20% off', visits: 6, pass_claims: 3, sales_cents: 4800 }),
  row({ event_id: 'e2', event_title: 'Other', source: 'x', visits: 1 }),
  row({ event_id: null, event_title: null, source: 'copy', visits: 9 }),
]
assert.deepEqual(totals(rows), { shares: 4, visits: 32, visitors: 0, rsvps: 3, orders: 1, tickets: 2, pass_claims: 3, sales_cents: 9800 }, 'strings from bigint columns are summed as numbers')
const ch = byChannel(rows)
assert.equal(ch[0].key, 'whatsapp'); assert.equal(ch[0].visits, 14); assert.equal(ch[0].sales_cents, 5000); assert.equal(ch[0].label, 'WhatsApp')
assert.ok(ch.some(c => c.key === 'link' && c.label === 'Pass link (no button)') && ch.some(c => c.key === 'x' && c.label === 'X') && ch.some(c => c.key === 'sms' && c.label === 'Text message'))
const rf = byRef(rows)
assert.equal(rf[0].key, 'u6a718b46'); assert.equal(rf[0].label, 'DJ Benga'); assert.equal(rf[0].visits, 12); assert.equal(rf[0].rsvps, 3)
assert.ok(rf.some(r => r.key === '' && r.label === 'No promoter'))
assert.equal(refLabel('u6a718b46', null), 'Promoter u6a718b46'); assert.equal(refLabel('u6a718b46', null, true), 'Your link')
assert.equal(refLabel('pass-benga', null, true), 'Pass link: benga'); assert.equal(refLabel('', null, true), 'Plain links')
const ev = byEvent(rows)
assert.deepEqual(ev.map(e => e.key), ['e1', 'e2'], 'rows without an event are not events; most active first'); assert.equal(ev[0].title, 'Afro Night')
assert.equal(conversions({ rsvps: 2, orders: 1, pass_claims: 3 }), 6)
assert.equal(money(0), '$0'); assert.equal(money(5000), '$50'); assert.equal(money('4850'), '$48.50'); assert.equal(money(null), '$0')
assert.equal(sourceLabel('native'), 'Share sheet'); assert.equal(sourceLabel('instagram'), 'Instagram Story'); assert.equal(sourceLabel('facebook'), 'Facebook')
assert.deepEqual(byChannel(null), []); assert.deepEqual(totals(undefined), totals([]))
console.log('shareStats tests passed')
