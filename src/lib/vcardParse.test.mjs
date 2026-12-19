import assert from 'node:assert/strict'
import { parseVCards, parsePastedContacts, fromPickerContacts, contactsToRows, mergeRows, rowsToUpsert, invitePhone, prettyPhone } from './vcardParse.js'

// iPhone Contacts list export (vCard 3.0): item1.TEL groups with X-ABLABEL, several numbers, a folded line, one contact with no phone.
const iphone = [
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Brooks;Aaliyah;;;', 'FN:Aaliyah Brooks',
  'item1.TEL;type=pref:+1 (313) 555-0101', 'item1.X-ABLABEL:_$!<Mobile>!$_',
  'item2.TEL;type=HOME:313-555-0102', 'item2.X-ABLABEL:_$!<Home>!$_',
  'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Carter;Marcus;;;', 'FN:Marcus Carter',
  'TEL;type=IPHONE;type=CELL;type=VOICE;type=pref:(248) 555-0103',
  'TEL;type=WORK;type=VOICE:734.555.0104', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:Doe;Jane;;;', 'FN:Jane',
  ' NOTE:a long note that is fol', ' ded across lines', 'END:VCARD',
  'BEGIN:VCARD', 'VERSION:3.0', 'N:;NoPhone;;;', 'FN:No Phone', 'EMAIL:x@example.com', 'END:VCARD', '',
].join('\r\n')
let r = parseVCards(iphone)
assert.equal(r.total, 4)
assert.equal(r.contacts.length, 2)
assert.equal(r.skippedNoPhone, 2)
assert.equal(r.contacts[0].name, 'Aaliyah Brooks')
assert.deepEqual(r.contacts[0].phones.map((p) => p.e164), ['+13135550101', '+13135550102'])
assert.equal(r.contacts[0].phones[1].label, 'Home')
// multiple numbers: IPHONE/CELL first even though WORK is listed too
assert.deepEqual(r.contacts[1].phones.map((p) => p.e164), ['+12485550103', '+17345550104'])
assert.equal(r.contacts[1].phones[0].label, 'iPhone mobile')

// N fallback when FN is missing; vCard 2.1 bare type params and LF endings
r = parseVCards('BEGIN:VCARD\nVERSION:2.1\nN:Lopez;Sofia;;Dr;\nTEL;CELL:3135550105\nTEL;HOME:3135550106\nEND:VCARD\n')
assert.equal(r.contacts[0].name, 'Dr Sofia Lopez')
assert.deepEqual(r.contacts[0].phones.map((p) => p.e164), ['+13135550105', '+13135550106'])

// quoted-printable UTF-8 (vCard 2.1) with a soft line break
const qp = ['BEGIN:VCARD', 'VERSION:2.1', 'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9 =\nN=C3=BA=C3=B1ez', 'TEL;CELL:3135550107', 'END:VCARD', ''].join('\r\n')
r = parseVCards(qp)
assert.equal(r.contacts[0].name, 'José Núñez')

// unfolded FN (space continuation), vCard 4.0 tel: URI
r = parseVCards('BEGIN:VCARD\r\nVERSION:4.0\r\nFN:Very Long\r\n  Name Here\r\nTEL;TYPE=mobile;VALUE=uri:tel:+1-313-555-0108\r\nEND:VCARD\r\n')
assert.equal(r.contacts[0].name, 'Very Long Name Here')
assert.equal(r.contacts[0].phones[0].e164, '+13135550108')

// duplicate number within one card collapses
r = parseVCards('BEGIN:VCARD\nFN:Dup\nTEL;CELL:3135550109\nTEL;HOME:(313) 555-0109\nEND:VCARD\n')
assert.equal(r.contacts[0].phones.length, 1)

// phone normalisation matches he_invite_phone
assert.equal(invitePhone('313-555-0101'), '+13135550101')
assert.equal(invitePhone('1 313 555 0101'), '+13135550101')
assert.equal(invitePhone('+44 7911 123456'), '+447911123456')
assert.equal(invitePhone('12345'), null)
assert.equal(invitePhone('013-555-0101'), null)
assert.equal(prettyPhone('+13135550101'), '+1 (313) 555-0101')

// paste parser
let p = parsePastedContacts('Aaliyah, 313-555-0101\n3135550102 Marcus\nSofia Lopez\t(248) 555-0103\n"Carter, Marcus",734.555.0104\nName,Phone\nNo number here\n\n')
assert.deepEqual(p.contacts.map((c) => [c.name, c.phones[0].e164]), [
  ['Aaliyah', '+13135550101'], ['Marcus', '+13135550102'], ['Sofia Lopez', '+12485550103'], ['Carter, Marcus', '+17345550104'],
])
assert.equal(p.skippedNoPhone, 1)

// Android picker mapping
const pk = fromPickerContacts([{ name: ['Jay P'], tel: ['313-555-0110', '(313) 555-0110'] }, { name: ['No Tel'], tel: [] }])
assert.equal(pk.contacts.length, 1)
assert.equal(pk.contacts[0].phones.length, 1)
assert.equal(pk.skippedNoPhone, 1)

// dedupe by phone across imports, including a contact's second number
const a = contactsToRows(parseVCards(iphone).contacts)
assert.equal(a[0].vip, true)
assert.equal(a[0].freeEventId, '')
let m = mergeRows([], a)
const again = contactsToRows(parsePastedContacts('Ali B, 313-555-0102\nNew Guy, 313-555-0199').contacts)
m = mergeRows(m.rows, again)
assert.equal(m.merged, 1)
assert.equal(m.rows.length, 3)
assert.equal(m.rows[0].name, 'Aaliyah Brooks')

// upsert payload
m.rows[0].freeEventId = 'evt-1'
m.rows[1].include = false
let u = rowsToUpsert(m.rows)
assert.equal(u.errors.length, 0)
assert.equal(u.payload.length, 2)
assert.deepEqual(u.payload[0], { phone: '+13135550101', display_name: 'Aaliyah Brooks', vip_badge: true, free_event_id: 'evt-1' })
assert.ok(!('free_event_id' in u.payload[1]))
u = rowsToUpsert([{ ...m.rows[0], freeEventId: '', hadFreeEvent: true }])
assert.equal(u.payload[0].free_event_id, null)
u = rowsToUpsert([{ ...m.rows[2], name: '' }])
assert.ok(u.errors.length === 1)
console.log('vcardParse tests ok')
