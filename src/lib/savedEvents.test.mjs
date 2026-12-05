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
