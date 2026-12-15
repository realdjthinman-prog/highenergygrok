// Run with: node src/lib/passPreview.test.mjs   (also part of npm test): the link-preview card for a pass link
import assert from 'node:assert/strict'
import { passPreview, dealText } from './passPreview.js'
import middleware from '../../middleware.js'

assert.equal(dealText({ due_cents: 1600, pct_off: 20 }), '20% off · $16'); assert.equal(dealText({ due_cents: 0, pct_off: 100 }), 'Free pass'); assert.equal(dealText({ due_cents: 1250, pct_off: 0 }), '$12.50')
const ev = { id: 'e1', title: 'AFRO Plus Dancehall', event_date: '2027-01-07T00:00:00Z', start_time: '21:00', end_time: '02:00', venue: 'The Office Ultra Lounge', venue_info: { city: 'Detroit' } }
const info = { label: 'Benga', pct_off: 20, due_cents: 1600, face_cents: 2000, event_id: 'e1' }
const p = passPreview(info, ev, 'benga', new Date('2026-12-15T12:00:00Z'))
assert.match(p.override.title, /^Benga’s link · /); assert.match(p.override.title, /Afro Plus Dancehall/i)
assert.match(p.override.description, /20% off · \$16/); assert.match(p.override.description, /Office Ultra Lounge, Detroit/); assert.match(p.override.description, /claim yours$/)
assert.equal(p.override.path, '/p/benga'); assert.equal(p.override.open, '/p/benga?app=1'); assert.equal(p.ev, ev)
assert.equal(passPreview(null, ev, 'benga'), null); assert.equal(passPreview(info, null, 'benga'), null); assert.equal(passPreview(info, ev, 'a b'), null); assert.equal(passPreview(info, ev, ''), null)
assert.doesNotMatch(JSON.stringify(p.override), /token|view_token|@/, 'nothing private in a preview')
assert.match(passPreview({ ...info, label: '' }, ev, 'x1').override.title, /^A pass · /)

// through the middleware: a crawler gets the card for a pass name, people get the app, a promoter's /p/<slug> page still works for crawlers
const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const rev = { ...ev, id: EV, status: 'active', main_page_status: 'approved', flyer_url: 'https://media.highenergy.app/u/x/event.jpg', flyer_width: 1080, flyer_height: 1350, event_date: '2027-01-07' }
const realFetch = globalThis.fetch
const calls = []
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); calls.push(u.pathname)
  if (u.pathname.endsWith('/rpc/pass_link_preview')) return JSON.parse(init.body).p_slug === 'benga' ? Response.json({ ...info, event_id: EV }) : Response.json(null)
  if (u.pathname.endsWith('/rpc/resolve_event_id')) return Response.json(EV)
  if (u.pathname.endsWith('/rest/v1/events')) return Response.json([rev])
  return Response.json([])
}
const ask = (path, ua) => middleware(new Request('https://highenergy.app' + path, { headers: ua ? { 'user-agent': ua } : {} }))
const FB = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'
let r = await ask('/p/benga', FB); let body = await r.text()
assert.equal(r.status, 200); assert.match(body, /og:title" content="Benga’s link · Afro Plus Dancehall"/); assert.match(body, /20% off · \$16/)
assert.equal(r.headers.get('x-robots-tag'), 'noindex'); assert.equal(r.headers.get('cache-control'), 'private, no-store'); assert.match(body, /location\.replace\("\/p\/benga\?app=1"\)/)
let n = calls.length
r = await ask('/p/benga', 'Mozilla/5.0 (iPhone) Safari/604.1'); assert.equal(calls.length, n, 'a person triggers no preview lookup')
r = await ask('/p/benga?app=1', FB); assert.equal(calls.length, n, 'the app hop skips it')
r = await ask('/p/some-promoter', FB); body = await r.text(); assert.ok(calls.includes('/rest/v1/rpc/pass_link_preview'))
assert.ok(!body.includes('claim yours'), 'a name that is not a pass falls through to the promoter page handling')
globalThis.fetch = realFetch
console.log('pass preview tests passed')
