import assert from 'node:assert/strict'
import { sortSearchResults } from './searchSheetSort.js'

const now = new Date('2026-12-10T17:00:00Z') // Dec 10 2026, Detroit
const ev = (title, event_date, extra = {}) => ({ id: title, title, event_date, ...extra })
const list = [
  ev('black white 2019', '2019-11-16T00:00:00+00:00'),
  ev('past 2023', '2023-02-04T00:00:00+00:00'),
  ev('upcoming later', '2027-01-20T00:00:00+00:00'),
  ev('upcoming soon', '2026-12-12T00:00:00+00:00'),
  ev('today', '2026-12-10T00:00:00+00:00', { start_time: '23:00' }),
  ev('past recent', '2026-11-05T00:00:00+00:00'),
]
const out = sortSearchResults(list, now).map(e => e.title)
assert.deepEqual(out, ['today', 'upcoming soon', 'upcoming later', 'past recent', 'past 2023', 'black white 2019'])

// multi-date: still current until its last date
const multi = ev('multi', '2026-12-01T00:00:00+00:00', { event_dates: [{ date: '2026-12-01' }, { date: '2026-12-20' }] })
const out2 = sortSearchResults([ev('past recent', '2026-11-05T00:00:00+00:00'), multi], now).map(e => e.title)
assert.equal(out2[0], 'multi')
console.log('searchSheetSort: ok')
