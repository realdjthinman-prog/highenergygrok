// Run with: node src/lib/partyPackage.test.mjs   (also part of npm test)
import assert from 'node:assert/strict'
import * as P from './partyPackage.js'
import { cleanTiers, tiersForSave } from './tiers.js'
import { fullFormFromEvent, editRequest } from './myEvents.js'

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
assert.deepEqual(P.packageOf(T), { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: true, photo: true, names: false }, note: { on: true, label: 'Any special requests?' } })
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
assert.deepEqual(created[0].package, { type: 'birthday', slug: 'birthday', seats: 4, needs: { honoree: true, birthday: false, photo: true, names: true }, note: { on: true, label: 'Any special requests?' } })
const edited = tiersForSave(form, form)
assert.deepEqual(edited[0].package, created[0].package, 'Edit keeps the same package block as Create')
for (const k of ['id', 'name', 'price', 'notes', 'max_per_person']) assert.deepEqual(edited[0][k], created[0][k], k + ' matches between Create and Edit')
assert.equal(edited.length, created.length)
assert.equal(cleanTiers([{ name: 'X', price: 5, package: { seats: 99 } }])[0].package, undefined, 'a broken package block is dropped')
// the guest's note: plain text, trimmed, 120 characters (code points); the host's question and the on/off switch round-trip Create and Edit
assert.equal(P.NOTE_MAX, 120)
assert.equal(P.cleanNote('  Cake at midnight,\n\tsparklers   please  '), 'Cake at midnight, sparklers please')
assert.equal(P.cleanNote('a\u0000b\u2028c'), 'a b c'); assert.equal(P.cleanNote(42), ''); assert.equal(P.cleanNote('   '), '')
assert.equal(P.noteLength(P.cleanNote('x'.repeat(200))), 120)
assert.equal(P.noteLength(P.cleanNote('🎂'.repeat(130))), 120, 'an emoji counts as one, like the database')
assert.equal(P.noteLength('é'.repeat(3)), 3)
assert.deepEqual(P.noteOf({}), { on: true, label: 'Any special requests?' }, 'a package saved before has the note on with the default question')
assert.deepEqual(P.noteOf({ note: { on: false } }), { on: false, label: 'Any special requests?' })
assert.deepEqual(P.noteOf({ note: { label: '  Bottle   preference? ' } }), { on: true, label: 'Bottle preference?' })
assert.equal(P.noteOf({ note: { label: 'q'.repeat(90) } }).label.length, 60)
assert.deepEqual(P.noteOf({ note: { label: '   ' } }).label, 'Any special requests?', 'a blank question falls back to the default')
assert.deepEqual(P.packageTierFrom({ id: 'b', name: 'B', price: 100, seats: 4, note: { on: false, label: 'Bottle?' } }).package.note, { on: false, label: 'Bottle?' })
// the user's tier exactly as it is in production (AFRO Plus Dancehall, Jan 7): reads back unchanged, plus the note defaults
const prod = { id: 'trgwxs7', name: 'Birthday Package', notes: 'Includes: Custom Flyer, Booth, 6 Passes', price: 120, package: { slug: 'birthday', type: 'birthday', needs: { names: false, photo: true, honoree: true, birthday: true }, seats: 6 }, max_per_person: 1, quantity: 30 }
assert.deepEqual(P.packageOf(prod), { type: 'birthday', slug: 'birthday', seats: 6, needs: { honoree: true, birthday: true, photo: true, names: false }, note: { on: true, label: 'Any special requests?' } })
assert.equal(P.perNightOf(prod), 5)
const withNote = [{ ...form[0], package: { ...form[0].package, note: { on: false, label: 'Bottle preference?' } } }]
assert.deepEqual(cleanTiers(withNote)[0].package.note, { on: false, label: 'Bottle preference?' }, 'Create keeps the note settings')
assert.deepEqual(tiersForSave(withNote, withNote)[0].package, cleanTiers(withNote)[0].package, 'Edit keeps the same note settings as Create')
assert.deepEqual(cleanTiers(cleanTiers(withNote))[0].package, cleanTiers(withNote)[0].package, 'saving again changes nothing')
// Edit opens a saved package as a package (the user's AFRO Plus Dancehall tier), and saving another change leaves the tiers alone
{
  const ev = { id: '6a718b46-53f1-43d3-9efb-83a51376f364', title: 'AFRO Plus Dancehall', event_date: '2027-01-07T00:00:00+00:00', start_time: '21:00', sell_tickets: true, rsvp_enabled: true,
    ticket_pricing_tiers: [{ ...prod, quantity: undefined }], ticket_tier_quantities: { trgwxs7: 30 } }
  const f = fullFormFromEvent(ev)
  assert.equal(P.isPackageTier(f.tiers[0]), true, 'Edit shows the package switch On')
  assert.equal(P.perNightOf(f.tiers[0]), 5, 'Edit shows 5 packages per night')
  // Edit re-sends the tier list on any save (key order differs from the stored JSON); what matters is that it is the same content
  const pkgBlock = { type: 'birthday', slug: 'birthday', seats: 6, needs: { honoree: true, birthday: true, photo: true, names: false }, note: { on: true, label: 'Any special requests?' } }
  for (const form of [f, { ...f, title: 'AFRO Plus Dancehall NYE' }]) {
    const sent = editRequest(ev, form).patch.ticket_pricing_tiers
    if (sent) { assert.equal(sent.length, 1); assert.deepEqual(sent[0].package, pkgBlock, 'saving Edit keeps the package'); assert.equal(sent[0].quantity, 30); assert.equal(sent[0].id, 'trgwxs7') }
  }
  const labelled = editRequest(ev, { ...f, tiers: [{ ...f.tiers[0], package: { ...f.tiers[0].package, note: { on: true, label: 'Bottle preference?' } } }] })
  assert.deepEqual(labelled.patch.ticket_pricing_tiers[0].package, { type: 'birthday', slug: 'birthday', seats: 6, needs: { honoree: true, birthday: true, photo: true, names: false }, note: { on: true, label: 'Bottle preference?' } })
  assert.equal(labelled.patch.ticket_pricing_tiers[0].id, 'trgwxs7', 'the tier keeps its id')
}
// celebration packages: a supported package type; anything else still reads as birthday
assert.equal(P.packageOf({ package: { type: 'celebration', seats: 4 } }).type, 'celebration')
assert.equal(P.packageOf({ package: { type: 'celebration', seats: 4 } }).slug, 'celebration')
assert.equal(P.packageOf({ package: { type: 'other', seats: 4 } }).type, 'birthday')
assert.equal(P.packageTierFrom({ id: 'c', price: 100, seats: 4, type: 'celebration' }).package.type, 'celebration')
assert.equal(P.packageOccasion('celebration'), 'celebration'); assert.equal(P.packageOccasion(undefined), 'birthday'); assert.equal(P.packageOccasionOf({ package_type: 'celebration' }), 'celebration')
console.log('party package tests passed')
