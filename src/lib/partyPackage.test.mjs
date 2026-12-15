// Run with: node src/lib/partyPackage.test.mjs   (also part of npm test)
import assert from 'node:assert/strict'
import * as P from './partyPackage.js'
import { cleanTiers, tiersForSave } from './tiers.js'

// business days: Mon to Fri, no holidays
assert.equal(P.businessDaysBefore('2027-01-07'), '2027-01-05', 'Thu Jan 7 -> Tue Jan 5')
assert.equal(P.businessDaysBefore('2027-01-04'), '2026-12-31', 'a Monday -> the Thursday before')
assert.equal(P.businessDaysBefore('2027-01-09'), '2027-01-07', 'a Saturday -> Thursday')
assert.equal(P.businessDaysBefore('2027-01-10'), '2027-01-07', 'a Sunday -> Thursday')
assert.equal(P.businessDaysBefore('2027-01-05'), '2027-01-01', 'a Tuesday -> the Friday before')
assert.equal(P.businessDaysBefore('2026-12-25'), '2026-12-23', 'Christmas is not skipped (no holidays yet)')
assert.equal(P.businessDaysBefore('nope'), '')
assert.equal(P.businessDaysAfter('2026-12-15'), '2026-12-17', 'paid Tue Dec 15 -> Thu Dec 17')
assert.equal(P.businessDaysAfter('2026-12-23'), '2026-12-25')
assert.equal(P.businessDaysAfter('2026-12-18'), '2026-12-22', 'over a weekend')
// the cutoff is 11:59 PM Detroit on the cutoff day
assert.equal(P.packageCutoff('2027-01-07'), '2027-01-05')
const at = (iso) => Date.parse(iso)
assert.equal(P.bookingsClosed('2027-01-07', at('2027-01-06T04:58:00Z')), false, '11:58 PM EST on Jan 5 is open')
assert.equal(P.bookingsClosed('2027-01-07', at('2027-01-06T05:01:00Z')), true, '12:01 AM EST on Jan 6 is closed')
assert.equal(P.detroitDay(at('2027-01-06T04:59:59Z')), '2027-01-05')
// due date: payment day + 2 business days, never after the night, never before the payment day
assert.equal(P.dueBy('2026-12-15', '2027-01-07'), '2026-12-17')
assert.equal(P.dueBy('2027-01-05', '2027-01-07'), '2027-01-07')
assert.equal(P.dueBy('2027-01-06', '2027-01-07'), '2027-01-07', 'capped at the event day')
assert.equal(P.dueBy('2027-01-07', '2027-01-07'), '2027-01-07')
assert.equal(P.dayLabel('2027-01-05'), 'Tue, Jan 5')
// seat price split: even, the remainder on entry 1
assert.deepEqual(P.splitCents(15000, 4), [3750, 3750, 3750, 3750])
assert.deepEqual(P.splitCents(10000, 3), [3334, 3333, 3333])
assert.equal(P.splitCents(14999, 4).reduce((a, b) => a + b, 0), 14999)
// the package block of a tier
const T = P.packageTierFrom({ id: 'birthday', name: 'Birthday Package', price: 150, notes: 'Booth + entry for 4', seats: 4, perNight: 3, needs: { photo: true, birthday: true } })
assert.equal(T.quantity, 12, 'quantity is seats: 3 packages x 4')
assert.equal(P.perNightOf(T), 3)
assert.deepEqual(P.packageOf(T), { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: true, photo: true, names: false } })
assert.equal(P.packageOf({ package: { seats: 0 } }), null); assert.equal(P.packageOf({ package: { seats: 11 } }), null); assert.equal(P.packageOf({ name: 'GA' }), null)
assert.equal(P.packageOf({ package: { seats: 4, slug: 'Bad Slug!!' } }).slug, 'bad-slug')
assert.equal(P.tierBySlug([{ name: 'GA' }, T], 'BIRTHDAY'), T); assert.equal(P.tierBySlug([T], 'nope'), null)
assert.equal(P.packageTierFrom({ id: 'b', name: '', price: 100, seats: 4, perNight: '' }).quantity, undefined, 'no limit when the per night box is empty')
assert.equal(P.packagePath('abc', 'Birthday'), '/e/abc/birthday')
// the host's four steps and the overdue flag
const steps = (p) => P.packageSteps(p).map(s => s.state).join(',')
assert.equal(steps({ stage: 'awaiting_payment' }), 'now,todo,todo,todo')
assert.equal(steps({ stage: 'processing', paid_at: '2026-12-15T18:00:00Z', due_by: '2026-12-17' }), 'done,now,todo,todo')
assert.equal(P.packageSteps({ stage: 'processing', paid_at: '2026-12-15T18:00:00Z', due_by: '2026-12-17' })[1].sub, 'Ready by Thu, Dec 17')
assert.equal(P.packageSteps({ stage: 'processing', paid_at: '2026-12-15T18:00:00Z' })[0].label, 'Paid · Tue, Dec 15')
assert.equal(steps({ stage: 'flyer_review' }), 'done,done,now,todo'); assert.equal(steps({ stage: 'live' }), 'done,done,done,done')
assert.equal(P.packageOverdue({ stage: 'processing', due_by: '2026-12-17' }, at('2026-12-18T15:00:00Z')), true)
assert.equal(P.packageOverdue({ stage: 'processing', due_by: '2026-12-17' }, at('2026-12-17T23:00:00Z')), false, 'due day itself is not overdue')
assert.equal(P.packageOverdue({ stage: 'live', due_by: '2026-12-17' }, at('2027-01-01T00:00:00Z')), false)
assert.equal(P.firstName('  Keisha Morgan '), 'Keisha'); assert.equal(P.possessive('Keisha'), "Keisha's"); assert.equal(P.possessive('James'), "James'")

// Create and Edit send the same tier JSON: Create keeps cleanTiers(tiers); Edit sends tiersForSave(form, before). The package block survives both.
const form = [{ id: 'birthday', name: 'Birthday Package', price: 150, notes: 'Booth + entry for 4', quantity: 12, max_per_person: 1, package: { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: false, photo: true, names: true } } },
  { id: 'ga', name: 'GA', price: 20, quantity: 100 }]
const created = cleanTiers(form)
assert.deepEqual(created[0].package, { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: false, photo: true, names: true } })
const edited = tiersForSave(form, form)
assert.deepEqual(edited[0].package, created[0].package, 'Edit keeps the same package block as Create')
for (const k of ['id', 'name', 'price', 'notes', 'max_per_person']) assert.deepEqual(edited[0][k], created[0][k], k + ' matches between Create and Edit')
assert.equal(edited.length, created.length)
assert.equal(cleanTiers([{ name: 'X', price: 5, package: { seats: 99 } }])[0].package, undefined, 'a broken package block is dropped')
console.log('party package tests passed')
