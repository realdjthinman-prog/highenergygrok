import assert from 'node:assert/strict'
import { tierFrame, tierTone, tierLabel } from './tierFrame.js'
import { qrPath, centerClear } from './qr.js'

assert.equal(tierTone({ name: 'VIP' }), 'gold')
assert.equal(tierTone({ name: 'vip table' }), 'pink', 'a table/package beats VIP')
assert.equal(tierTone({ name: 'VIP Fast Entry' }), 'gold')
assert.equal(tierTone({ name: 'Super VIP' }), 'gold')
assert.equal(tierTone({ name: 'Vipers night' }), 'silver', 'VIP as a word only')
assert.equal(tierTone({ name: 'Birthday Package' }), 'pink')
assert.equal(tierTone({ name: 'Bday Squad' }), 'pink')
assert.equal(tierTone({ name: 'Bottle Service' }), 'pink')
assert.equal(tierTone({ name: 'Crew', package: { seats: 6, type: 'birthday' } }), 'pink', 'a package block is pink whatever the name')
assert.equal(tierTone({ name: 'GA' }), 'silver')
assert.equal(tierTone({ name: 'Early Bird' }), 'silver')
assert.equal(tierTone({ name: '' }), 'silver')
assert.equal(tierTone(null), 'silver')
assert.equal(tierTone(undefined), 'silver')
assert.equal(tierLabel({ name: 'GA' }), 'GENERAL ADMISSION')
assert.equal(tierLabel({ name: '  birthday   package ' }), 'BIRTHDAY PACKAGE')
assert.equal(tierLabel({ name: null }), 'ADMIT ONE')
assert.equal(tierLabel(null), 'ADMIT ONE')
const f = tierFrame({ name: 'VIP' })
assert.equal(f.tone, 'gold'); assert.equal(f.label, 'VIP'); assert.match(f.from, /^#/); assert.match(f.ink, /^#/)

// the bolt: level H, centre cleared, finder patterns untouched
const url = 'https://highenergy.app/t/7Fq2Lm9xKp0ZaBcDeFgHiJ#c=M3QZ7KXA'
const plain = qrPath(url), bolt = qrPath(url, 4, { ecl: 'H', clear: 0.22 })
assert.equal(plain.hole, null)
assert.ok(bolt.n > plain.n, 'H makes a denser code')
assert.ok(bolt.hole && bolt.hole.s === centerClear(bolt.n, 0.22))
assert.equal((bolt.n - bolt.hole.s) % 2, 0, 'the hole is exactly centred')
assert.ok(bolt.hole.s * bolt.hole.s / (bolt.n * bolt.n) < 0.08, 'well under H recovery')
assert.ok(bolt.hole.x - 4 >= 8 && bolt.hole.x - 4 + bolt.hole.s <= bolt.n - 8, 'clear of the finder patterns')
console.log('tierFrame ok')
