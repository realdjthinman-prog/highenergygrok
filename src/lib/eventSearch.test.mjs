import assert from 'node:assert/strict'
import { getSearch, openSearch, setQuery, closeSearch, subscribeSearch } from './eventSearch.js'

let n = 0
const off = subscribeSearch(() => { n++ })
assert.deepEqual(getSearch(), { open: false, query: '' })
openSearch(); assert.equal(getSearch().open, true)
setQuery('hard wine'); assert.equal(getSearch().query, 'hard wine')
const before = n
setQuery('hard wine'); assert.equal(n, before, 'no change, no notification')
closeSearch(); assert.deepEqual(getSearch(), { open: false, query: '' })
setQuery(null); assert.equal(getSearch().query, '')
off(); openSearch(); assert.equal(n > 0, true)
closeSearch()
console.log('eventSearch tests passed')
