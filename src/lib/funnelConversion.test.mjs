import assert from 'node:assert/strict'
import { captureAdParams, readAdParams, conversionPct, buildConversionRows } from './funnelConversion.js'
import { attrMeta } from '../../api/_lib/metaCapi.js'

const mem = new Map()
const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }

const first = captureAdParams('?utm_source=facebook&utm_medium=paid_social&utm_campaign=nye_ball&fbclid=IwAR12345abc', store)
assert.equal(first.utm_source, 'facebook')
assert.equal(first.utm_medium, 'paid_social')
assert.equal(first.utm_campaign, 'nye_ball')
assert.equal(first.fbclid, 'IwAR12345abc')

const later = captureAdParams('', store)
assert.equal(later.utm_source, 'facebook', 'persists across navigation without query params')
assert.equal(readAdParams(store).fbclid, 'IwAR12345abc')

const meta = attrMeta(
  { headers: { 'user-agent': 'TestBrowser/1.0' } },
  { attr: { eid: 'ic_12345678', utm_source: 'facebook', utm_medium: 'paid_social', utm_campaign: 'nye_ball' } },
  '11111111-1111-1111-1111-111111111111',
)
assert.equal(meta.m_eid, 'ic_12345678')
assert.equal(meta.m_utm_src, 'facebook')
assert.equal(meta.m_utm_med, 'paid_social')
assert.equal(meta.m_utm_cmp, 'nye_ball')

assert.equal(conversionPct(0, 100), null)
assert.equal(conversionPct(5, 0), null)
assert.equal(conversionPct(4, 162), 2.5)
assert.equal(conversionPct(10, 40), 25)

const built = buildConversionRows([{
  event_id: 'ev-1',
  title: 'NYE Ball',
  landing_views: 162,
  picker_views: 25,
  paid_orders: 5,
  paid_tickets: 7,
  paid_cents: 14000,
}])
assert.equal(built[0].pickerToPaidPct, 20)
assert.equal(built[0].landingToPaidPct, 3.1)

console.log('funnelConversion.test.mjs: all passed')
