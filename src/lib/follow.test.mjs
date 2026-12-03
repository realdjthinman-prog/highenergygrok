// Run with: node src/lib/follow.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'

// Minimal localStorage so the store persists like a browser (installed before the module loads).
const mem = new Map()
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }

const { normalizeName, entertainersOf, followedOn, nextEventFor, nextFollowedIndex, followStore } = await import('./follow.js')
const { eventStatus } = await import('./eventTime.js')
const { calmTitle } = await import('./text.js')
const { buildEventShare } = await import('./eventShare.js')

// --- name normalization -------------------------------------------------------------------------------------
assert.equal(normalizeName('DJ Pressure'), 'pressure')
assert.equal(normalizeName('  Dj  PRESSURE '), 'pressure')
assert.equal(normalizeName('Pressure'), 'pressure')
assert.equal(normalizeName('MC Sasky'), normalizeName('sasky'))
assert.equal(normalizeName('Killaface Sound Station'), normalizeName('Killaface Soundstation'))
assert.equal(normalizeName('Beyoncé'), normalizeName('beyonce'))
assert.equal(normalizeName("Yung D's"), normalizeName('Yung Ds'))
assert.equal(normalizeName('Mix & Blend'), normalizeName('mix and blend'))
assert.equal(normalizeName('DJ'), 'dj', 'a name that is only a prefix is kept')
assert.equal(normalizeName(''), '')
assert.equal(normalizeName(null), '')
assert.notEqual(normalizeName('High Energy Sound'), normalizeName('Mixology Sound'))

// --- entertainersOf: strings, {name} objects, mixed, duplicates, junk --------------------------------------
assert.deepEqual(entertainersOf({ performers: ['DJ Pressure', 'Bettalinkz'] }).map(e => e.key), ['pressure', 'bettalinkz'])
assert.deepEqual(entertainersOf({ performers: [{ name: 'Mixology Sound', id: 'u1' }, 'dj PRESSURE', 'Pressure'] }), [
  { key: 'mixologysound', name: 'Mixology Sound', id: 'u1' },
  { key: 'pressure', name: 'dj PRESSURE' },
])
assert.deepEqual(entertainersOf({ entertainers: [{ name: 'A Sound' }] }).map(e => e.name), ['A Sound'], 'falls back to entertainers[] like the original API')
assert.deepEqual(entertainersOf({ performers: null }), [])
assert.deepEqual(entertainersOf({ performers: 'DJ X' }), [], 'a bare string is not a list')
assert.deepEqual(entertainersOf({ performers: [null, '', '  ', {}, { name: '' }, 42] }).map(e => e.key), ['42'].filter(() => false), 'junk ignored')
assert.deepEqual(entertainersOf({}), [])

// --- store: follow / unfollow / persistence ---------------------------------------------------------------
followStore._reset()
let ticks = 0
const off = followStore.subscribe(() => ticks++)
const [a, b] = entertainersOf({ performers: ['DJ Pressure', { name: 'Bettalinkz', id: 'x' }] })
assert.equal(followStore.follow(a), 1)
assert.equal(followStore.follow(a), 0, 'following twice is a no-op')
assert.equal(followStore.followMany([a, b]), 1)
assert.equal(ticks, 2)
assert.ok(followStore.has('pressure') && followStore.has('bettalinkz'))
assert.equal(JSON.parse(mem.get('he-follows-v1')).items.length, 2, 'persisted')
followStore._reload()
assert.equal(followStore.list().length, 2, 'survives reload')
assert.ok(followStore.list().every(i => typeof i.followedAt === 'number'))
assert.equal(followStore.list().find(i => i.key === 'bettalinkz').id, 'x')
assert.equal(followStore.unfollow('pressure'), 1)
assert.equal(followStore.unfollow('nobody'), 1, 'unfollowing a stranger is a no-op')
mem.set('he-follows-v1', '{not json')
followStore._reload()
assert.deepEqual(followStore.list(), [], 'corrupt storage is ignored')
off()

