import assert from 'node:assert/strict'
import { unitFeeCents, cartFeeCents, feeConfig, feeLabel, BUYER_FEE_DEFAULT } from './buyerFee.js'

assert.equal(unitFeeCents(2000), 219, '$20 -> $2.19')
assert.equal(unitFeeCents(1500), 189, '$15 member -> $1.89')
assert.equal(unitFeeCents(10000), 699, '$100 VIP -> $6.99')
assert.equal(unitFeeCents(9500), 669, '$95 member VIP -> $6.69')
assert.equal(unitFeeCents(0), 0, '$0 -> no fee')
assert.equal(unitFeeCents(2000, { enabled: false, percent_bps: 600, fixed_cents: 99 }), 0, 'flag off')
assert.equal(cartFeeCents([{ unit_cents: 2000, qty: 2 }, { unit_cents: 10000, qty: 1 }]), 1137, '2 ADM + VIP')
assert.equal(cartFeeCents([{ unit_cents: 1500, qty: 3 }]), 567, '3 x member ADM')
assert.equal(unitFeeCents(1250), 75 + 99, 'rounding: 6% of $12.50 = $0.75')
assert.equal(unitFeeCents(833), 50 + 99, 'rounding half up: 49.98 -> 50')
assert.deepEqual(feeConfig(undefined), { enabled: false, percent_bps: 600, fixed_cents: 99 }, 'missing config shows no fee')
assert.equal(feeLabel(BUYER_FEE_DEFAULT), '6% + $0.99')
console.log('buyerFee ok')
