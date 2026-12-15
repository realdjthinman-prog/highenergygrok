import assert from 'node:assert/strict'
import { nextTabTarget } from '../focusTrap.js'

assert.equal(nextTabTarget(0, -1, false), -1)          // nothing to focus: stay on the dialog
assert.equal(nextTabTarget(3, -1, false), 0)           // focus on the dialog / outside: Tab goes to the first control
assert.equal(nextTabTarget(3, -1, true), 2)            // Shift+Tab goes to the last
assert.equal(nextTabTarget(3, 2, false), 0)            // Tab on the last wraps to the first
assert.equal(nextTabTarget(3, 0, true), 2)             // Shift+Tab on the first wraps to the last
assert.equal(nextTabTarget(3, 1, false), null)         // in the middle: the browser moves focus
assert.equal(nextTabTarget(3, 1, true), null)
assert.equal(nextTabTarget(1, 0, false), 0)            // a single control keeps focus
assert.equal(nextTabTarget(1, 0, true), 0)
console.log('focusTrap ok')
