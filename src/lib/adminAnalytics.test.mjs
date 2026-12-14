import assert from 'node:assert/strict'
import { ACTIONS, dayKeys, pctChange, buildAnalytics, channelLabel } from './adminAnalytics.js'
// (the module imports ./supabase.js only for the RPC helpers; nothing here calls it)

assert.deepEqual(dayKeys(3, '2026-12-14'), ['2026-12-12', '2026-12-13', '2026-12-14'])
assert.deepEqual(dayKeys(2, '2027-01-01'), ['2026-12-31', '2027-01-01'], 'year boundary')
assert.equal(pctChange(15, 10), 50); assert.equal(pctChange(5, 10), -50); assert.equal(pctChange(0, 0), 0); assert.equal(pctChange(4, 0), null); assert.equal(pctChange(0, 5), -100)

// 3-day ranges: current = Dec 12-14, previous = Dec 9-11; anything older is ignored
const rows = [
  { day: '2026-12-14', action: 'share', channel: 'whatsapp', n: 6, sessions: 4, users: 0 },
  { day: '2026-12-14', action: 'share', channel: 'copy', n: 2, sessions: 2, users: 1 },
  { day: '2026-12-13', action: 'share', channel: 'whatsapp', n: '3', sessions: 3, users: 0 },
  { day: '2026-12-13', action: 'share_open', channel: 'wa', n: 4, sessions: 4, users: 0 },
  { day: '2026-12-10', action: 'share', channel: 'copy', n: 5, sessions: 5, users: 0 },
  { day: '2026-12-09', action: 'ticket_tap', channel: 'sheet', n: 2, sessions: 2, users: 0 },
  { day: '2026-12-01', action: 'share', channel: 'copy', n: 99, sessions: 9, users: 0 },
  { day: '2026-12-14', action: 'mystery', channel: 'x', n: 50 },
]
const a = buildAnalytics(rows, 3, '2026-12-14')
assert.equal(a.cur.share, 11); assert.equal(a.prev.share, 5); assert.equal(a.change.share, 120)
assert.equal(a.cur.share_open, 4); assert.equal(a.change.share_open, null)
assert.equal(a.cur.ticket_tap, 0); assert.equal(a.prev.ticket_tap, 2); assert.equal(a.change.ticket_tap, -100)
assert.deepEqual(a.series.share, [0, 3, 8]); assert.deepEqual(a.series.all, [0, 7, 8])
assert.deepEqual(a.channels.share, [{ channel: 'whatsapp', n: 9 }, { channel: 'copy', n: 2 }])
assert.deepEqual(a.channels.share_open, [{ channel: 'wa', n: 4 }])
assert.equal(a.empty, false)
// no rows (or an error shape) -> empty, zero-filled
for (const bad of [[], null, undefined, 'x']) { const e = buildAnalytics(bad, 7, '2026-12-14'); assert.equal(e.empty, true); assert.equal(e.series.all.length, 7); assert.equal(e.cur.share, 0) }
assert.equal(ACTIONS.length, 5)
assert.equal(channelLabel('wa'), 'WhatsApp link'); assert.equal(channelLabel('zzz'), 'zzz'); assert.equal(channelLabel(null), 'No channel')
console.log('adminAnalytics tests passed')

// paid tickets
import { buildSales, buildFunnel, money } from './adminAnalytics.js'
const sales = [
  { day: '2026-12-14', paid_orders: 2, paid_tickets: 3, gross_cents: 5000, refunded_tickets: 1, refunded_cents: 2000 },
  { day: '2026-12-13', paid_orders: '1', paid_tickets: '1', gross_cents: '1500', refunded_tickets: 0, refunded_cents: 0 },
  { day: '2026-12-10', paid_orders: 1, paid_tickets: 2, gross_cents: 3000, refunded_tickets: 0, refunded_cents: 0 },
  { day: '2026-12-01', paid_orders: 9, paid_tickets: 9, gross_cents: 99999, refunded_tickets: 0, refunded_cents: 0 },
]
const s = buildSales(sales, 3, '2026-12-14')
assert.equal(s.cur.paid_tickets, 4); assert.equal(s.cur.paid_orders, 3); assert.equal(s.cur.gross_cents, 6500); assert.equal(s.cur.refunded_cents, 2000)
assert.equal(s.prev.paid_tickets, 2); assert.equal(s.change.paid_tickets, 100); assert.equal(s.change.gross_cents, 117)
assert.deepEqual(s.series.tickets, [0, 1, 3]); assert.deepEqual(s.series.revenue, [0, 1500, 5000])
assert.equal(s.empty, false); assert.equal(buildSales(null, 7, '2026-12-14').empty, true)
assert.equal(money(6500), '$65.00'); assert.equal(money(0), '$0.00'); assert.equal(money(123456), '$1,234.56')
const f = buildFunnel(106, 95, 3)
assert.deepEqual(f.map(x => x.n), [106, 95, 3]); assert.equal(f[1].pct, 90); assert.equal(f[2].pct, 3); assert.equal(f[0].pct, null)
assert.equal(buildFunnel(0, 0, 0)[1].pct, null)
console.log('adminAnalytics sales tests passed')
