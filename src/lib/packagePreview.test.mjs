// Run with: node src/lib/packagePreview.test.mjs   (also part of npm test): link previews for the package page and a guest invite, through the real middleware
import assert from 'node:assert/strict'
import { packagePreview, invitePreview, packageSharePreview, ticketViewPreview } from './packagePreview.js'
import middleware, { invitePage, packageSharePage, ticketViewPage, renderPreviewHtml } from '../../middleware.js'

const EV = 'eeeeeeee-0000-4000-8000-000000000001'
const TOKEN = 'b'.repeat(32)
const ev = { id: EV, title: 'AFRO Plus Dancehall', event_date: '2027-01-07', start_time: '21:00', end_time: '02:00', venue: 'The Office Ultra Lounge', status: 'active', main_page_status: 'approved',
  flyer_url: 'https://media.highenergy.app/u/x/event.jpg', flyer_width: 1080, flyer_height: 1350,
  ticket_pricing_tiers: [{ id: 'rsvp', name: 'RSVP', price: 0 }, { id: 'birthday', name: 'Birthday Package', price: 150, notes: 'Booth + entry for 4', quantity: 12, package: { type: 'birthday', slug: 'birthday', seats: 4, needs: { photo: true } } }] }

const pp = packagePreview(ev, 'birthday', 'https://highenergy.app', new Date('2026-12-15T12:00:00Z'))
assert.equal(pp.title, 'Birthday Package · Afro Plus Dancehall'); assert.match(pp.description, /Booth \+ entry for 4 · \$150 · /); assert.match(pp.description, /Book by Tue, Jan 5/)
assert.equal(pp.path, '/e/' + EV + '/birthday'); assert.equal(pp.open, '/?focus=' + EV + '&package=birthday&app=1')
assert.equal(packagePreview(ev, 'nope'), null); assert.equal(packagePreview({ ...ev, ticket_pricing_tiers: [] }, 'birthday'), null)
assert.equal(packagePreview({ ...ev, ticket_pricing_tiers: JSON.stringify(ev.ticket_pricing_tiers) }, 'birthday').title, pp.title, 'tiers may arrive as JSON text')

