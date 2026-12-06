import assert from 'node:assert/strict'
import { fillProgress, REDUCED_FILL } from './scrollFill.js'

assert.equal(fillProgress(0, 1000, 600), 0)
assert.equal(fillProgress(200, 1000, 600), 0.5)
assert.equal(fillProgress(400, 1000, 600), 1)
assert.equal(fillProgress(999, 1000, 600), 1) // clamped
assert.equal(fillProgress(-30, 1000, 600), 0) // overscroll bounce
assert.equal(fillProgress(0, 600, 600), 1) // nothing to scroll: bold
assert.equal(fillProgress(0, 603, 600), 1) // a few px of slack is not a scroll
assert.equal(REDUCED_FILL, 0.5)
console.log('scrollFill tests passed')
