import assert from 'node:assert/strict'
import { loadSavedIds, toggleSaved, withSaved, missingTable, CALENDAR_TABLE } from './savedEvents.js'

// A tiny fake of the supabase-js query builder: records the calls, resolves with `result`.
function fakeClient(result = { data: [], error: null }) {
  const calls = []
  const q = {
    select(c) { calls.push(['select', c]); return q },
    eq(k, v) { calls.push(['eq', k, v]); return q },
    delete() { calls.push(['delete']); return q },
    upsert(row, opt) { calls.push(['upsert', row, opt]); return q },
    then(res, rej) { return Promise.resolve(result).then(res, rej) },
  }
  return { calls, from(t) { calls.push(['from', t]); return q } }
}

// signed out: nothing loaded, no query
{
  const c = fakeClient()
  const r = await loadSavedIds(c, null)
  assert.equal(r.ids.size, 0)
  assert.equal(c.calls.length, 0)
}
// loads ids for the user
{
  const c = fakeClient({ data: [{ event_id: 'a' }, { event_id: 'b' }], error: null })
  const r = await loadSavedIds(c, 'u1')
  assert.deepEqual([...r.ids].sort(), ['a', 'b'])
  assert.deepEqual(c.calls[0], ['from', CALENDAR_TABLE])
  assert.deepEqual(c.calls.at(-1), ['eq', 'user_id', 'u1'])
}
// save = upsert ignoring duplicates
{
  const c = fakeClient({ error: null })
  const r = await toggleSaved(c, { userId: 'u1', eventId: 'e1', saved: false })
  assert.equal(r.saved, true)
  const up = c.calls.find(x => x[0] === 'upsert')
  assert.deepEqual(up[1], { user_id: 'u1', event_id: 'e1' })
  assert.equal(up[2].ignoreDuplicates, true)
}
// un-save = delete own row
{
  const c = fakeClient({ error: null })
  const r = await toggleSaved(c, { userId: 'u1', eventId: 'e1', saved: true })
  assert.equal(r.saved, false)
  assert.ok(c.calls.some(x => x[0] === 'delete'))
  assert.ok(c.calls.some(x => x[0] === 'eq' && x[1] === 'event_id' && x[2] === 'e1'))
}
// an error keeps the previous state
{
  const c = fakeClient({ error: { code: '42501', message: 'denied' } })
  const r = await toggleSaved(c, { userId: 'u1', eventId: 'e1', saved: false })
  assert.equal(r.saved, false)
  assert.ok(r.error)
}
// signed out toggle = error, unchanged
{
  const r = await toggleSaved(fakeClient(), { userId: null, eventId: 'e1', saved: false })
  assert.equal(r.saved, false)
  assert.ok(r.error)
}
// optimistic set
{
  const a = new Set(['x'])
  const b = withSaved(a, 'y', true)
  assert.notEqual(a, b)
  assert.deepEqual([...b].sort(), ['x', 'y'])
  assert.deepEqual([...withSaved(b, 'x', false)], ['y'])
}
// missing table detection
assert.equal(missingTable({ code: 'PGRST205', message: "Could not find the table 'public.user_calendar_entries'" }), true)
assert.equal(missingTable({ code: '42P01', message: 'relation does not exist' }), true)
assert.equal(missingTable({ code: '42501', message: 'denied' }), false)
assert.equal(missingTable(null), false)
console.log('savedEvents tests passed')

// ---- device saves -> account (savedStore) ----
{
  const { toPush, saveMany } = await import('./savedEvents.js')
  assert.deepEqual(toPush(new Set(['a', 'b', 'c']), new Set(['b'])), ['a', 'c'])
  const c = fakeClient()
  await saveMany(c, 'u1', ['a', 'a', 'b'])
  const up = c.calls.find(x => x[0] === 'upsert')
  assert.deepEqual(up[1], [{ user_id: 'u1', event_id: 'a' }, { user_id: 'u1', event_id: 'b' }])
  assert.equal((await saveMany(c, null, ['a'])).error, null)
}
{
  const { savedStore } = await import('./savedStore.js')
  savedStore._reset()
  // signed out: toggles stay on the device
  await savedStore.attach(null, null)
  let r = await savedStore.toggle(null, 'e1')
  assert.deepEqual([r.saved, r.where], [true, 'local'])
  assert.ok(savedStore.get().ids.has('e1'))
  // sign in: the device save is pushed up and merged with the account's rows
  const c = fakeClient({ data: [{ event_id: 'e9' }], error: null })
  await savedStore.attach(c, 'u1')
  assert.equal(savedStore.get().mode, 'remote')
  assert.deepEqual([...savedStore.get().ids].sort(), ['e1', 'e9'])
  assert.equal(savedStore.get().synced, 1)
  // table not live: falls back to the device, the toggle still works
  savedStore._reset()
  await savedStore.attach(null, null); await savedStore.toggle(null, 'x')
  await savedStore.attach(fakeClient({ data: null, error: { code: 'PGRST205', message: 'Could not find the table' } }), 'u2')
  assert.equal(savedStore.get().mode, 'local'); assert.equal(savedStore.get().error, 'missing')
  assert.ok(savedStore.get().ids.has('x'))
  r = await savedStore.toggle(null, 'y'); assert.equal(r.where, 'local')
}
console.log('savedStore: ok')
