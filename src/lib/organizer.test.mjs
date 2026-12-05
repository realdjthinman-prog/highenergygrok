// Run with: node src/lib/organizer.test.mjs   (also part of `npm test`)
import assert from 'node:assert/strict'
const { organizersOf, organizerByline } = await import('./organizer.js')

assert.equal(organizerByline({}), '')
assert.equal(organizerByline({ promoter: '  ' }), '')
assert.equal(organizerByline({ promoter: null, organizers: [] }), '')
assert.equal(organizerByline({ promoter: 'HIGH ENERGY SOUND' }), 'High Energy Sound') // shouting tamed
assert.equal(organizerByline({ promoter: 'YBC' }), 'YBC') // acronyms stay
assert.equal(organizerByline({ organizers: ['High Energy Sound'] }), 'High Energy Sound')
// linked people win over the free-text column; duplicates (case / punctuation) collapse
assert.deepEqual(organizersOf({ organizers: ['High Energy Sound', 'HIGH ENERGY SOUND'], promoter: 'Someone Else' }), ['High Energy Sound'])
assert.equal(organizerByline({ organizers: ['A One', 'B Two', 'C Three'] }), 'A One, B Two & C Three')
assert.equal(organizerByline({ organizers: ['A One', 'B Two'] }), 'A One & B Two')
console.log('organizer tests passed')
