import assert from 'node:assert/strict'
import { matches, matchNote } from './searchMatch.js'

const ev = {
  title: 'Red Rat Festival', venue: 'Chene Park', venue_address: '2600 E Atwater St, Detroit, MI', city: 'Detroit',
  organizers: ['High Energy Sound'], performers: 'Mixology Sound, Killa the Remix Don, DJ Three',
  description: 'Bring water. Reggae all night.',
}

// matches: every word, anywhere (card text, lineup, description)
assert.equal(matches(ev, 'mixology'), true)
assert.equal(matches(ev, 'red mixology'), true)
assert.equal(matches(ev, 'reggae'), true)
assert.equal(matches(ev, 'mixology nope'), false)

// matchNote: only when the card itself does not show the match
assert.equal(matchNote(ev, 'mixology'), 'Matched: Mixology Sound')
assert.equal(matchNote(ev, 'mixo'), 'Matched: Mixology Sound')
assert.equal(matchNote(ev, 'sound'), null, 'the "Presented by" line shows it')
assert.equal(matchNote(ev, 'red'), null, 'title')
assert.equal(matchNote(ev, 'chene'), null, 'venue')
assert.equal(matchNote(ev, 'atwater'), null, 'address')
assert.equal(matchNote(ev, 'red mixology'), 'Matched: Mixology Sound', 'title word plus a lineup word')
assert.equal(matchNote(ev, 'reggae'), 'Matched in the description')
assert.equal(matchNote(ev, 'dj'), 'Matched: DJ Three')
assert.equal(matchNote(ev, 'remix'), 'Matched: Killa the Remix Don')
assert.equal(matchNote(ev, ''), null)
assert.equal(matchNote(ev, '   '), null)
assert.equal(matchNote({ ...ev, performers: 'Mixology A, Mixology B, Mixology C, Mixology D' }, 'mixology'), 'Matched: Mixology A, Mixology B +2 more')
console.log('searchMatch tests passed')
