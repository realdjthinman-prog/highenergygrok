import assert from 'node:assert/strict'
import { resolveEventId } from './eventMerge.js'
const OLD = '11111111-1111-4111-8111-111111111111', KEEP = '22222222-2222-4222-8222-222222222222'
const rpc = async (fn, args) => { assert.equal(fn, 'resolve_event_id'); return { data: args.p_id === OLD ? KEEP : args.p_id, error: null } }
assert.equal(await resolveEventId(OLD, rpc), KEEP)
assert.equal(await resolveEventId(KEEP, rpc), KEEP)
assert.equal(await resolveEventId('not-a-uuid', async () => { throw new Error('no call') }), 'not-a-uuid')
assert.equal(await resolveEventId(null, rpc), null)
assert.equal(await resolveEventId(OLD, async () => ({ data: null, error: { message: 'function does not exist' } })), OLD, 'before the SQL is pasted: no redirect')
assert.equal(await resolveEventId(OLD, async () => { throw new Error('offline') }), OLD)
console.log('eventMerge tests passed')
