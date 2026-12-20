import assert from 'node:assert/strict'
import {
  DATE_MISSING_PLACEHOLDER,
  hasPublicTitle, hasPublicDate, hasPublicVenue,
  missingPublicFields, isPubliclyListable, linkOnlyGateText, firstMissingSection,
} from './publicGate.js'

const full = { title: 'Good Vybz Only', event_date: '2026-11-12T00:00:00Z', venue: 'Club Caribbean' }
assert.equal(hasPublicTitle(full), true)
assert.equal(hasPublicDate(full), true)
assert.equal(hasPublicVenue(full), true)
assert.deepEqual(missingPublicFields(full), [])
assert.equal(isPubliclyListable(full), true)
assert.equal(linkOnlyGateText(full), '')
assert.equal(firstMissingSection(full), '')

const noVenue = { ...full, venue: '   ' }
assert.deepEqual(missingPublicFields(noVenue), ['venue'])
assert.equal(isPubliclyListable(noVenue), false)
assert.equal(linkOnlyGateText(noVenue), 'Add venue to list publicly')
assert.equal(firstMissingSection(noVenue), 'where')

const placeholderDate = { ...full, event_date: DATE_MISSING_PLACEHOLDER + 'T00:00:00Z', primary_extracted: { date_missing: true, date_missing_placeholder: DATE_MISSING_PLACEHOLDER } }
assert.equal(hasPublicDate(placeholderDate), false)
assert.deepEqual(missingPublicFields(placeholderDate), ['date'])
assert.equal(isPubliclyListable(placeholderDate), false)
assert.equal(linkOnlyGateText(placeholderDate), 'Add date to list publicly')
assert.equal(firstMissingSection(placeholderDate), 'when')

// Once the creator fills in a real date in Edit Event, it flips public automatically!
const fixedDate = { ...placeholderDate, event_date: '2026-12-31T00:00:00Z' }
assert.equal(hasPublicDate(fixedDate), true)
assert.equal(isPubliclyListable(fixedDate), true)

const noDateVenue = { title: 'GVO', event_date: null, venue: '' }
assert.deepEqual(missingPublicFields(noDateVenue), ['date', 'venue'])
assert.equal(linkOnlyGateText(noDateVenue), 'Add date & venue to list publicly')
assert.equal(firstMissingSection(noDateVenue), 'when')

const empty = { title: '', event_date: '', venue: '' }
assert.deepEqual(missingPublicFields(empty), ['title', 'date', 'venue'])
assert.equal(linkOnlyGateText(empty), 'Add title, date & venue to list publicly')
assert.equal(firstMissingSection(empty), 'title')

// Venue address alone counts as a venue (Ugly Sweater / Stushie's: venue name blank, street address saved)
const addressOnly = { ...full, venue: '', venue_address: '4216 Airport Highway, Toledo, OH' }
assert.equal(hasPublicVenue(addressOnly), true)
assert.deepEqual(missingPublicFields(addressOnly), [])
assert.equal(isPubliclyListable(addressOnly), true)
assert.equal(linkOnlyGateText(addressOnly), '')
assert.equal(hasPublicVenue({ ...full, venue: '   ', venue_address: '14057 Vaughan St' }), true)

// Neither venue name nor address -> still missing the venue
const noVenueOrAddress = { ...full, venue: '  ', venue_address: '   ' }
assert.equal(hasPublicVenue(noVenueOrAddress), false)
assert.deepEqual(missingPublicFields(noVenueOrAddress), ['venue'])
assert.equal(isPubliclyListable(noVenueOrAddress), false)
assert.equal(hasPublicVenue({ ...full, venue: null, venue_address: null }), false)
// An address does not replace a missing title or date
assert.deepEqual(missingPublicFields({ ...addressOnly, title: '' }), ['title'])
assert.deepEqual(missingPublicFields({ ...addressOnly, event_date: null }), ['date'])

console.log('publicGate tests passed')
