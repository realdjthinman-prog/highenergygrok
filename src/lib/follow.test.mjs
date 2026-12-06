// Run with: node src/lib/follow.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'

// Minimal localStorage so the store persists like a browser (installed before the module loads).
const mem = new Map()
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) }

const { normalizeName, entertainersOf, followedOn, nextEventFor, nextFollowedIndex, followStore } = await import('./follow.js')
const { eventStatus } = await import('./eventTime.js')
const { calmTitle, eventTitle } = await import('./text.js')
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
assert.deepEqual(entertainersOf({ performers: 'Yung D, High Energy Sound,  DJ Pressure ;Chike\nyung d' }).map(e => e.name), ['Yung D', 'High Energy Sound', 'DJ Pressure', 'Chike'], 'legacy comma-separated text, de-duplicated')
assert.deepEqual(entertainersOf({ performers: 'DJ X' }).map(e => e.name), ['DJ X'])
assert.deepEqual(entertainersOf({ performers: '' }), [])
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

assert.equal(eventTitle({ title: '2e9ab6c4 f768 4ccd 9009 5b650ceb6646', venue: 'The Lobby' }), 'The Lobby')
assert.equal(eventTitle({ title: 'img 1845', venue: 'X' }), 'X'); assert.equal(eventTitle({ title: 'IMG_2838' }), 'Untitled event'); assert.equal(eventTitle({ title: '' }), 'Untitled event')
assert.equal(eventTitle({ title: 'Afro Plus Dancehall', venue: 'X' }), 'Afro Plus Dancehall'); assert.equal(eventTitle({ title: 'BASHMENT' }), 'Bashment')

// --- share text + deep link ---------------------------------------------------------------------------------
const s = buildEventShare({ id: 'abc 123', title: 'BEST OF THE BEST 2026', event_date: '2026-12-12', start_time: '21:00', end_time: '02:00', venue: 'Club Caribbean', city: 'Detroit' }, new Date('2026-12-03T17:00:00Z'), 'https://hes.example')
assert.equal(s.title, 'Best of the Best 2026')
assert.equal(s.text, 'Best of the Best 2026\nSat, Dec 12 at 9 PM – 2 AM\nClub Caribbean, Detroit')
assert.equal(s.url, 'https://hes.example/e/abc%20123')
assert.equal(s.copyText, `${s.text}\n${s.url}`)
const bare = buildEventShare({ id: 'z', title: 'Show', event_date: '2026-12-12' }, new Date('2026-12-03T17:00:00Z'), 'https://hes.example')
assert.equal(bare.text, 'Show\nSat, Dec 12', 'missing time/venue are skipped, not printed as blanks')