const html = renderPreviewHtml({ ev, id: EV, origin: 'https://highenergy.app', override: pp })
assert.match(html, /<meta property="og:title" content="Birthday Package · Afro Plus Dancehall">/); assert.match(html, new RegExp('<meta property="og:url" content="https://highenergy.app/e/' + EV + '/birthday">'))
assert.match(html, /og:image" content="https:\/\/highenergy\.app\/api\/flyer\?/); assert.ok(!html.includes('application/ld+json'), 'a package page carries no event structured data')
assert.match(html, /location\.replace\("\/\?focus=eeeeeeee[^"]*package=birthday&app=1"\)/)
const plain = renderPreviewHtml({ ev, id: EV, origin: 'https://highenergy.app' })
assert.match(plain, /og:title" content="Afro Plus Dancehall"/); assert.ok(plain.includes('application/ld+json'), 'the event page keeps its structured data')

// invite preview: first name only, the approved flyer replaces the event flyer
const info = { honoree_first: 'Keisha', flyer_url: 'https://media.highenergy.app/u/y/birthday.jpg', event_id: EV, event: { title: ev.title } }
const ip = invitePreview(info, ev, TOKEN, new Date('2026-12-15T12:00:00Z'))
assert.equal(ip.override.title, "You're invited to Keisha's birthday · Afro Plus Dancehall"); assert.equal(ip.ev.flyer_url, info.flyer_url); assert.equal(ip.ev.flyer_width, null)
assert.equal(invitePreview({ honoree_first: 'Keisha', event_id: EV }, ev, TOKEN).ev.flyer_url, ev.flyer_url, 'before approval the event flyer shows')
const ih = renderPreviewHtml({ ev: ip.ev, id: EV, origin: 'https://highenergy.app', override: ip.override })
assert.match(ih, /og:title" content="You&#39;re invited to Keisha&#39;s birthday · Afro Plus Dancehall"/); assert.match(ih, /birthday\.jpg/); assert.ok(!/Morgan/.test(ih), 'only the first name')

// through the middleware: a crawler gets the cards, a person gets the app
const realFetch = globalThis.fetch
const calls = []
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); calls.push(u.pathname + u.search)
  if (u.pathname.endsWith('/rpc/package_invite_preview')) return JSON.parse(init.body).p_token === TOKEN ? Response.json(info) : Response.json(null)
  if (u.pathname.endsWith('/rpc/package_share_preview')) return JSON.parse(init.body).p_slug === 'miracles-birthday' ? Response.json({ share_slug: 'miracles-birthday', honoree_first: 'Miracle', flyer_url: 'https://media.highenergy.app/u/y/miracle.jpg', event_id: EV }) : Response.json(null)
  if (u.pathname.endsWith('/rpc/ticket_view_preview')) return JSON.parse(init.body).p_view_id === '9mhHsc5KpiS96RfQBnonwT' ? Response.json({ event_id: EV, flyer_url: 'https://media.highenergy.app/u/y/miracle.jpg', honoree_first: 'Miracle' }) : Response.json(null)
  if (u.pathname.endsWith('/rpc/pass_link_preview')) return Response.json(null)
  if (u.pathname.endsWith('/api/rsvp/pass-where')) return new Response(null, { status: 404 })
  if (u.pathname.endsWith('/rpc/resolve_event_id')) return Response.json(EV)
  if (u.pathname.endsWith('/rest/v1/events')) return Response.json([ev])
  return Response.json([])
}
const ask = (path, ua) => middleware(new Request('https://highenergy.app' + path, { headers: ua ? { 'user-agent': ua } : {} }))
const FB = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)'
let r = await ask('/e/' + EV + '/birthday', FB)
assert.equal(r.status, 200); let body = await r.text()
assert.match(body, /og:title" content="Birthday Package · Afro Plus Dancehall"/); assert.equal(r.headers.get('x-robots-tag'), 'noindex')
r = await ask('/e/' + EV + '/nothing', FB); body = await r.text()
assert.match(body, /og:title" content="Afro Plus Dancehall"/, 'an unknown slug falls back to the event card')
r = await ask('/claim/' + TOKEN, FB); body = await r.text()
assert.equal(r.status, 200); assert.match(body, /You&#39;re invited to Keisha&#39;s birthday/); assert.equal(r.headers.get('x-robots-tag'), 'noindex'); assert.equal(r.headers.get('cache-control'), 'private, no-store')
r = await ask('/claim/' + 'c'.repeat(32), FB)   // unknown / used / revoked: the app's own page, no card
assert.ok(r.headers.get('x-middleware-next') || r.status !== 200 || !(await r.clone().text()).includes('invited to'), 'a closed invite gets no preview')
const before = calls.length
r = await ask('/claim/' + TOKEN, 'Mozilla/5.0 (iPhone) Safari/604.1')   // a person: no lookup at all
assert.equal(calls.length, before, 'people never trigger the preview lookup')
r = await ask('/claim/' + TOKEN + '?app=1', FB); assert.equal(calls.length, before, 'the app hop skips it too')
const direct = await invitePage('c'.repeat(32), 'https://highenergy.app'); assert.equal(direct, null)

// personal birthday event share link (/<share_slug>): previews the birthday flyer (not event promo video)
const sp = packageSharePreview({ honoree_first: 'Miracle', flyer_url: 'https://media.highenergy.app/u/y/miracle.jpg', event_id: EV }, { ...ev, flyer_media_type: 'video', flyer_media_url: 'https://media.highenergy.app/u/x/promo.mp4' }, 'miracles-birthday', new Date('2026-12-15T12:00:00Z'))
assert.equal(sp.override.title, "Miracle's birthday · Afro Plus Dancehall")
assert.equal(sp.override.path, '/miracles-birthday')
assert.equal(sp.ev.flyer_url, 'https://media.highenergy.app/u/y/miracle.jpg')
assert.equal(sp.ev.flyer_media_type, 'image'); assert.equal(sp.ev.flyer_media_url, null)
r = await ask('/miracles-birthday', FB); body = await r.text()
assert.equal(r.status, 200); assert.match(body, /Miracle&#39;s birthday · Afro Plus Dancehall/); assert.match(body, /miracle.jpg/); assert.equal(r.headers.get('x-robots-tag'), 'noindex')
assert.equal(await packageSharePage('unknown-slug', 'https://highenergy.app'), null)

// ticket receipt link (/t/<view_id>): previews the birthday flyer when tied to a live birthday package
const tp = ticketViewPreview({ event_id: EV, flyer_url: 'https://media.highenergy.app/u/y/miracle.jpg', honoree_first: 'Miracle' }, ev, '9mhHsc5KpiS96RfQBnonwT', new Date('2026-12-15T12:00:00Z'))
assert.equal(tp.override.title, "Miracle's birthday ticket · Afro Plus Dancehall")
assert.equal(tp.override.path, '/t/9mhHsc5KpiS96RfQBnonwT')
assert.equal(tp.ev.flyer_url, 'https://media.highenergy.app/u/y/miracle.jpg')
r = await ask('/t/9mhHsc5KpiS96RfQBnonwT', FB); body = await r.text()
assert.equal(r.status, 200); assert.match(body, /Miracle&#39;s birthday ticket · Afro Plus Dancehall/); assert.match(body, /miracle.jpg/); assert.equal(r.headers.get('x-robots-tag'), 'noindex'); assert.equal(r.headers.get('cache-control'), 'private, no-store')
assert.equal(await ticketViewPage('AAAAAAAAAAAAAAAAAAAAAA', 'https://highenergy.app'), null)
// celebration packages say celebration in their previews; birthday packages keep saying birthday
const cel = { honoree_first: 'Dana', package_type: 'celebration', flyer_url: 'https://media.highenergy.app/u/y/dana.jpg', event_id: EV }
assert.equal(packageSharePreview(cel, ev, 'danas-celebration').override.title, "Dana's celebration · Afro Plus Dancehall")
assert.equal(ticketViewPreview(cel, ev, '9mhHsc5KpiS96RfQBnonwT').override.title, "Dana's celebration ticket · Afro Plus Dancehall")
assert.equal(invitePreview(cel, ev, TOKEN).override.title, "You're invited to Dana's celebration · Afro Plus Dancehall")
assert.equal(packageSharePreview({ ...cel, package_type: 'birthday' }, ev, 'danas-birthday').override.title, "Dana's birthday · Afro Plus Dancehall")
assert.equal(invitePreview({ ...info, package_type: undefined }, ev, TOKEN).override.title, ip.override.title, 'no type = birthday (as before)')
globalThis.fetch = realFetch
console.log('package preview tests passed')
