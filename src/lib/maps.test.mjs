// Run with: node src/lib/maps.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { directionsUrl, isApplePlatform } = await import('./maps.js')
const ev = { venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave', city: 'Detroit', state: 'MI' }
const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15', platform: 'iPhone', maxTouchPoints: 5 }
const ipad = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }
const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile', platform: 'Linux armv81', maxTouchPoints: 5 }
const mac = { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }
assert.equal(directionsUrl(ev, iphone), 'https://maps.apple.com/?daddr=Club%20Caribbean%2C%2015331%20Fenkell%20Ave%2C%20Detroit%2C%20MI&dirflg=d')
assert.ok(directionsUrl(ev, ipad).startsWith('https://maps.apple.com/'))
assert.equal(directionsUrl(ev, android), 'https://www.google.com/maps/dir/?api=1&destination=Club%20Caribbean%2C%2015331%20Fenkell%20Ave%2C%20Detroit%2C%20MI')
assert.ok(directionsUrl(ev, mac).startsWith('https://www.google.com/')) // desktop Mac without touch: Google Maps in the browser
// the venue name repeated as the address is not doubled; address-only events still work
assert.equal(directionsUrl({ venue: '123 Main St', venue_address: '123 main st' }, android), 'https://www.google.com/maps/dir/?api=1&destination=123%20Main%20St')
assert.equal(directionsUrl({}, android), '')
assert.equal(isApplePlatform(null), false)
console.log('maps tests passed')