// --- accent colour, ics, links -----------------------------------------------------------------------------
const { pickAccent } = await import('./color.js')
const { buildIcs } = await import('./calendar.js')
const { externalUrl } = await import('./url.js')
const fill = (r, g, b, n = 200) => Uint8ClampedArray.from(Array.from({ length: n }, () => [r, g, b, 255]).flat())
const red = pickAccent(fill(200, 30, 30)); assert.ok(red && (red.h <= 5 || red.h >= 355) && red.s >= 55 && red.l >= 42 && red.l <= 56, JSON.stringify(red))
const purple = pickAccent(Uint8ClampedArray.from([...fill(30, 30, 30, 500), ...fill(130, 40, 200, 100)])); assert.ok(purple.h > 260 && purple.h < 290, 'dark background ignored: ' + JSON.stringify(purple))
assert.equal(pickAccent(fill(20, 20, 20)), null, 'black art -> no accent'); assert.equal(pickAccent(fill(128, 128, 128)), null, 'grey -> no accent'); assert.equal(pickAccent(fill(250, 250, 250)), null)
assert.equal(pickAccent(fill(250, 220, 20)).fg, '#14110a', 'light accents get dark text'); assert.equal(pickAccent(fill(40, 60, 200)).fg, '#ffffff')
const ics = buildIcs({ id: 'e1', title: 'BEST OF THE BEST', event_date: '2026-12-12T00:00:00+00:00', start_time: '21:00', end_time: '02:00', venue: 'Club, Caribbean', venue_address: '15331 Fenkell' }, new Date('2026-12-03T17:00:00Z'))
for (const l of ['SUMMARY:Best of the Best', 'DTSTART:20261212T210000', 'DTEND:20261213T020000', 'LOCATION:Club\\, Caribbean\\, 15331 Fenkell', 'END:VCALENDAR']) assert.ok(ics.includes(l), l + '\n' + ics)
assert.ok(buildIcs({ id: 'e2', title: 'x', event_date: '2026-12-12' }).includes('DTSTART;VALUE=DATE:20261212'), 'no time -> all day')
assert.equal(externalUrl('JERKXJOLLOF.COM'), 'https://jerkxjollof.com/'); assert.equal(externalUrl('Posh.vip'), 'https://posh.vip/'); assert.equal(externalUrl('https://a.co/x?y=1'), 'https://a.co/x?y=1')
for (const bad of ['', 'javascript:alert(1)', 'not a url', 'mailto:a@b.co', 'localhost', null]) assert.equal(externalUrl(bad), '', String(bad))

console.log('follow tests OK')

// --- kinds and remote helpers -------------------------------------------------------------------------------
const { itemToRow, rowToItem, toPush, kindOf, itemKey, missingFollowsTable } = await import('./followRemote.js')
followStore._reset()
assert.equal(kindOf({ key: 'x' }), 'entertainer')
assert.equal(itemKey({ key: 'spotlite', kind: 'venue' }), 'venue:spotlite')
const row = itemToRow({ key: 'pressure', name: 'DJ Pressure', id: 'p1', kind: 'entertainer' })
assert.deepEqual(row, { kind: 'entertainer', target_key: 'pressure', target_name: 'DJ Pressure', target_id: 'p1' })
assert.equal('user_id' in row, false, 'never send user_id')
assert.equal(itemToRow({ key: 'not valid', name: 'X' }), null)
assert.deepEqual(rowToItem({ kind: 'venue', target_key: 'spotlite', target_name: 'Spot Lite', target_id: null, created_at: '2026-12-01T00:00:00Z' }).key, 'spotlite')
const local = [{ kind: 'entertainer', key: 'a', name: 'A' }, { kind: 'venue', key: 'a', name: 'A Lounge' }, { kind: 'entertainer', key: 'b', name: 'B' }]
const remote = [{ kind: 'entertainer', key: 'a', name: 'A' }]
assert.deepEqual(toPush(local, remote).map(itemKey).sort(), ['entertainer:b', 'venue:a'])
assert.ok(missingFollowsTable({ code: 'PGRST205' }))
assert.ok(missingFollowsTable({ code: '42P01' }))
assert.ok(missingFollowsTable({ message: 'relation "user_follows" does not exist' }))
assert.equal(missingFollowsTable({ code: '42501', message: 'permission denied' }), false)

followStore._reset()
followStore.follow({ key: 'pressure', name: 'DJ Pressure' })
followStore.follow({ key: 'spotlite', name: 'Spot Lite' }, 'venue')
followStore.follow({ key: 'highenergy', name: 'High Energy Sound' }, 'promoter')
assert.equal(followStore.list().length, 1, 'list() stays entertainer-only')
assert.ok(followStore.has('pressure') && followStore.has('spotlite', 'venue') && followStore.has('highenergy', 'promoter'))
assert.equal(followStore.unfollow('spotlite'), 3, 'unfollow without a kind is a no-op and leaves the venue')
assert.ok(followStore.has('spotlite', 'venue'))
assert.equal(followStore.unfollow('spotlite', 'venue'), 2)
assert.equal(followStore.has('spotlite', 'venue'), false)
