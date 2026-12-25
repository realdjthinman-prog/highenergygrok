import assert from 'node:assert/strict'
import { completeVenueAddress, parseAddress, sameVenueName } from './venueAddress.js'

const known = [
  { name: '16574 Braile St', address: '16574 Braile St, Detroit, MI', source: 'event' },
  { name: '876 Exclusive', aliases: ['876 Exclusive Center'], address: '15743 James Couzens, Detroit, MI', city: 'Detroit', state: 'MI', source: 'venue' },
  { name: '876 Exclusive Cultural Com.', address: 'James Couzens Freeway, Detroit, MI', city: 'Detroit', state: 'MI', source: 'venue' },
  { name: 'Kola Lounge', address: '32523 Northwestern Hwy, Farmington Hills, MI', city: 'Farmington Hills', state: 'MI', source: 'venue' },
  { name: 'Club Caribbean', address: '15331 Fenkell Ave, Detroit, MI 48227', city: 'Detroit', state: 'MI', source: 'venue' },
  { name: 'Caribbean Chill and Grill', address: '27206 Grand River Ave., Redford Twp., MI', city: 'Redford Twp.', state: 'MI', source: 'venue' },
  { name: 'LOVIN LIFE CLUB', address: '19960 James Couzens Fwy, Detroit, MI', city: 'Detroit', state: 'MI', source: 'venue' },
]

// street printed, city/state printed separately
let r = completeVenueAddress({ venue: '', venue_address: '16574 BRAILE STREET', city: 'DETROIT', state: 'MI' }, known)
assert.equal(r.venue_address, '16574 Braile St, Detroit, MI') // stored address for that street is used

// street printed, city only in earlier events at the same street
r = completeVenueAddress({ venue: '', venue_address: '16574 BRAILE STREET', city: '', state: '' }, known)
assert.equal(r.venue_address, '16574 Braile St, Detroit, MI') // stored address for that street is used

// venue name only
r = completeVenueAddress({ venue: '876 EXCLUSIVE CULTURAL COMMUNITY CENTER', venue_address: '', city: '', state: '' }, known)
assert.equal(r.venue_address, '15743 James Couzens, Detroit, MI')
r = completeVenueAddress({ venue: 'KOLA African Caribbean Lounge', venue_address: '', city: '', state: '' }, known)
assert.equal(r.venue_address, '32523 Northwestern Hwy, Farmington Hills, MI')

// street + city, no state
r = completeVenueAddress({ venue: 'CLUB CARIBBEAN', venue_address: '15331 FENKELL AVENUE, DETROIT', city: 'DETROIT', state: '' }, known)
assert.equal(r.venue_address, '15331 Fenkell Ave, Detroit, MI 48227')

