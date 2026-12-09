import assert from 'node:assert/strict'
import { judgeGesture, pullDistance, shouldRefresh, pullFocusId, THRESHOLD, MAX_PULL } from './pullRefresh.js'
import { initialIndex, sortChronological } from './eventTime.js'
const base = { atTop: true, blocked: false }
// undecided until the finger has moved a little
assert.equal(judgeGesture({ ...base, dx: 3, dy: 4 }), 'pending')
// straight down from the top: pull
assert.equal(judgeGesture({ ...base, dx: 2, dy: 20 }), 'pull')
assert.equal(judgeGesture({ ...base, dx: -6, dy: 20 }), 'pull')
// horizontal / diagonal: the flyer swipe
assert.equal(judgeGesture({ ...base, dx: 30, dy: 6 }), 'none')
assert.equal(judgeGesture({ ...base, dx: -30, dy: 20 }), 'none')
assert.equal(judgeGesture({ ...base, dx: 15, dy: 18 }), 'none')
// upward
assert.equal(judgeGesture({ ...base, dx: 0, dy: -20 }), 'none')
// scrolled down inside a tall card, or an overlay is open
assert.equal(judgeGesture({ ...base, dx: 0, dy: 20, atTop: false }), 'none')
assert.equal(judgeGesture({ ...base, dx: 0, dy: 20, blocked: true }), 'none')
// resistance and caps
assert.equal(pullDistance(-10), 0)
assert.equal(pullDistance(40), 20)
assert.equal(pullDistance(140), THRESHOLD)
assert.ok(pullDistance(400) <= MAX_PULL && pullDistance(400) > THRESHOLD)
assert.ok(pullDistance(200) > pullDistance(160))
// trigger
assert.equal(shouldRefresh(69.9), false)
assert.equal(shouldRefresh(70), true)
// landing: a refresh opens on the default card (next upcoming), however far the user had swiped
const day = (id, d) => ({ id, event_date: d, start_time: '20:00', end_time: '23:00' })
const evs = sortChronological([day('a', '2026-12-01'), day('b', '2026-12-05'), day('c', '2026-12-12'), day('d', '2026-12-13'), day('e', '2026-12-14'), day('f', '2026-12-15')])
const today = new Date('2026-12-09T15:00:00Z')
const home = initialIndex(evs, today)
assert.equal(evs[home].id, 'c', 'the default card is the next upcoming event')
assert.equal(pullFocusId(), null, 'a refresh keeps no focus, so the swiper uses the default card')
const focus = pullFocusId('f') // as Events.jsx does after a pull: swiper focus, then its start index
assert.equal(evs[focus ? evs.findIndex(e => e.id === focus) : initialIndex(evs, today)].id, 'c', 'swiped ahead to f, pulled: back on the next upcoming')
console.log('pullRefresh tests passed')
