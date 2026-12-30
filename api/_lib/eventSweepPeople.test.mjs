import assert from 'node:assert/strict'
import {
  matchExistingPerson, linkExistingPeople, handleSweepSubmit, handleSweepAdmin,
} from './eventSweep.js'

const trigga = {
  id: '4eebe633-2158-5e44-a693-e3dcc20b8a53', name: 'DJ Trigga',
  aliases: ['Trigga Half Krazy', 'Half Krazy'], ig_handle: 'triggahalfkrazy',
  socials: { instagram: 'triggahalfkrazy' }, roles: ['entertainer'], verified: true,
  handle: 'dj-trigga', created_at: '2026-12-04T01:14:46Z',
}
const ringo = {
  id: 'ringo', name: 'DJ Ringo', aliases: [], ig_handle: 'djringochicago',
  roles: ['entertainer'], created_at: '2026-12-01T00:00:00Z',
}
const promoter = { id: 'promo', name: 'Club Tane', aliases: ['Táné Promotions'], roles: ['promoter'] }
const socialOnly = { id: 'social', name: 'Another Act', aliases: null, socials: { instagram: '@Another_Act' } }
const people = [trigga, ringo, promoter, socialOnly]

const id = p => matchExistingPerson(p, people)?.id || null
assert.equal(id({ name: 'DJ Trigga', role: 'entertainer' }), trigga.id, 'same name')
for (const name of ['Trigga', 'DJ TRIGGA!', 'D.J. Trigga', 'DJ-Trigga', '@DJTRIGGA', 'DJTrigga']) {
  assert.equal(id({ name, role: 'entertainer' }), trigga.id, name)
}
assert.equal(id({ name: 'DJRINGO', role: 'entertainer' }), ringo.id)
assert.equal(matchExistingPerson({ name: 'DJRINGO' }, [{ id: 'r', name: 'Ringo' }])?.id, 'r')
assert.equal(id({ name: 'half-krazy', role: 'entertainer' }), trigga.id, 'alias')
assert.equal(id({ name: 'Trigga Halfkrazy' }), trigga.id, 'spacing folded')
assert.equal(id({ name: 'TANE PROMOTIONS', role: 'promoter' }), promoter.id, 'accented alias')
assert.equal(id({ name: 'DJ Ringo', instagram: '@TriggaHalfKrazy' }), trigga.id, 'Instagram wins over name')
assert.equal(id({ name: 'Unknown Name', instagram: 'another_act' }), socialOnly.id, 'Instagram stored in socials')
assert.equal(id({ name: 'DJ Trigga', instagram: 'some_other_account' }), trigga.id, 'unmatched Instagram falls back to name')
assert.equal(id({ name: 'DJ Trigga', role: 'promoter' }), trigga.id, 'same person in another role')
assert.equal(id({ name: 'DJ Somebody Else' }), null)
assert.equal(id({ name: 'DJ' }), null, 'bare prefix is not a match')
assert.equal(matchExistingPerson({ name: '!!!' }, [{ id: 'x', name: '' }]), null)

const duplicate = { id: 'dup', name: 'DJ Trigga', aliases: [], verified: false, created_at: '2026-11-01T00:00:00Z' }
assert.equal(matchExistingPerson({ name: 'Trigga' }, [duplicate, trigga]).id, trigga.id, 'existing duplicates still resolve')
assert.deepEqual(linkExistingPeople([{ name: 'New Artist', role: 'entertainer' }], people),
  [{ name: 'New Artist', role: 'entertainer' }], 'no match leaves creation to publish_event')

function mockRes() {
  return {
    status: 0, body: null,
    set statusCode(v) { this.status = v },
    setHeader() {},
    end(s) { this.body = s ? JSON.parse(s) : null },
  }
}

