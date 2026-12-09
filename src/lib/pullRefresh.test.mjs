import assert from 'node:assert/strict'
import { judgeGesture, pullDistance, shouldRefresh, THRESHOLD, MAX_PULL } from './pullRefresh.js'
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
console.log('pullRefresh tests passed')
