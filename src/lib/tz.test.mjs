import assert from 'node:assert/strict'
import { localToUtcIso, formInstants } from './tz.js'

assert.equal(localToUtcIso('2026-12-11', '22:00', 'America/Chicago'), '2026-12-12T04:00:00.000Z')
assert.equal(localToUtcIso('2026-12-11', '', 'America/Detroit'), null, 'no time: no instant')
assert.equal(localToUtcIso('2026-12-11', null, 'America/Detroit'), null)
assert.equal(localToUtcIso('2026-12-11', '  ', 'America/Detroit'), null)
assert.deepEqual(formInstants('2025-02-05', '', '', 'America/Detroit'), { startsAt: null, endsAt: null })
assert.deepEqual(formInstants('2025-02-05', null, '02:00', 'America/Detroit'), { startsAt: null, endsAt: null }, 'end without a start is still date-only')
const withTime = formInstants('2025-08-07', '21:00', '02:00', 'America/Detroit')
assert.equal(withTime.startsAt, '2025-08-08T01:00:00.000Z')
assert.ok(withTime.endsAt > withTime.startsAt)
console.log('tz tests passed')
