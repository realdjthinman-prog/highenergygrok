import assert from 'node:assert/strict'
import { judgeSwipeDown, followShift, shouldGoHome, swipeDownHomeActive, HOME_PX, MAX_SHIFT } from './swipeDownHome.js'

const base = { atTop: true, blocked: false }
assert.equal(judgeSwipeDown({ ...base, dx: 3, dy: 5 }), 'pending')
assert.equal(judgeSwipeDown({ ...base, dx: 2, dy: 24 }), 'down')
assert.equal(judgeSwipeDown({ ...base, dx: -6, dy: 24 }), 'down')
// sideways between events, diagonal, upward
assert.equal(judgeSwipeDown({ ...base, dx: 30, dy: 6 }), 'none')
assert.equal(judgeSwipeDown({ ...base, dx: -30, dy: 20 }), 'none')
assert.equal(judgeSwipeDown({ ...base, dx: 18, dy: 20 }), 'none')
assert.equal(judgeSwipeDown({ ...base, dx: 0, dy: -30 }), 'none')
// content scrolled down, or a sheet / viewer / menu open
assert.equal(judgeSwipeDown({ ...base, dx: 0, dy: 30, atTop: false }), 'none')
assert.equal(judgeSwipeDown({ ...base, dx: 0, dy: 30, blocked: true }), 'none')
// intentional distance
assert.equal(shouldGoHome(40), false)
assert.equal(shouldGoHome(HOME_PX - 1), false)
assert.equal(shouldGoHome(HOME_PX), true)
assert.equal(followShift(-5), 0)
assert.ok(followShift(100) > 0 && followShift(100) < 100)
assert.equal(followShift(2000), MAX_SHIFT)
// where it applies
assert.equal(swipeDownHomeActive({ width: 390, pathname: '/', search: '?focus=abc' }), true)
assert.equal(swipeDownHomeActive({ width: 390, pathname: '/', search: '' }), false)
assert.equal(swipeDownHomeActive({ width: 390, pathname: '/', search: '?focus=' }), false)
assert.equal(swipeDownHomeActive({ width: 1024, pathname: '/', search: '?focus=abc' }), false)
assert.equal(swipeDownHomeActive({ width: 800, pathname: '/', search: '?focus=abc' }), false)
assert.equal(swipeDownHomeActive({ width: 390, pathname: '/calendar', search: '?focus=abc' }), false)
console.log('swipeDownHome ok')