const queueId = '11111111-2222-4333-8444-555555555555'
async function run({ mode = 'sweep', failPeople = false, stored = people } = {}) {
  const state = { published: null, uploads: 0, peoplePages: 0, queuePatches: 0 }
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url)
    const json = (v, status = 200) => new Response(JSON.stringify(v), { status })
    if (u.pathname === '/auth/v1/user') return json({ id: '1b9fe066-15b8-4239-b19c-ec5830b97ba6' })
    if (u.pathname.endsWith('/rpc/he_is_admin')) return json(true)
    if (u.pathname === '/rest/v1/people') {
      state.peoplePages++
      if (failPeople) return json({ error: 'unavailable' }, 500)
      const offset = Number(u.searchParams.get('offset') || 0)
      const limit = Number(u.searchParams.get('limit') || 500)
      return json(stored.slice(offset, offset + limit))
    }
    if (u.pathname.endsWith('/rpc/publish_event')) {
      state.published = JSON.parse(init.body)
      return json({ event_id: 'ev-1' })
    }
    if (u.pathname === '/rest/v1/event_review_queue') {
      if (init.method === 'PATCH') { state.queuePatches++; return json([]) }
      return json([{
        id: queueId, title: 'Queued Night', event_date: '2027-01-02', venue_name: 'Bassline',
        payload: { djs: [{ name: 'TRIGGA', role: 'entertainer' }], promoters: [] },
      }])
    }
    return json([])
  }
  const res = mockRes()
  if (mode === 'admin') {
    await handleSweepAdmin(
      { method: 'POST', headers: {}, body: { action: 'publish_queue', id: queueId } },
      res, { bearerToken: 'admin-token', serviceKey: 'srv', fetchImpl },
    )
  } else {
    const backfill = mode === 'backfill'
    await handleSweepSubmit({
      method: 'POST', headers: { authorization: 'Bearer secret123' },
      body: {
        title: 'World Music Night', date: backfill ? '2026-10-10' : '2027-01-02', backfill,
        venue_name: 'Bassline', city: 'Chicago', state: 'IL',
        djs: ['DJ Trigga', { name: 'Different Billboard Name', instagram: 'djringochicago' }, 'DJ Brand New'],
        promoters: ['Club Tane'],
        flyer_base64: 'data:image/jpeg;base64,' + Buffer.from('fakejpg').toString('base64'),
        confidence: { title_confirmed: true, date_confirmed: true, venue_confirmed: true },
      },
    }, res, {
      bearerToken: 'secret123', serviceKey: 'srv', env: { IG_DISCOVERY_SECRET: 'secret123' },
      fetchImpl, today: '2026-12-29',
      r2: { async put() { state.uploads++ }, publicUrl() { return 'https://example.com/flyer.jpg' } },
    })
  }
  return { res, state }
}

for (const mode of ['sweep', 'backfill']) {
  const { res, state } = await run({ mode })
  assert.equal(res.body.status, 'published', JSON.stringify(res.body))
  assert.deepEqual(state.published.p_people.map(p => [p.role, p.person_id || null]), [
    ['entertainer', trigga.id],
    ['entertainer', ringo.id],
    ['entertainer', null],
    ['promoter', promoter.id],
  ], mode)

  const failed = await run({ mode, failPeople: true })
  assert.equal(failed.res.status, 503)
  assert.equal(failed.state.published, null)
  assert.equal(failed.state.uploads, 0)
}

{
  const many = Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, name: 'Performer ' + i }))
  const { res, state } = await run({ stored: [...many, trigga] })
  assert.equal(res.body.status, 'published', JSON.stringify(res.body))
  assert.equal(state.peoplePages, 2)
  assert.equal(state.published.p_people[0].person_id, trigga.id, 'matches people beyond the first page')
}

{
  const { res, state } = await run({ mode: 'admin' })
  assert.equal(res.body.ok, true, JSON.stringify(res.body))
  assert.equal(state.published.p_people[0].person_id, trigga.id)
  const failed = await run({ mode: 'admin', failPeople: true })
  assert.equal(failed.res.status, 503)
  assert.equal(failed.state.published, null)
  assert.equal(failed.state.queuePatches, 0)
}
console.log('eventSweep people matching tests passed')