// street only, linked venue knows city
r = completeVenueAddress({ venue: 'Caribbean Chill and Grill', venue_address: '27206 Grand River Ave.', city: '', state: '' }, known)
assert.equal(r.venue_address, '27206 Grand River Ave., Redford Twp., MI')
r = completeVenueAddress({ venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave', city: '', state: '' }, known)
assert.equal(r.venue_address, '15331 Fenkell Ave, Detroit, MI 48227')

// a stored proper address is used even when the flyer address is already complete
r = completeVenueAddress({ venue: 'CLUB CARIBBEAN', venue_address: '15331 FENKELL AVE, DETROIT, MI 48227' }, known)
assert.equal(r.venue_address, '15331 Fenkell Ave, Detroit, MI 48227')
// with nothing stored, a complete clean address stays as is, zip kept
r = completeVenueAddress({ venue: 'Somewhere Hall', venue_address: '9 Oak St, Detroit, MI 48201' }, known)
assert.equal(r.changed, false)
assert.equal(r.venue_address, '9 Oak St, Detroit, MI 48201')

// Red & Black: bullet separator, city and state glued, city appended again -> the stored proper address
const chill = [
  ...known,
  { name: 'CARIBBEAN CHILL & GRILL', address: '27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240, REDFORD TOWNSHIP, MI', city: 'REDFORD TOWNSHIP', state: 'MI', source: 'venue' },
  { name: 'Caribbean Chill and Grill', address: '270206 Grand River', source: 'venue' },
]
r = completeVenueAddress({ venue: 'CARIBBEAN CHILL & GRILL', venue_address: '27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240', city: 'REDFORD TOWNSHIP', state: 'MI' }, chill)
assert.equal(r.venue_address, '27206 Grand River Ave., Redford Twp., MI')
// the same messy line with no stored address is sanitized, not duplicated
r = completeVenueAddress({ venue: 'CARIBBEAN CHILL & GRILL', venue_address: '27206 GRAND RIVER AVE • REDFORD TOWNSHIP MI 48240, Redford Township, MI', city: 'REDFORD TOWNSHIP', state: 'MI' }, [])
assert.equal(r.venue_address, '27206 GRAND RIVER AVE, Redford Township, MI 48240')
// pipe separator
r = completeVenueAddress({ venue: 'El Bethel Baptist Church', venue_address: '25295 Grand River Avenue | Redford, MI' }, [])
assert.equal(r.venue_address, '25295 Grand River Avenue, Redford, MI')
// repeated city at the end is dropped
r = completeVenueAddress({ venue: 'Club Caribbean', venue_address: '15331 Fenkell Ave, Detroit, MI 48227, Detroit, MI' }, [])
assert.equal(r.venue_address, '15331 Fenkell Ave, Detroit, MI 48227')
// a different street number on the flyer is not replaced by the stored address
r = completeVenueAddress({ venue: 'Caribbean Chill and Grill', venue_address: '999 Other Rd, Redford, MI' }, chill)
assert.equal(r.venue_address, '999 Other Rd, Redford, MI')

// no reliable match: nothing invented
r = completeVenueAddress({ venue: 'THE PARK BAR & GRILL', venue_address: '', city: '', state: '' }, known)
assert.equal(r.venue_address, null)
r = completeVenueAddress({ venue: 'Some New Hall', venue_address: '500 Nowhere Rd', city: '', state: '' }, known)
assert.equal(r.venue_address, '500 Nowhere Rd')

// flyer street number differs from known: do not swap streets
r = completeVenueAddress({ venue: 'KOLA African Caribbean Lounge', venue_address: '100 Other St', city: '', state: '' }, known)
assert.equal(r.venue_address, '100 Other St')

// flyer city disagrees with known venue city: do not borrow
r = completeVenueAddress({ venue: 'Kola Lounge', venue_address: '', city: 'Detroit', state: '' }, known)
assert.notEqual(r.venue_address, '32523 Northwestern Hwy, Farmington Hills, MI')

// generic names don't match
assert.equal(sameVenueName('The Lounge', 'Kola Lounge'), false)
assert.equal(sameVenueName('Community Center', '876 Exclusive Cultural Community Center'), false)
assert.equal(sameVenueName('Kola Lounge', 'KOLA African Caribbean Lounge'), true)

// conflicting known addresses: don't guess
r = completeVenueAddress({ venue: 'Kola Lounge', venue_address: '' }, [
  { name: 'Kola Lounge', address: '32523 Northwestern Hwy, Farmington Hills, MI' },
  { name: 'Kola Lounge', address: '10 Main St, Detroit, MI' },
])
assert.equal(r.venue_address, null)

// street without number completed from same venue name
r = completeVenueAddress({ venue: '876 Exclusive', venue_address: 'James Couzens Freeway, Detroit, MI' }, known)
assert.equal(r.venue_address, '15743 James Couzens, Detroit, MI') // stored proper address for 876 Exclusive
r = completeVenueAddress({ venue: '876 Exclusive', venue_address: 'James Couzens Freeway' }, known)
assert.equal(r.venue_address, '15743 James Couzens, Detroit, MI')

assert.deepEqual(parseAddress('16574 BRAILE STREET'), { street: '16574 BRAILE STREET', city: '', state: '', zip: '' })
assert.equal(parseAddress('15331 FENKELL AVENUE, DETROIT').city, 'DETROIT')
assert.equal(parseAddress('27206 Grand River Ave., Redford Twp., MI').state, 'MI')

console.log('venueAddress ok')
