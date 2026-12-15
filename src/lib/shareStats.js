// Share results: turns the rows of admin_share_breakdown / my_share_stats (supabase/migrations/20270108000000_share_attribution.sql) into what the
// screens show. Pure: no React, no network. A row = one event + one channel (utm_source) + one referrer (ref), with counts.
import { channelLabel } from './adminAnalytics.js'

export const NUM = ['shares', 'visits', 'visitors', 'rsvps', 'orders', 'tickets', 'pass_claims', 'sales_cents']
const zero = () => Object.fromEntries(NUM.map(k => [k, 0]))
const add = (acc, r) => { for (const k of NUM) acc[k] += Number(r?.[k]) || 0; return acc }
// "people who did something after arriving": RSVPs + paid orders + pass claims
export const conversions = (t) => (Number(t.rsvps) || 0) + (Number(t.orders) || 0) + (Number(t.pass_claims) || 0)
export const activity = (t) => (Number(t.visits) || 0) + (Number(t.shares) || 0) + conversions(t)

export const totals = (rows) => (Array.isArray(rows) ? rows : []).reduce(add, zero())

// Group rows by a key function, sum the counts, most active first.
export function rollup(rows, keyOf, extra = () => ({})) {
  const m = new Map()
  for (const r of Array.isArray(rows) ? rows : []) {
    const k = keyOf(r)
    if (!m.has(k)) m.set(k, { key: k, ...zero(), ...extra(r) })
    add(m.get(k), r)
    const o = m.get(k); if (!o.label && extra(r).label) o.label = extra(r).label
  }
  return [...m.values()].sort((a, b) => (activity(b) - activity(a)) || (b.sales_cents - a.sales_cents) || String(a.key).localeCompare(String(b.key)))
}

export const byEvent = (rows) => rollup((rows || []).filter(r => r.event_id), r => r.event_id, r => ({ event_id: r.event_id, title: r.event_title || '', date: r.event_date || null }))
// "link" = someone who opened a pass link that carried no button tag
export const sourceLabel = (s) => (s === 'link' ? 'Pass link (no button)' : s === 'native' ? 'Share sheet' : channelLabel(s))
export const byChannel = (rows) => rollup(rows, r => r.source || '-', r => ({ label: sourceLabel(r.source) }))
// who shared it: a promoter / DJ / pass link by name, or "plain link" for everyone else
export const refLabel = (ref, label, mine = false) => {
  if (!ref) return mine ? 'Plain links' : 'No promoter'
  if (label) return label
  if (/^pass-/.test(ref)) return (mine ? 'Pass link: ' : 'Pass link ') + ref.slice(5)
  return mine ? 'Your link' : 'Promoter ' + ref
}
export const byRef = (rows, mine = false) => rollup(rows, r => r.ref || '', r => ({ label: refLabel(r.ref || '', r.ref_label, mine) }))

// dollars from cents: $0, $25, $25.50
export const money = (cents) => { const n = (Number(cents) || 0) / 100; return '$' + (Number.isInteger(n) ? String(n) : n.toFixed(2)) }
