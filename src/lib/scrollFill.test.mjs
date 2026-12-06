import assert from 'node:assert/strict'
import { fillProgress, REDUCED_FILL, headingFade, HEADING_FADE_PX, HEADING_FADE_SNAP_PX } from './scrollFill.js'

assert.equal(fillProgress(0, 1000, 600), 0)
assert.equal(fillProgress(200, 1000, 600), 0.5)
assert.equal(fillProgress(400, 1000, 600), 1)
assert.equal(fillProgress(999, 1000, 600), 1) // clamped
assert.equal(fillProgress(-30, 1000, 600), 0) // overscroll bounce
assert.equal(fillProgress(0, 600, 600), 1) // nothing to scroll: bold
assert.equal(fillProgress(0, 603, 600), 1) // a few px of slack is not a scroll
assert.equal(REDUCED_FILL, 0.5)

// Heading fade: visible at rest, gone after 120px (or the end of a short card).
assert.equal(headingFade(0, 1000, 600), 1)
assert.equal(headingFade(60, 1000, 600), 0.5)          // halfway through 120px
assert.equal(headingFade(120, 1000, 600), 0)
assert.equal(headingFade(200, 1000, 600), 0)           // stays gone past the end
assert.equal(headingFade(-20, 1000, 600), 1)           // overscroll bounce at the top
assert.equal(headingFade(0, 600, 600), 1)              // nothing to scroll: stay visible (not fillProgress's 1→hide)
assert.equal(headingFade(0, 603, 600), 1)              // a few px of slack is not a scroll
assert.equal(headingFade(40, 680, 600), 0.5)           // short card (80px range): gone by the end, half at 40
assert.equal(headingFade(80, 680, 600), 0)
assert.equal(headingFade(90, 680, 600), 0)
assert.equal(HEADING_FADE_PX, 120)
assert.equal(HEADING_FADE_SNAP_PX, 8)

// Reduced motion: snap hidden past a small threshold, no in-between values.
assert.equal(headingFade(0, 1000, 600, { reduced: true }), 1)
assert.equal(headingFade(HEADING_FADE_SNAP_PX, 1000, 600, { reduced: true }), 1)
assert.equal(headingFade(HEADING_FADE_SNAP_PX + 1, 1000, 600, { reduced: true }), 0)
assert.equal(headingFade(200, 1000, 600, { reduced: true }), 0)
assert.equal(headingFade(0, 600, 600, { reduced: true }), 1)

console.log('scrollFill tests passed')
