import assert from 'node:assert/strict'
import { describeResult, diffRows, discardsUpload } from './submitResult.js'
const diff = { material: [{ field: 'start_time', before: '21:00', after: '22:00' }, { field: 'status', before: 'active', after: 'cancelled' }],
  additive: [{ field: 'entertainer', add: ['DJ 2', 'DJ 3'] }, { field: 'ticket_url', before: null, after: 'https://t.example' }] }
const rows = diffRows(diff)
assert.deepEqual(rows.map(r => [r.label, r.before, r.after, r.kind]), [
  ['Starts', '9 PM', '10 PM', 'change'], ['Status', 'On', 'Cancelled', 'change'], ['Entertainers', '', '+ DJ 2, DJ 3', 'add'], ['Ticket link', '—', 'https://t.example', 'add']])
let d = describeResult({ action: 'ask', kind: 'material', options: ['replace_primary', 'add_promo', 'cancel'], preselect: 'replace_primary', diff })
assert.equal(d.preselect, 'replace_primary'); assert.deepEqual(d.choices.map(c => c.value), ['replace_primary', 'add_promo']); assert.ok(d.cancel)
d = describeResult({ action: 'ask', kind: 'higher_quality', options: ['replace_flyer', 'cancel'], preselect: 'replace_flyer' })
assert.equal(d.body, 'This looks like a higher-quality version. Replace?')
d = describeResult({ action: 'duplicate', options: ['open', 'replace_flyer'], quality: 'same_or_lower', event: { title: 'Night' } })
assert.equal(d.title, 'Already posted'); assert.deepEqual(d.choices.map(c => c.value), ['replace_flyer']); assert.ok(!d.preselect, 'not preselected')
assert.ok(describeResult({ action: 'added_promo', undo: true }).undo)
assert.ok(describeResult({ action: 'created' }).navigate)
assert.match(describeResult({ action: 'pending', event: { title: 'X' } }).body, /someone else/)
assert.ok(discardsUpload({ action: 'duplicate' }) && discardsUpload({ action: 'nothing_new' }) && !discardsUpload({ action: 'ask' }))
console.log('submitResult tests passed')

{
  const { targetChoice } = await import('./submitResult.js')
  assert.equal(targetChoice('auto', 'e1'), null)
  assert.equal(targetChoice('add_promo', null), null)
  assert.deepEqual(targetChoice('add_promo', 'e1'), { action: 'add_promo', event_id: 'e1' })
  assert.deepEqual(targetChoice('replace_primary', 'e1'), { action: 'replace_primary', event_id: 'e1' })
  assert.equal(targetChoice('new_event', 'e1'), null, 'only the listed choices')
  console.log('targetChoice tests passed')
}

{
  const unlabeled = diffRows({ material: [{ field: 'ticket_pricing_tiers', before: [{ name: '', price: 20 }], after: [{ name: 'VIP', price: 40 }, { name: '', price: 20 }] }], additive: [] })
  assert.equal(unlabeled[0].before, '$20', 'an unlabeled printed price shows just the price, never Ticket / GA')
  assert.equal(unlabeled[0].after, 'VIP ($40), $20', 'printed labels stay verbatim; unlabeled stays price-only')
  console.log('submitResult tier-label tests passed')
}
