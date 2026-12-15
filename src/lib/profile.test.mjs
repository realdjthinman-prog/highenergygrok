import assert from 'node:assert/strict'
import * as P from './profile.js'
import { PUBLIC_ROLES, ROLES, chipRow, rolesByUser } from './roles.js'
import { isOwnAvatarKey, avatarKey } from './mediaKeys.js'
import { readFileSync } from 'node:fs'

// display name rules mirror save_my_profile
assert.equal(P.displayNameProblem('Ada Okafor'), '')
assert.equal(P.displayNameProblem("D'Angelo & Co."), '')
assert.equal(P.displayNameProblem('Zoë'), '')
assert.equal(P.displayNameProblem(''), '', 'empty is checked separately')
assert.equal(P.displayNameProblem('x'.repeat(41)), 'name_too_long')
assert.equal(P.displayNameProblem('  ' + 'x'.repeat(40) + '  '), '', 'trimmed first')
assert.equal(P.displayNameProblem('-dash'), 'name_bad_chars')
assert.equal(P.displayNameProblem('a<b>'), 'name_bad_chars')
assert.equal(P.displayNameProblem('me@x'), 'name_bad_chars')
assert.equal(P.displayNameProblem('Site Admin'), 'name_reserved')
assert.equal(P.displayNameProblem('High-Energy'), 'name_reserved', 'squashed "highenergy"')
assert.equal(P.displayNameProblem('Promoter Joe'), 'name_reserved')
assert.equal(P.cleanName('  a   b '), 'a b')
assert.match(P.profileErrorText({ details: 'page_taken' }), /Another account/)
assert.match(P.profileErrorText({ code: 'not_deployed' }), /aren’t switched on/)
assert.equal(P.profileErrorText({ message: 'x'.repeat(300) }), 'Something went wrong. Try again.')

// where the welcome may open on its own: never over sign-in, a claim, checkout or a ticket
for (const p of ['/', '/profile', '/calendar', '/genre/soca', '/dj/dj-benga', '/venue/the-spot', '/this-weekend']) assert.ok(P.welcomeMayOpenOn(p), p)
for (const p of ['/signin', '/signin?next=/claim/x', '/claim/abc', '/reserve/1', '/ticket/abc', '/t/1', '/pay/x', '/p/x', '/door/1', '/me/packages/1', '/tickets', '/create', '/admin/access', '/me/passes', '/e/1/x', '/events/1/recap'])
  assert.ok(!P.welcomeMayOpenOn(p), p)
assert.ok(!P.welcomeMayOpenOn('/', '?focus=abc&reserve=1'), 'the reserve sheet is open'); assert.ok(!P.welcomeMayOpenOn('/', '?package=1')); assert.ok(P.welcomeMayOpenOn('/', '?utm_source=ig'))
assert.ok(P.bookingCheckMayOpenOn('/reserve/1')); assert.ok(!P.bookingCheckMayOpenOn('/signin'))

// booking check
const u = { id: 'u' }
assert.deepEqual(P.bookingNeeds({ user: null }), { name: false, email: false, age: false })
assert.deepEqual(P.bookingNeeds({ user: u, profile: null, available: false, phoneOnly: true, contactEmail: '' }), { name: true, email: true, age: false }, 'no migration: only the old phone rule')
assert.deepEqual(P.bookingNeeds({ user: u, profile: { age_confirmed: false }, available: true, metaName: 'Ada', contactEmail: 'a@b.co', phoneOnly: false }), { name: false, email: false, age: true })
assert.equal(P.needsAny(P.bookingNeeds({ user: u, profile: { age_confirmed: true }, available: true, metaName: 'Ada', contactEmail: 'a@b.co' })), false)

// steps
assert.deepEqual(P.welcomeSteps({}), ['you', 'intent', 'sound'])
assert.deepEqual(P.welcomeSteps({ followCount: 2 }), ['you', 'intent', 'sound'], 'follow hidden below 3')
assert.deepEqual(P.welcomeSteps({ intent: 'dj', followCount: 3, askEmail: true }), ['you', 'intent', 'sound', 'follow', 'email', 'role'])
assert.deepEqual(P.welcomeSteps({ intent: 'going_out' }), ['you', 'intent', 'sound'])

