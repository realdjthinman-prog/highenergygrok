// Run with: node src/lib/lineup.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { parseNames, isPlaceholderName, buildLineupMap, withLineup } = await import('./lineup.js')
const { entertainersOf } = await import('./entertainers.js')

// the live TEXT column: comma text (migrated events) or JSON text (events posted in the app)
assert.deepEqual(parseNames('Yung D, High Energy Sound, Chike'), ['Yung D', 'High Energy Sound', 'Chike'])
assert.deepEqual(parseNames('["DJ A", "DJ B"]'), ['DJ A', 'DJ B'])
assert.deepEqual(parseNames('[{"name":"DJ A","id":"p1"},"DJ B"]'), [{ name: 'DJ A', id: 'p1' }, 'DJ B'])
assert.deepEqual(parseNames('[not json, A; B'), ['[not json', 'A', 'B'])
assert.deepEqual(parseNames(['A', { name: 'B' }, '', null]), ['A', 'B'])
assert.deepEqual(parseNames(null), [])
assert.deepEqual(parseNames(''), [])
assert.deepEqual(parseNames('Unnamed entertainer c91b004f, DJ Real'), ['DJ Real'])
assert.ok(isPlaceholderName('Unnamed promoter b84c7008') && !isPlaceholderName('Unnamed Sound'))

// chips come out of either shape
assert.deepEqual(entertainersOf({ performers: '["Yung D","Chike"]' }).map(e => e.name), ['Yung D', 'Chike'])
assert.deepEqual(entertainersOf({ performers: 'Yung D, Chike' }).map(e => e.name), ['Yung D', 'Chike'])

// event_people rows -> per-event lineup; raw_name (this flyer's spelling) wins; placeholders and other roles are skipped
const rows = [
  { event_id: 'e1', role: 'entertainer', person_id: 'p1', raw_name: null, people: { name: 'MookeyBadazzz' } },
  { event_id: 'e1', role: 'entertainer', person_id: 'p2', raw_name: 'DJ Spelled This Way', people: { name: 'Other' } },
  { event_id: 'e1', role: 'promoter', person_id: 'p3', raw_name: null, people: { name: 'High Energy Sound' } },
  { event_id: 'e1', role: 'entertainer', person_id: 'p4', raw_name: null, people: { name: 'Unnamed entertainer c91b004f' } },
  { event_id: 'e1', role: 'host', person_id: 'p5', raw_name: null, people: { name: 'A Host' } },
  { event_id: 'e2', role: 'promoter', person_id: 'p6', raw_name: null, people: null },
]
const map = buildLineupMap(rows)
assert.deepEqual(map.get('e1'), { organizers: ['High Energy Sound'], organizer_people: [{ id: 'p3', name: 'High Energy Sound' }], performers: [{ id: 'p1', name: 'MookeyBadazzz' }, { id: 'p2', name: 'DJ Spelled This Way' }] })
assert.equal(map.has('e2'), false)
const merged = withLineup([{ id: 'e1', performers: 'old text' }, { id: 'e2', performers: 'Kept, Text' }, { id: 'e3' }], map)
assert.equal(merged[0].performers.length, 2)
assert.deepEqual(merged[0].organizers, ['High Energy Sound'])
assert.equal(merged[1].performers, 'Kept, Text', 'an event without people keeps its text')
assert.deepEqual(entertainersOf(merged[1]).map(e => e.name), ['Kept', 'Text'])
console.log('lineup tests passed')
