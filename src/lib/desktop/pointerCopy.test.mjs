import assert from 'node:assert/strict'
import { pointerCopy } from '../pointerCopy.js'

// touch devices: text untouched, byte for byte
for (const s of ['Open an event with RSVP and tap Reserve.', 'Saves stay on this phone.', 'Swipe through what’s happening in Detroit', 'Tap to unfollow']) assert.equal(pointerCopy(s, false), s)
// mouse / trackpad
assert.equal(pointerCopy('Open an event with RSVP and tap Reserve.', true), 'Open an event with RSVP and click Reserve.')
assert.equal(pointerCopy('Tap the QR for full screen', true), 'Click the QR for full screen')
assert.equal(pointerCopy('Saves stay on this phone. Sign in.', true), 'Saves stay on this device. Sign in.')
assert.equal(pointerCopy('That page doesn’t exist. Swipe through what’s happening in Detroit instead.', true), 'That page doesn’t exist. Browse what’s happening in Detroit instead.')
assert.equal(pointerCopy('Following X. Tap to unfollow', true), 'Following X. Click to unfollow')
assert.equal(pointerCopy('Saved to your phone', true), 'Saved to your device')
assert.equal(pointerCopy('Ticket taps and stuff, tapping it', true), 'Ticket clicks and stuff, clicking it')
assert.equal(pointerCopy('Tapestry and taped', true), 'Tapestry and taped') // whole words only
assert.equal(pointerCopy(undefined, true), undefined)
console.log('pointerCopy ok')
