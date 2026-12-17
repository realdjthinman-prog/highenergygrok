import assert from 'node:assert/strict'
import { catFollowKey, catFollowItem, catSlugOf, followedSlugs, singleFilter, catHref, isCatKind } from './categoryFollow.js'
import { FOLLOW_KINDS, itemToRow, kindOf, itemKey } from './followRemote.js'
import { buildRows } from './feedRows.js'
import { EVENT_TYPES, BASE_GENRES } from './categories.js'

// keys fit user_follows.target_key (^[a-z0-9]{1,120}$)
for (const s of ['hip-hop', 'new-years-eve', 'day_party', 'rnb']) assert.match(catFollowKey(s), /^[a-z0-9]{1,120}$/)
assert.equal(catFollowKey('Hip-Hop'), 'hiphop')
const it = catFollowItem('genre', 'hip-hop', 'Hip-Hop')
assert.deepEqual(itemToRow(it), { kind: 'genre', target_key: 'hiphop', target_name: 'Hip-Hop' })
for (const k of ['genre', 'occasion', 'event_type', 'theme']) { assert.ok(FOLLOW_KINDS.includes(k)); assert.equal(kindOf({ kind: k }), k); assert.ok(isCatKind(k)) }
assert.equal(kindOf({ kind: 'nope' }), 'entertainer', 'unknown kinds still read as entertainer')
assert.notEqual(itemKey({ kind: 'genre', key: 'soca' }), itemKey({ kind: 'entertainer', key: 'soca' }), 'a genre and a DJ with the same key do not collide')

const META = { on: true, types: EVENT_TYPES, genres: BASE_GENRES, occasions: [{ slug: 'new-years-eve', label: "New Year's Eve" }, { slug: 'christmas', label: 'Christmas' }], themes: [{ slug: 'all-white', label: 'All White' }, { slug: 'birthday', label: 'Birthday Bash' }] }
assert.equal(catSlugOf(META, 'genre', 'hiphop'), 'hip-hop')
assert.equal(catSlugOf(META, 'occasion', 'newyearseve'), 'new-years-eve')
assert.equal(catSlugOf(META, 'event_type', 'dayparty'), 'day_party')
assert.equal(catSlugOf(META, 'theme', 'gone'), '')
assert.deepEqual(followedSlugs(META, 'genre', new Set(['soca', 'hiphop'])), ['soca', 'hip-hop'].sort((a, b) => BASE_GENRES.findIndex(g => g.slug === a) - BASE_GENRES.findIndex(g => g.slug === b)))
assert.deepEqual(followedSlugs(META, 'genre', new Set()), [])
assert.equal(catHref('christmas'), '/c/christmas')
assert.deepEqual(singleFilter({ g: 'soca', t: '', o: '', th: '' }), { kind: 'genre', slug: 'soca' })
assert.deepEqual(singleFilter({ g: '', t: 'brunch', o: '', th: '' }), { kind: 'event_type', slug: 'brunch' })
assert.equal(singleFilter({ g: 'soca', t: '', o: 'christmas', th: '' }), null)
assert.equal(singleFilter({ g: '', t: '', o: '', th: '' }), null)

// followed categories lead the "For you" rows
let n = 0
const ev = (d, x) => ({ id: 'e' + (++n), title: 'E' + n, event_date: d, start_time: '21:00', end_time: '23:00', category: 'party', genres: [], occasions: [], themes: [], ...x })
const big = []
for (let i = 0; i < 30; i++) big.push(ev('2027-01-' + String(1 + (i % 28)).padStart(2, '0'), { genres: [i % 3 === 0 ? 'soca' : 'dancehall'], themes: i % 2 ? ['all-white'] : (i % 5 === 0 ? ['birthday'] : []), category: i % 4 ? 'party' : 'brunch' }))
const base = { events: big, now: new Date('2026-12-17T17:00:00Z'), today: '2026-12-17', meta: META, signedIn: true }
let rows = buildRows({ ...base, prefs: ['soca'] })
assert.equal(rows.find(r => r.kind === 'genre').label, 'For you · Soca')
rows = buildRows({ ...base, prefs: [], themePrefs: ['birthday'] })
const th = rows.find(r => r.kind === 'theme')
assert.ok(th && th.label === 'For you · Birthday Bash', 'followed theme wins over the bigger one: ' + (th && th.label))
console.log('src/lib/categoryFollow: ok')
