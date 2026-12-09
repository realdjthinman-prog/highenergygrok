import assert from 'node:assert/strict'
import { getSearch, openSearch, setQuery, closeSearch, toggleChip, subscribeSearch } from './eventSearch.js'

let n = 0
const off = subscribeSearch(() => { n++ })
assert.deepEqual(getSearch(), { open: false, query: '', chip: null })
openSearch(); assert.equal(getSearch().open, true)
setQuery('hard wine'); assert.equal(getSearch().query, 'hard wine')
const before = n
setQuery('hard wine'); assert.equal(n, before, 'no change, no notification')
closeSearch(); assert.deepEqual(getSearch(), { open: false, query: '', chip: null })
setQuery(null); assert.equal(getSearch().query, '')
// date chips: one at a time, tap again to clear, combine with text, and closing clears them
openSearch(); setQuery('mix')
toggleChip('weekend'); assert.equal(getSearch().chip, 'weekend'); assert.equal(getSearch().query, 'mix')
toggleChip('tonight'); assert.equal(getSearch().chip, 'tonight', 'a second chip replaces the first')
toggleChip('tonight'); assert.equal(getSearch().chip, null, 'tapping the active chip clears it')
toggleChip('week'); closeSearch(); assert.deepEqual(getSearch(), { open: false, query: '', chip: null })
off(); openSearch(); assert.equal(n > 0, true)
closeSearch()
console.log('eventSearch tests passed')
