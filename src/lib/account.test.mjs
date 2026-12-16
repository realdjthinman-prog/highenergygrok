import assert from 'node:assert/strict'
import { signInMethods, linkErrorText, venueForm, venueProblems, venuePatch, cleanWebsite, VENUE_FIELDS, VENUE_COPY, venueRequestState, releasable, releaseKind,
  deleteConfirmed, exportFileName, exportDocument, cardMaps, cardName, BLOCKER_TITLE } from './account.js'

// sign-in methods
let m = signInMethods({ email: 'a@b.co', phone: '' }, [{ provider: 'email' }, { provider: 'google', identity_data: { email: 'a@gmail.com' } }], { google: true, facebook: true, phone: true })
assert.deepEqual(m.map(x => x.key + ':' + x.linked), ['email:true', 'google:true', 'facebook:false', 'phone:false'])
assert.equal(m.find(x => x.key === 'google').detail, 'a@gmail.com')
m = signInMethods({ phone: '13135550100' }, [{ provider: 'phone' }], { google: true })
assert.deepEqual(m.map(x => x.key + ':' + x.linked + ':' + x.available), ['google:false:true', 'facebook:false:false', 'phone:true:false'])
assert.equal(m.find(x => x.key === 'phone').detail, '+13135550100')
assert.match(linkErrorText({ code: 'manual_linking_disabled' }), /isn’t switched on/)
assert.match(linkErrorText({ message: 'Identity is already linked to another user' }), /another High Energy account/)
assert.match(linkErrorText({ code: 'phone_exists' }), /number already belongs/)

// the venue form = he_venue_clean
const ok = { name: 'Spot Lounge', address: '100 Woodward Ave', city: 'Detroit', state: 'MI', zip: '48226', phone: '(313) 555-0100', website: 'spotlounge.com', instagram: '@SpotLounge', bio: 'Fridays' }
assert.deepEqual(venueProblems(ok), {})
assert.deepEqual(venuePatch(ok), { name: 'Spot Lounge', address: '100 Woodward Ave', city: 'Detroit', state: 'MI', zip: '48226', phone: '(313) 555-0100', website: 'https://spotlounge.com', instagram: 'spotlounge', bio: 'Fridays' })
assert.deepEqual(venueProblems({ ...ok, name: 'S', address: '', city: '', state: 'M', zip: '!', phone: '12', website: 'not a site', instagram: 'a/b', bio: 'x'.repeat(501) }),
  { name: 'venue_name', address: 'venue_address', city: 'venue_city', state: 'venue_state', zip: 'venue_zip', phone: 'venue_phone', website: 'venue_website', instagram: 'venue_ig', bio: 'venue_bio' })
assert.deepEqual(venueProblems({ ...ok, zip: '', phone: '', website: '', instagram: '', bio: '' }), {}, 'optional fields may be empty')
assert.equal(venuePatch({ ...ok, zip: '', phone: '', website: '', instagram: '', bio: '' }).website, null, 'an empty field clears it')
assert.equal(cleanWebsite('http://x.com/a'), 'https://x.com/a')
for (const p of Object.values(venueProblems({}))) assert.ok(VENUE_COPY[p], p)
assert.deepEqual(Object.keys(venueForm(null)), VENUE_FIELDS)
assert.equal(venueForm({ instagram: 'spot' }).instagram, '@spot')
// edit = create: what the edit sheet starts from (he_venue_json) saves back unchanged
const back = venuePatch(venueForm({ ...venuePatch(ok), venue_id: 'v', events: 3 }))
assert.deepEqual(back, venuePatch(ok))
assert.equal(venueRequestState(null), 'none'); assert.equal(venueRequestState({ status: 'pending' }), 'pending')

// delete account
assert.ok(releasable('venues') && releasable('pages') && !releasable('events'))
assert.equal(releaseKind('venues'), 'venue'); assert.equal(releaseKind('pages'), 'page')
assert.ok(deleteConfirmed(' delete ') && !deleteConfirmed('DELET'))
for (const k of ['admin', 'events', 'passes', 'pay_links', 'packages', 'venues', 'pages']) assert.ok(BLOCKER_TITLE[k], k)

// download
assert.equal(exportFileName(new Date('2026-12-15T12:00:00Z')), 'highenergy-my-data-2026-12-15.json')
const doc = exportDocument({ profile: { display_name: 'Ada' }, bookings: [] }, { id: 'u1', email: 'a@b.co', phone: '13135550100', user_metadata: { full_name: 'Ada O' } }, [{ provider: 'phone' }, { provider: 'google' }])
assert.deepEqual(doc.account.sign_in_methods, ['phone', 'google']); assert.equal(doc.account.phone, '+13135550100'); assert.equal(doc.profile.display_name, 'Ada')

// guest cards
const c = cardMaps([{ seat_id: 's1', pass_id: 'p1', unit_no: 2, display_name: 'Ada', avatar_url: 'https://x/a.jpg' }, { seat_id: 's2', display_name: '', avatar_url: 'javascript:x' }, { seat_id: 's3', display_name: 'Kwame', avatar_url: null }])
assert.equal(c.bySeat.size, 2, 'a card with neither a name nor a safe picture is dropped')
assert.equal(c.byUnit.get('p1:2').name, 'Ada')
assert.equal(c.bySeat.get('s3').avatar, '')
assert.equal(cardName(null, 'Ada O.'), 'Ada O.'); assert.equal(cardName(c.bySeat.get('s1'), 'Ada O.'), 'Ada')
console.log('account tests OK')
