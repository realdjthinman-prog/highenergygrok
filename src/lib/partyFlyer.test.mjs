// Run with: node src/lib/partyFlyer.test.mjs   (also part of npm test): the host's Download and Share of the approved birthday flyer
import assert from 'node:assert/strict'
import { flyerLive, birthdayFlyerEv, birthdayShareText, birthdayShareUrl, downloadBirthdayFlyer, shareBirthdayFlyer } from './partyFlyer.js'
import { rowItem, eventMediaItems } from './media.js'

const live = { stage: 'live', honoree_name: 'Keisha Morgan', event: { id: 'ev1', title: 'AFRO Plus Dancehall', event_date: '2027-01-07' }, flyer: { url: 'https://media.highenergy.app/u/abc/flyer.jpg' } }
assert.equal(flyerLive(live), true); assert.equal(flyerLive({ ...live, stage: 'flyer_review' }), false, 'a draft is not downloadable'); assert.equal(flyerLive({ ...live, flyer: {} }), false)
assert.equal(birthdayFlyerEv(live).title, 'Birthday Keisha Morgan')
assert.equal(birthdayShareText(live), "Come celebrate Keisha's birthday at AFRO Plus Dancehall, Thu Jan 7")
assert.equal(birthdayShareUrl(live), 'https://highenergy.app/afro-plus-dancehall')   // link only: the event-name link, no ?src
assert.equal(await downloadBirthdayFlyer({ ...live, stage: 'processing' }), 'failed')
// download = the existing save path (full resolution through /api/flyer?download=1), here with fakes
const saved = []
const dl = await downloadBirthdayFlyer(live, { fetch: async (href) => { saved.push(href); return { ok: true, url: href, headers: { get: () => null }, blob: async () => ({ size: 10, type: 'image/jpeg' }) } }, mobile: false, download: (b, name) => saved.push(name), File: class { constructor(p, n, o) { this.name = n; this.type = o.type } } })
assert.equal(dl, 'downloaded'); assert.match(saved[0], /\/api\/flyer\?r=u%2Fabc%2Fflyer\.jpg|\/api\/flyer\?r=u\/abc\/flyer\.jpg/); assert.match(saved[0], /download=1/); assert.match(saved[1], /^birthday-keisha-morgan-2027-01-07\.jpg$/)
// share: the phone's share sheet with the file when it can, else the link
class F { constructor(p, n, o) { this.parts = p; this.name = n; this.type = o.type } }
const fetchOk = async () => ({ ok: true, blob: async () => ({ size: 100, type: 'image/jpeg' }) })
let shared
assert.equal(await shareBirthdayFlyer(live, { origin: 'https://highenergy.app', fetchImpl: fetchOk, FileImpl: F, share: async (d) => { shared = d }, canShareFiles: () => true }), 'shared')
assert.equal(shared.files[0].name, 'birthday-keisha-morgan-2027-01-07.jpg'); assert.match(shared.url, /^https:\/\/highenergy\.app\/afro-plus-dancehall(-[0-9a-z-]+)?$/, shared.url); assert.equal(shared.text, undefined); assert.equal(shared.title, undefined)
let linked
assert.equal(await shareBirthdayFlyer(live, { origin: 'https://h.app', fetchImpl: fetchOk, FileImpl: F, share: async () => { throw new Error('should not') }, canShareFiles: () => false, link: async (p) => { linked = p; return 'copied' } }), 'copied')
assert.deepEqual(Object.keys(linked), ['url']); assert.match(linked.url, /^https:\/\/highenergy\.app\/afro-plus-dancehall(-[0-9a-z-]+)?$/)
assert.equal(await shareBirthdayFlyer(live, { fetchImpl: async () => { throw new Error('offline') }, FileImpl: F, share: async () => {}, link: async () => 'shared' }), 'shared', 'a failed fetch falls back to the link')
assert.equal(await shareBirthdayFlyer(live, { fetchImpl: fetchOk, FileImpl: F, share: async () => { const e = new Error('x'); e.name = 'AbortError'; throw e }, canShareFiles: () => true }), 'cancelled')
assert.equal(await shareBirthdayFlyer({ ...live, stage: 'flyer_review' }, {}), 'failed')
// personal birthday event link takes precedence over the event's generic slug
const withSlug = { ...live, share_slug: 'miracles-birthday' }
assert.equal(birthdayShareUrl(withSlug), 'https://highenergy.app/miracles-birthday')
let slugShared
assert.equal(await shareBirthdayFlyer(withSlug, { fetchImpl: fetchOk, FileImpl: F, share: async (d) => { slugShared = d }, canShareFiles: () => true }), 'shared')
assert.equal(slugShared.url, 'https://highenergy.app/miracles-birthday')

// birthday package flyers stay out of public event media viewer (defense in depth alongside list_event_media)
const bdayRow = { id: 'm1', media_type: 'image', category: 'birthday', source: 'party_flyer', status: 'approved', is_flyer: false, url: 'https://media.highenergy.app/u/abc/bday.jpg' }
const promoRow = { id: 'm2', media_type: 'video', category: 'promo', source: 'upload', status: 'approved', is_flyer: true, url: 'https://media.highenergy.app/u/abc/promo.mp4', poster_url: 'https://media.highenergy.app/u/abc/poster.jpg' }
assert.equal(rowItem(bdayRow, live.event), null)
assert.equal(rowItem({ ...bdayRow, source: 'upload' }, live.event), null)
assert.ok(rowItem(promoRow, live.event))
const items = eventMediaItems({ title: 'AFRO Plus Dancehall', flyer_url: 'https://media.highenergy.app/u/abc/main.jpg' }, [promoRow, bdayRow])
assert.ok(!items.some((i) => i.src.includes('bday.jpg')), 'birthday flyer must not appear in public media items')
// celebration package: download name and share text say celebration
const celeb = { ...live, honoree_name: 'Dana Cole', package_type: 'celebration' }
assert.equal(birthdayFlyerEv(celeb).title, 'Celebration Dana Cole'); assert.equal(birthdayFlyerEv(live).title, 'Birthday Keisha Morgan')
assert.equal(birthdayShareText(celeb), "Come celebrate Dana's celebration at AFRO Plus Dancehall, Thu Jan 7")
console.log('party flyer tests passed')
