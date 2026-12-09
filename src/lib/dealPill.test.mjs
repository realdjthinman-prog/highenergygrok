import assert from 'node:assert/strict'
import { pillAnimDisabled, pillAnimFor, pillFaces } from './dealPill.js'
import { ticketAction } from './ticketAction.js'

assert.equal(pillAnimDisabled('?pillAnim=off'), true)
assert.equal(pillAnimDisabled('?focus=x&pillAnim=off'), true)
assert.equal(pillAnimDisabled('?pillAnim=flip'), false)
assert.equal(pillAnimDisabled(''), false)

assert.equal(pillAnimFor(pillFaces({ rsvp: true, perk: '$5 Off', label: '$20' })), 'flip', 'price + deal: flip')
assert.equal(pillAnimFor(pillFaces({ rsvp: true, perk: '$5 Off', label: '' })), 'shimmer', 'deal only: shimmer')
assert.equal(pillAnimFor(pillFaces({ rsvp: true, perk: '', label: '$20' })), '', 'price only: still')
assert.equal(pillAnimFor(pillFaces({ rsvp: true, perk: '', label: '' })), '', 'icon only: still')
assert.equal(pillAnimFor(pillFaces({ rsvp: false, perk: '', label: '' })), '', 'external link, no price: icon only, still')
assert.equal(pillAnimFor(pillFaces({ rsvp: false, perk: '$5 Off', label: '$20' })), '', 'external link never shows the perk')
assert.equal(pillAnimFor(pillFaces({ rsvp: true, perk: '$5 Off', label: '$20' }), { disabled: true }), '', 'pillAnim=off')

assert.deepEqual(pillFaces({ rsvp: true, perk: '$5 Off', label: '$20' }), { price: '$20', deal: '$5 Off', canFlip: true })
assert.deepEqual(pillFaces({ rsvp: true, perk: '$5 Off', label: '' }), { price: '', deal: '$5 Off', canFlip: false }, 'no printed price: no flip')
assert.deepEqual(pillFaces({ rsvp: true, perk: '', label: '$20' }), { price: '$20', deal: '', canFlip: false }, 'no perk: no flip')
assert.deepEqual(pillFaces({ rsvp: false, perk: '$5 Off', label: '$20' }), { price: '$20', deal: '', canFlip: false }, 'external link never shows the perk')
assert.equal(pillFaces({ rsvp: true, perk: '$20', label: '$20' }).canFlip, false, 'same text on both faces: no flip')

const jb = { id: 'j', rsvp_enabled: true, rsvp_perk: '$5 Off', ticket_pricing_tiers: [{ name: 'ADM', price: 20 }] }
const a = ticketAction(jb, '')
assert.deepEqual([a.priceFace, a.dealFace, a.canFlip, a.pillText], ['$20', '$5 Off', true, '$5 Off'])
console.log('dealPill tests passed')
