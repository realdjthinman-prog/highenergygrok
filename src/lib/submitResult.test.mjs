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

// ── one flyer per entertainer: same night + venue, a different act or time is "another flyer", never a duplicate / replacement ──
{
  const { siblingFlyer, OPTION_LABEL } = await import('./submitResult.js')
  const act = { material: [], additive: [{ field: 'entertainer', add: ['DJ Kay'] }] }
  assert.deepEqual(siblingFlyer(act), { sibling: true, what: ['Entertainers'] })
  assert.deepEqual(siblingFlyer({ material: [{ field: 'start_time', before: '21:00', after: '23:00' }], additive: [{ field: 'entertainer', add: ['A'] }, { field: 'host', add: ['B'] }] }).what, ['Entertainers', 'Hosts', 'Starts'])
  assert.equal(siblingFlyer({ material: [{ field: 'start_time', before: '21:00', after: '23:00' }], additive: [] }).sibling, true, 'a different set time alone counts')
  // a different date / venue / status is NOT the same night: the old questions stay as they were
  for (const field of ['event_date', 'venue', 'venue_address', 'status']) assert.equal(siblingFlyer({ material: [{ field }], additive: [{ field: 'entertainer', add: ['A'] }] }).sibling, false, field)
  assert.equal(siblingFlyer({ material: [], additive: [{ field: 'genre_tags', add: ['x'] }, { field: 'description', before: null, after: 'y' }] }).sibling, false, 'tags / fill-ins alone are not a sibling')
  assert.equal(siblingFlyer({ material: [], additive: [{ field: 'entertainer', add: [] }] }).sibling, false)
  assert.equal(siblingFlyer(null).sibling, false)

  // a re-issued flyer with a new act (picture match, "updated version"): add is preselected and first; replace is still offered
  let d = describeResult({ action: 'ask', kind: 'updated_version', options: ['replace_flyer', 'add_promo', 'cancel'], preselect: 'replace_flyer', event: { title: 'Night' }, diff: act })
  assert.equal(d.sibling, true); assert.equal(d.preselect, 'add_promo'); assert.deepEqual(d.choices.map(c => c.value), ['add_promo', 'replace_flyer'])
  assert.equal(d.choices[0].label, OPTION_LABEL.add_sibling); assert.equal(d.title, 'Another flyer for this event?'); assert.match(d.body, /different entertainers/)
  // material (a different set time + a new act) on content match: add first, replace_primary still there
  d = describeResult({ action: 'ask', kind: 'material', options: ['replace_primary', 'add_promo', 'cancel'], preselect: 'replace_primary', diff: { material: [{ field: 'start_time', before: '21:00', after: '23:00' }], additive: [{ field: 'entertainer', add: ['A'] }] } })
  assert.equal(d.preselect, 'add_promo'); assert.deepEqual(d.choices.map(c => c.value), ['add_promo', 'replace_primary'])
  // no add_promo on offer (non-owner paths never ask) / a date change / higher quality: untouched
  assert.equal(describeResult({ action: 'ask', kind: 'updated_version', options: ['replace_flyer', 'cancel'], preselect: 'replace_flyer', diff: act }).preselect, 'replace_flyer')
  assert.equal(describeResult({ action: 'ask', kind: 'material', options: ['replace_primary', 'add_promo', 'cancel'], preselect: 'replace_primary', diff: { material: [{ field: 'event_date' }], additive: act.additive } }).preselect, 'replace_primary')
  assert.equal(describeResult({ action: 'ask', kind: 'higher_quality', options: ['replace_flyer', 'cancel'], preselect: 'replace_flyer', diff: act }).preselect, 'replace_flyer')
  console.log('sibling flyer tests passed')
}

// ── a look-alike flagged "already posted" is never a dead end: the owner can still add it as another flyer ──
{
  const look = describeResult({ action: 'duplicate', options: ['open', 'replace_flyer'], quality: 'same_or_lower', event: { title: 'Night' }, flyer: { kind: 'promo', distance: 6 } })
  assert.deepEqual(look.choices.map(c => c.value), ['replace_flyer', 'add_promo']); assert.ok(!look.preselect, 'not preselected: the default stays "nothing added"')
  assert.deepEqual(describeResult({ action: 'duplicate', options: ['open'], quality: 'higher', flyer: { distance: 4 } }).choices.map(c => c.value), ['add_promo'], 'non-owner: it goes to the owner for approval')
  assert.equal(describeResult({ action: 'duplicate', options: ['open', 'reread', 'replace_primary'], flyer: { kind: 'primary', distance: 0 } }).choices.some(c => c.value === 'add_promo'), false, 'the exact same file: nothing to add')
  assert.equal(describeResult({ action: 'duplicate', options: ['open'] }).choices.length, 0, 'a lost race has no flyer to compare')
  console.log('look-alike duplicate tests passed')
}
