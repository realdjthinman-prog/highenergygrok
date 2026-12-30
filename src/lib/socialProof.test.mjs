import assert from 'node:assert/strict'
import { formatFollowerCount, computeEventSocialProof, verifiedExplanation } from './socialProof.js'

assert.equal(formatFollowerCount(0), '')
assert.equal(formatFollowerCount(-3), '')
assert.equal(formatFollowerCount(1), '1 follower')
assert.equal(formatFollowerCount(42), '42 followers')
assert.equal(formatFollowerCount(1250), '1,250 followers')

assert.equal(computeEventSocialProof({ soldCount: 0, capacity: 100 }), null)
assert.equal(computeEventSocialProof({ soldCount: 4, capacity: 100 }), null, 'below threshold returns null')
const five = computeEventSocialProof({ soldCount: 5, capacity: 100 })
assert.equal(five.sellingFast, false)
assert.equal(five.label, '5 tickets claimed')

const fast = computeEventSocialProof({ soldCount: 60, capacity: 100 })
assert.equal(fast.sellingFast, true)
assert.equal(fast.label, 'Selling fast · 60 claimed')

const noCap = computeEventSocialProof({ soldCount: 12, capacity: null })
assert.equal(noCap.sellingFast, false)
assert.equal(noCap.label, '12 tickets claimed')

assert.match(verifiedExplanation(['promoter']), /Verified promoter.*High Energy Events/)
assert.match(verifiedExplanation(['venue']), /Verified venue.*High Energy Events/)
assert.match(verifiedExplanation(['dj']), /Verified DJ.*High Energy Events/)
assert.match(verifiedExplanation([]), /Verified by High Energy Events/)

console.log('socialProof.test.mjs: all passed')