// --- matching events ---------------------------------------------------------------------------------------
const ev = (id, date, performers, extra = {}) => ({ id, title: id, event_date: date, start_time: '21:00', end_time: '02:00', event_tz: 'America/Detroit', performers, ...extra })
const events = [
  ev('old', '2026-11-01', ['Pressure']),
  ev('mid', '2026-11-28', ['Bettalinkz']),
  ev('soon', '2026-12-05', ['DJ Pressure', 'Mixology Sound']),
  ev('later', '2026-12-19', [{ name: 'Pressure' }]),
]
const now = new Date('2026-12-03T17:00:00Z') // noon in Detroit
const keys = new Set(['pressure'])
assert.deepEqual(followedOn(events[2], keys).map(e => e.name), ['DJ Pressure'])
assert.deepEqual(followedOn(events[1], keys), [])
assert.equal(nextEventFor('pressure', events, eventStatus, now).event.id, 'soon')
assert.equal(nextEventFor('pressure', events, eventStatus, now).past, false)
assert.equal(nextEventFor('bettalinkz', events, eventStatus, now).event.id, 'mid')
assert.equal(nextEventFor('bettalinkz', events, eventStatus, now).past, true, 'falls back to the last past event')
assert.equal(nextEventFor('ghost', events, eventStatus, now), null)

// jump: next followed upcoming event after the current index, wrapping, never a past one
assert.equal(nextFollowedIndex(events, keys, 0, eventStatus, now), 2)
assert.equal(nextFollowedIndex(events, keys, 2, eventStatus, now), 3)
assert.equal(nextFollowedIndex(events, keys, 3, eventStatus, now), 2, 'wraps')
assert.equal(nextFollowedIndex(events, new Set(['bettalinkz']), 0, eventStatus, now), -1, 'only past events -> none')
assert.equal(nextFollowedIndex(events, new Set(), 0, eventStatus, now), -1)

// --- calm titles --------------------------------------------------------------------------------------------
assert.equal(calmTitle('BEST OF THE BEST 2026'), 'Best of the Best 2026')
assert.equal(calmTitle('AFRO Plus Dancehall CHRISTMAS BASH'), 'Afro Plus Dancehall Christmas Bash')
assert.equal(calmTitle('Jerk x Jollof Fest'), 'Jerk x Jollof Fest', 'mixed case is left alone')
assert.equal(calmTitle('DJ BENGA LIVE AT THE DMV'), 'DJ Benga Live at the DMV')
assert.equal(calmTitle('NYE 876 EXCLUSIVE'), 'NYE 876 Exclusive')
assert.equal(calmTitle('  A  NIGHT  '), 'A Night')
assert.equal(calmTitle(null), '')
assert.equal(calmTitle("LADIES' NIGHT"), "Ladies' Night")

// --- share text + deep link ---------------------------------------------------------------------------------
const s = buildEventShare({ id: 'abc 123', title: 'BEST OF THE BEST 2026', event_date: '2026-12-12', start_time: '21:00', end_time: '02:00', venue: 'Club Caribbean', city: 'Detroit' }, new Date('2026-12-03T17:00:00Z'), 'https://hes.example')
assert.equal(s.title, 'Best of the Best 2026')
assert.equal(s.text, 'Best of the Best 2026\nSat, Dec 12 at 9 PM – 2 AM\nClub Caribbean, Detroit')
assert.equal(s.url, 'https://hes.example/?focus=abc%20123')
assert.equal(s.copyText, `${s.text}\n${s.url}`)
const bare = buildEventShare({ id: 'z', title: 'Show', event_date: '2026-12-12' }, new Date('2026-12-03T17:00:00Z'), 'https://hes.example')
assert.equal(bare.text, 'Show\nSat, Dec 12', 'missing time/venue are skipped, not printed as blanks')

console.log('follow tests OK')
