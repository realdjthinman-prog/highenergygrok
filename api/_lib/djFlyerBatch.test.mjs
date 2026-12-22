import assert from 'node:assert/strict'
import {
  checkDjNameOnFlyer,
  isPastEventDate,
  sanitizeBatchFields,
  buildBatchNotificationText,
} from './djFlyerBatch.js'
import { validateDjFlyerFiles } from '../media-upload.js'

// 1. checkDjNameOnFlyer
assert.equal(
  checkDjNameOnFlyer({ performers: 'DJ Thinman, DJ Stiflah' }, { id: 'p1', name: 'DJ Thinman', handle: 'dj-thinman' }),
  true,
  'matches exact DJ name in performers'
)
assert.equal(
  checkDjNameOnFlyer({ performers: 'Thinman & Friends' }, { id: 'p1', name: 'DJ Thinman', handle: 'dj-thinman' }),
  true,
  'matches DJ name without DJ prefix'
)
assert.equal(
  checkDjNameOnFlyer({ matches: { people: [{ matched: { id: 'p1' } }] }, performers: 'Special Guest' }, { id: 'p1', name: 'DJ Thinman', handle: 'dj-thinman' }),
  true,
  'matches via match_entities person id'
)
assert.equal(
  checkDjNameOnFlyer({ performers: 'DJ Benga, DJ Stiflah', title: 'Winter Bash' }, { id: 'p1', name: 'DJ Thinman', handle: 'dj-thinman' }),
  false,
  'flags false when DJ name is not on flyer'
)

// 2. isPastEventDate
const refNow = new Date('2026-12-22T18:00:00Z')
assert.equal(isPastEventDate('2026-12-21', refNow), true, 'yesterday is past')
assert.equal(isPastEventDate('2026-12-22', refNow), false, 'today is not past')
assert.equal(isPastEventDate('2026-12-31', refNow), false, 'future is not past')
assert.equal(isPastEventDate('1970-01-01', refNow), false, 'placeholder date is not past')

// 3. sanitizeBatchFields — NEVER labels missing price as Free
const s1 = sanitizeBatchFields({ title: 'Capricorn Bash', event_date: '2026-12-31', venue: 'Club Caribbean' })
assert.equal(s1.title, 'Capricorn Bash')
assert.equal(s1.ticket_price_raw, null, 'missing price stays null, never Free')
assert.equal('ticket_price' in s1, false, 'does not emit ticket_price')

const s2 = sanitizeBatchFields({ title: 'NYE Ball', event_date: '2026-12-31', venue: 'Club Caribbean', ticket_price_raw: '$25 advance' })
assert.equal(s2.ticket_price_raw, '$25 advance', 'preserves printed price text')

// 4. buildBatchNotificationText
const note = buildBatchNotificationText('11111111-2222-3333-4444-555555555555', [
  { status: 'ready', title: 'A', event_date: '2026-10-01', venue: 'V', duplicate_event_id: null },
  { status: 'ready', title: 'B', event_date: '2026-10-02', venue: 'V', duplicate_event_id: 'ev1' },
  { status: 'ready', title: 'C', event_date: null, venue: 'V', duplicate_event_id: null },
])
assert.equal(note.title, 'Your 3 flyers are ready to review')
assert.match(note.body, /3 ready/)
assert.match(note.body, /1 already on the site/)
assert.match(note.body, /1 missing details/)
assert.equal(note.url, '/dj/flyers?batch=11111111-2222-3333-4444-555555555555')

// 5. validateDjFlyerFiles
const uid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee'
assert.equal(validateDjFlyerFiles([{ path: `u/${uid}/1-abc.jpg`, contentType: 'image/jpeg', size: 1024 }], uid), null)
assert.ok(validateDjFlyerFiles([], uid), 'empty array rejected')
assert.ok(validateDjFlyerFiles([{ path: 'u/other/1-abc.jpg', contentType: 'image/jpeg', size: 1024 }], uid), 'wrong user folder rejected')
assert.ok(validateDjFlyerFiles([{ path: `u/${uid}/1-abc.mp4`, contentType: 'video/mp4', size: 1024 }], uid), 'video rejected for bulk image batch')

console.log('djFlyerBatch tests passed')
