import assert from 'node:assert/strict'
import {
  referralsEnabled,
  buildReferralUrl,
  captureReferralCode,
  readReferralCode,
  effectiveReferralDiscountCents,
} from './referrals.js'

assert.equal(referralsEnabled({}), false, 'referrals off by default')
assert.equal(referralsEnabled({ REFERRAL_DISCOUNT_ENABLED: 'true' }), true)

assert.equal(
  buildReferralUrl('ev-123', 'THINMAN5', 'https://highenergy.app/'),
  'https://highenergy.app/e/ev-123?ref=THINMAN5',
)
assert.equal(buildReferralUrl('ev-123', 'bad code!'), 'https://highenergy.app/e/ev-123')

const mem = new Map()
const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) }
assert.equal(captureReferralCode('?ref=FRIEND25', store), 'FRIEND25')
assert.equal(readReferralCode(store), 'FRIEND25')

assert.equal(
  effectiveReferralDiscountCents({ eventSignupDiscountCents: 500, referralCode: 'FRIEND25', enabled: false }),
  0,
  'returns 0 when flag is off',
)
assert.equal(
  effectiveReferralDiscountCents({ eventSignupDiscountCents: 500, referralCode: 'FRIEND25', buyerUserId: 'u1', referrerUserId: 'u1', enabled: true }),
  0,
  'blocks self-referral',
)
assert.equal(
  effectiveReferralDiscountCents({ eventSignupDiscountCents: 500, referralCode: 'FRIEND25', buyerUserId: 'u2', referrerUserId: 'u1', enabled: true }),
  500,
  'applies event signup_discount_cents for valid referral when enabled',
)

console.log('referrals.test.mjs: all passed')
