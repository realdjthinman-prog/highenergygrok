import assert from 'node:assert/strict'
import {
  canAccessDjFlyers,
  isVerifiedDjOnly,
  validateDjFlyerFiles,
  itemMissingFields,
  defaultItemAction,
  canConfirmItem,
  summarizeBatch,
  parseBatchIdFromNotification,
  cleanNotificationBody,
} from './djFlyers.js'

// Access checks
assert.equal(canAccessDjFlyers({ user: { id: 'u1' }, isAdmin: false, access: { can_create: false, roles: ['dj'] } }), true)
assert.equal(isVerifiedDjOnly({ user: { id: 'u1' }, isAdmin: false, access: { can_create: false, roles: ['dj'] } }), true)
assert.equal(isVerifiedDjOnly({ user: { id: 'u1' }, isAdmin: false, access: { can_create: true, roles: ['promoter', 'dj'] } }), false)
assert.equal(canAccessDjFlyers({ user: { id: 'u1' }, isAdmin: false, access: { can_create: false, roles: [] } }), false)

// File validation
const { valid, errors } = validateDjFlyerFiles([
  { name: 'a.jpg', type: 'image/jpeg', size: 1000 },
  { name: 'bad.pdf', type: 'application/pdf', size: 1000 },
])
assert.equal(valid.length, 1)
assert.equal(errors.length, 1)

// Public gate & confirmation rules
assert.deepEqual(itemMissingFields({ title: 'Bash', event_date: '2026-12-31', venue: '' }), ['venue'])
assert.equal(canConfirmItem({ status: 'ready', title: 'Bash', event_date: '2026-12-31', venue: '' }, 'create_event'), false)
assert.equal(canConfirmItem({ status: 'ready', title: 'Bash', event_date: '2026-12-31', venue: 'Club Caribbean' }, 'create_event'), true)
assert.equal(defaultItemAction({ duplicate_event_id: 'ev1' }), 'link_lineup')
assert.equal(canConfirmItem({ status: 'ready', duplicate_event_id: 'ev1', title: '' }, 'link_lineup'), true)
assert.equal(canConfirmItem({ status: 'ready' }, 'skip'), true)

// Batch summary
const sum = summarizeBatch([
  { status: 'ready', title: 'A', event_date: '2025-05-01', venue: 'V', is_past: true, dj_name_found: false },
  { status: 'ready', title: 'B', event_date: '2026-12-31', venue: 'V', duplicate_event_id: 'e1', is_past: false, dj_name_found: true },
  { status: 'confirmed', is_past: true },
])
assert.equal(sum.total, 3)
assert.equal(sum.ready, 2)
assert.equal(sum.duplicates, 1)
assert.equal(sum.nameNotFound, 1)
assert.equal(sum.pastCount, 2)
assert.equal(sum.confirmed, 1)

// Notification batch link parsing
const bid = '11111111-2222-3333-4444-555555555555'
assert.equal(parseBatchIdFromNotification(`2 ready [batch:${bid}]`), bid)
assert.equal(cleanNotificationBody(`2 ready [batch:${bid}]`), '2 ready')

console.log('djFlyers client tests passed')
