// Run with: node src/lib/passPreview.test.mjs   (also part of npm test): the link-preview card for a pass link
import assert from 'node:assert/strict'
import { passPreview, dealText, shortDay, fitTitle, TITLE_MAX } from './passPreview.js'
import middleware from '../../middleware.js'

assert.equal(dealText({ due_cents: 1600, pct_off: 20 }), '$16 entry (20% off)'); assert.equal(dealText({ due_cents: 0, pct_off: 100 }), 'Free entry'); assert.equal(dealText({ due_cents: 1250, pct_off: 0 }), '$12.50 entry')
assert.equal(shortDay('2027-01-07', new Date('2026-12-15T12:00:00Z')), 'Thu Jan 7'); assert.equal(shortDay('2028-03-03', new Date('2026-12-15T12:00:00Z')), 'Fri Mar 3, 2028'); assert.equal(shortDay('nope'), '')
const ev = { id: 'e1', title: 'AFRO Plus Dancehall', event_date: '2027-01-07T00:00:00Z', start_time: '21:00', end_time: '02:00', venue: 'The Office Ultra Lounge', venue_info: { city: 'Detroit' } }
const info = { label: 'Benga', pct_off: 20, due_cents: 1600, face_cents: 2000, event_id: 'e1' }
const p = passPreview(info, ev, 'benga', new Date('2026-12-15T12:00:00Z'))
assert.equal(p.override.title, '🎟 Claim your ticket · Afro Plus Dancehall')
assert.equal(p.override.description, 'Benga sent you a ticket · $16 entry (20% off) · Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit')
const fp = passPreview({ ...info, label: 'Thinman', due_cents: 0, pct_off: 100 }, ev, 'afro-jan7', new Date('2026-12-15T12:00:00Z'))
assert.equal(fp.override.title, '🎟 Claim your free spot · Afro Plus Dancehall')
assert.equal(fp.override.description, 'Thinman sent you a free ticket · Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit')
assert.equal(passPreview({ ...info, due_cents: 0 }, ev, 'x1', new Date('2026-12-15T12:00:00Z'), { emoji: false }).override.title, 'Claim your free spot · Afro Plus Dancehall')
const long = passPreview({ ...info, due_cents: 0 }, { ...ev, title: 'The Annual Afrobeats Amapiano and Dancehall Winter Wonderland Takeover Night' }, 'x1').override
assert.ok([...long.title].length <= TITLE_MAX, long.title); assert.match(long.title, /^🎟 Claim your free spot · The Annual/); assert.match(long.title, /…$/); assert.match(long.description, /Thu Jan 7 · 9PM/)
for (const [st, txt] of [['sold_out', 'This link is full'], ['full', 'This link is full'], ['expired', 'This link has expired'], ['closed', 'This link is closed']]) {
  const c = passPreview({ ...info, state: st }, ev, 'x1', new Date('2026-12-15T12:00:00Z')).override
  assert.equal(c.title, 'Afro Plus Dancehall · ' + txt); assert.doesNotMatch(c.title + c.description, /claim|sent you/i); assert.match(c.description, /Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit/)
}
assert.equal(fitTitle('🎟 Claim your free spot · ', ''), '🎟 Claim your free spot')
assert.doesNotMatch(JSON.stringify(passPreview({ ...info, qty: 30, left: 30, opens: 5 }, ev, 'x1').override), /\b30\b|spots|left|remaining/, 'never a count in a preview')
assert.equal(p.override.path, '/p/benga'); assert.equal(p.override.open, '/p/benga?app=1'); assert.equal(p.ev, ev)
assert.equal(passPreview(null, ev, 'benga'), null); assert.equal(passPreview(info, null, 'benga'), null); assert.equal(passPreview(info, ev, 'a b'), null); assert.equal(passPreview(info, ev, ''), null)
assert.doesNotMatch(JSON.stringify(p.override), /token|view_token|@/, 'nothing private in a preview')
assert.match(passPreview({ ...info, label: '' }, ev, 'x1').override.description, /^Someone sent you a ticket/)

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
assert.equal(r.status, 200); assert.match(body, /og:title" content="🎟 Claim your ticket · Afro Plus Dancehall"/); assert.match(body, /og:description" content="Benga sent you a ticket · \$16 entry \(20% off\) · Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit"/)
assert.match(body, /twitter:title" content="🎟 Claim your ticket · Afro Plus Dancehall"/); assert.match(body, /og:url" content="https:\/\/highenergy.app\/p\/benga"/); assert.match(body, /og:type" content="website"/)
for (const ua of ['Mozilla/5.0 (compatible; Applebot/0.1)', 'WhatsApp/2.23.20.0 A', 'Twitterbot/1.0', 'TelegramBot (like TwitterBot)']) { const b2 = await (await ask('/p/benga', ua)).text(); assert.match(b2, /og:title" content="🎟 Claim your ticket · Afro Plus Dancehall"/, ua) }
assert.equal(r.headers.get('x-robots-tag'), 'noindex'); assert.equal(r.headers.get('cache-control'), 'private, no-store'); assert.doesNotMatch(body, /location\.replace/, 'chat preview pages do not script-redirect (Messages preview)'); assert.match(body, /href="\/p\/benga\?app=1"/)
let n = calls.length
r = await ask('/p/benga', 'Mozilla/5.0 (iPhone) Safari/604.1'); assert.equal(calls.length, n, 'a person triggers no preview lookup')
r = await ask('/p/benga?app=1', FB); assert.equal(calls.length, n, 'the app hop skips it')
r = await ask('/p/some-promoter', FB); body = await r.text(); assert.ok(calls.includes('/rest/v1/rpc/pass_link_preview'))
assert.ok(!body.includes('sent you'), 'a name that is not a pass falls through to the promoter page handling')
globalThis.fetch = realFetch
console.log('pass preview tests passed')

// a full / closed link: crawlers get a 302 to the event's own page (its regular share card); people still get the app (it sends them there); unknown names keep the 404
{
  const { passFullRedirect } = await import('../../middleware.js')
  const real = globalThis.fetch
  const seen = []
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url); seen.push(u.pathname + u.search)
    if (u.pathname === '/api/rsvp/pass-where') { const k = u.searchParams.get('key'); return k === 'full-one' ? Response.json({ open: false, event_id: EV }) : k === 'benga' ? Response.json({ open: true, event_id: EV }) : new Response('{}', { status: 404 }) }
    if (u.pathname.endsWith('/rpc/pass_link_preview')) return JSON.parse(init.body).p_slug === 'benga' ? Response.json({ ...info, event_id: EV }) : Response.json(null)
    if (u.pathname.endsWith('/rpc/resolve_event_id')) return Response.json(EV)
    if (u.pathname.endsWith('/rest/v1/events')) return Response.json([rev])
    return Response.json([])
  }
  for (const path of ['/full-one', '/p/full-one']) {
    const res = await ask(path, FB)
    assert.equal(res.status, 302, path); assert.equal(res.headers.get('location'), 'https://highenergy.app/e/' + EV + '?from=pass-full'); assert.equal(res.headers.get('cache-control'), 'private, no-store')
  }
  assert.ok(seen.some((x) => x === '/api/rsvp/pass-where?key=full-one'))
  const n2 = seen.length; const ppl = await ask('/full-one', 'Mozilla/5.0 (iPhone) Safari/604.1'); assert.notEqual(ppl.status, 302); assert.equal(seen.length, n2, 'people: no lookup, the app redirects')
  const open = await ask('/benga', FB); assert.equal(open.status, 200); assert.match(await open.text(), /Claim your ticket/)
  const unknown = await ask('/no-such-link', FB); assert.equal(unknown.status, 404, 'an unknown name keeps the Not Found page')
  assert.equal(passFullRedirect(EV).status, 302)
  globalThis.fetch = real
}
console.log('pass full-link redirect tests passed')