// edit matches create: one form shape, a patch of only what changed
const prof = { display_name: 'Ada', city: 'Detroit', region: 'MI', country: 'US', city_source: 'ip', genres: ['soca', 'afrobeats'], intent: 'going_out' }
const f = P.profileForm(prof)
assert.deepEqual(P.profilePatch(f, { ...f }), {})
assert.deepEqual(P.profilePatch(f, { ...f, genres: ['afrobeats', 'soca'] }), {}, 'order does not matter')
assert.deepEqual(P.profilePatch(f, { ...f, display_name: '  Ada   O ' }), { display_name: 'Ada O' })
assert.deepEqual(P.profilePatch(f, { ...f, city: 'Windsor', region: 'ON', country: 'CA', city_source: 'typed' }), { city: 'Windsor', region: 'ON', country: 'CA', city_source: 'typed' })
assert.deepEqual(P.profileForm(null, 'Meta Name').display_name, 'Meta Name')
assert.deepEqual(Object.keys(P.profileForm(null)).sort(), [...P.PROFILE_FIELDS].sort(), 'the form holds exactly the saved fields')
// both screens render the same field components
const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
for (const c of ['NameField', 'EmailField', 'AgeTick', 'PictureField', 'IntentPicker', 'GenreChips', 'CityField']) {
  assert.match(src('../components/profile/WelcomeSheet.jsx'), new RegExp('<' + c + '\\b'), 'welcome uses ' + c)
  assert.match(src('../components/profile/ProfileEditSheet.jsx'), new RegExp('<' + c + '\\b'), 'editor uses ' + c)
}
assert.deepEqual(P.toggleGenre(['a'], 'b'), ['a', 'b']); assert.deepEqual(P.toggleGenre(['a', 'b'], 'a'), ['b'])

// city
assert.deepEqual(P.parseCityInput('Detroit, MI'), { city: 'Detroit', region: 'MI' })
assert.deepEqual(P.parseCityInput('  Southfield '), { city: 'Southfield', region: '' })
assert.equal(P.cityLabel({ city: 'Detroit', region: 'MI', country: 'US' }), 'Detroit, MI')
assert.equal(P.cityLabel({ city: 'Toronto', country: 'CA' }), 'Toronto, CA')
assert.equal(P.cityLabel({}), '')

// picture
assert.equal(P.initials('ada okafor'), 'AO'); assert.equal(P.initials(''), '?'); assert.equal(P.initials('Zoë'), 'Z'); assert.equal(P.initials('+13135550188'), '1'); assert.equal(P.initials('(DJ) Ray'), 'DR')
assert.deepEqual(P.avatarCrop(1000, 500), { sx: 250, sy: 0, s: 500, out: 256 })
assert.deepEqual(P.avatarCrop(100, 200), { sx: 0, sy: 50, s: 100, out: 100 }, 'never scaled up')
assert.ok(P.isShowableAvatar('https://pub-x.r2.dev/avatars/a.jpg')); assert.ok(!P.isShowableAvatar('javascript:alert(1)')); assert.ok(!P.isShowableAvatar(null))
const U = '0b6d1c1e-3f7a-4d2b-9c1e-2a3b4c5d6e7f'
const k = avatarKey({ userId: U, contentType: 'image/jpeg', now: 1, rand: 'ab' })
assert.equal(k, 'avatars/' + U + '/1-ab.jpg'); assert.ok(isOwnAvatarKey(k, U))
assert.ok(!isOwnAvatarKey('avatars/' + U + '/../x.jpg', U)); assert.ok(!isOwnAvatarKey('avatars/' + U + '/a.gif', U)); assert.ok(!isOwnAvatarKey(k, '11111111-1111-4111-8111-111111111111'))

// DJ
assert.equal(P.djRequestState(null), 'none')
assert.equal(P.djRequestState({ is_dj: true }), 'approved')
assert.equal(P.djRequestState({ dj_request: { status: 'pending' } }), 'pending')
assert.equal(P.djRequestState({ dj_request: { status: 'denied' } }), 'denied')
assert.deepEqual(P.FALLBACK_GENRES.map(g => g.slug), ['afrobeats', 'amapiano', 'dancehall', 'soca', 'reggae'])

// roles: DJ shows as a verified role, but is never a posting role
assert.ok(PUBLIC_ROLES.includes('dj')); assert.ok(!ROLES.includes('dj'))
assert.deepEqual(rolesByUser([{ user_id: 'a', roles: ['dj'] }]).get('a'), ['dj'])
const row = chipRow(['dj'], [{ label: 'DJ', kind: 'standard' }, { label: 'MC', kind: 'standard' }])
assert.deepEqual(row.all.map(c => c.label), ['DJ', 'MC'], 'the DJ badge shows once, as the verified role')
assert.ok(row.all[0].verified)

console.log('profile tests passed')
