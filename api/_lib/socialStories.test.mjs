import assert from 'node:assert/strict'
import { placementOf, withPlacement, keepReserved, storySummary, publishStories, slideKey, storiesPending } from './socialStories.js'
import handler from '../social/[action].js'

let passed = 0
const ok = (name) => { passed++; console.log('ok', name) }

assert.equal(placementOf({}), 'feed')
assert.equal(placementOf(null), 'feed')
assert.equal(placementOf({ _he_placement: 'stories' }), 'stories')
assert.equal(placementOf({ _he_placement: 'weird' }), 'feed')
assert.deepEqual(withPlacement({ a: 1 }, 'both'), { a: 1, _he_placement: 'both' })
assert.deepEqual(withPlacement({ a: 1, _he_placement: 'both' }, 'feed'), { a: 1 })
assert.deepEqual(keepReserved({ _he_placement: 'both', _he_stories: { x: 1 } }, { venue_ids: [] }), { venue_ids: [], _he_placement: 'both', _he_stories: { x: 1 } })
ok('placement defaults to feed and reserved keys survive a filter rewrite')

function memStore(sets) {
  let clock = 0
  return {
    sets,
    async getSet(id) { const s = sets.get(id); return s ? structuredClone(s) : null },
    async casFilter(id, expected, filter) {
      const s = sets.get(id)
      if (!s || s.updated_at !== expected) return null
      s.filter = structuredClone(filter); s.updated_at = `u${++clock}`
      return structuredClone(s)
    },
    async cards(id) { return structuredClone(sets.get(id)?.cards || []) },
    async setsWithStories() { return [...sets.values()].map(s => structuredClone(s)) },
  }
}

function fakeGraph({ calls }) {
  let n = 0
  const fail = new Set()
  return {
    fail,
    async igQuota() { return {} },
    async waitForContainer() { return 'FINISHED' },
    async call(method, path, params) {
      calls.push({ method, path, params })
      n++
      if (method === 'POST' && path.endsWith('/media_publish') && fail.has(params.creation_id)) throw Object.assign(new Error('publish refused'), { code: 'meta_error' })
      if (method === 'POST' && path.endsWith('/photo_stories') && fail.has(params.photo_id)) throw Object.assign(new Error('story refused'), { code: 'meta_error' })
      if (method === 'GET') return { permalink: `https://instagram.test/stories/${path}` }
      return { id: `id${n}`, post_id: path.endsWith('/photo_stories') ? `story${n}` : undefined }
    },
  }
}

const SET = 'set-1'
const cards = [1, 2, 3].map(i => ({ id: `ev${i}`, flyer_url: `https://x/${i}.jpg`, flyer_hash: `h${i}` }))
const urls = cards.map((_, i) => `https://cdn.test/story-${i}.jpg`)

{
  const store = memStore(new Map([[SET, { id: SET, status: 'posted', filter: {}, updated_at: 'u0', cards }]]))
  const calls = []
  const g = fakeGraph({ calls })
  const targets = [{ account_id: 'IG1', label: '@he' }]
  const r = await publishStories({ setId: SET, platform: 'instagram', targets, cards, storyUrls: urls, store, graphFor: async () => g })
  assert.equal(r.status, 'posted')
  const creates = calls.filter(c => c.method === 'POST' && c.path === 'IG1/media')
  assert.equal(creates.length, 3)
  assert.ok(creates.every(c => c.params.media_type === 'STORIES' && !('caption' in c.params)))
  assert.deepEqual(creates.map(c => c.params.image_url), urls, 'slides go out in slide order')
  assert.equal(calls.filter(c => c.path === 'IG1/media_publish').length, 3)
  const slides = store.sets.get(SET).filter._he_stories.instagram.accounts.IG1.slides
  assert.deepEqual(slides.map(s => s.status), ['posted', 'posted', 'posted'])
  assert.equal(slides[0].key, slideKey(SET, 'instagram', 'IG1', 0, 'ev1'))
  ok('instagram stories: one STORIES container + publish per slide, in order, no caption')

  const before = calls.length
  const again = await publishStories({ setId: SET, platform: 'instagram', targets, cards, storyUrls: urls, store, graphFor: async () => g })
  assert.equal(again.status, 'posted')
  assert.equal(calls.length, before, 'already posted stories are not posted again')
  ok('instagram stories: rerun does not double-post')
}

{
  const store = memStore(new Map([[SET, { id: SET, status: 'posted', filter: {}, updated_at: 'u0', cards }]]))
  const calls = []
  const g = fakeGraph({ calls })
  const targets = [{ account_id: 'PG1', label: 'Page' }]
  const orig = g.call
  const uploaded = []
  g.call = async (m, p, params) => {
    const r = await orig(m, p, params)
    if (m === 'POST' && p.endsWith('/photos')) { uploaded.push(r.id); if (uploaded.length === 2) g.fail.add(r.id) }
    return r
  }
  const r1 = await publishStories({ setId: SET, platform: 'facebook', targets, cards, storyUrls: urls, store, graphFor: async () => g })
  assert.equal(r1.status, 'failed')
  let slides = store.sets.get(SET).filter._he_stories.facebook.accounts.PG1.slides
  assert.deepEqual(slides.map(s => s.status), ['posted', 'failed', 'posted'])
  assert.equal(calls.filter(c => c.path === 'PG1/photo_stories').length, 3)
  assert.ok(calls.filter(c => c.path === 'PG1/photos').every(c => c.params.published === false))
  ok('facebook stories: unpublished photo then photo_stories; one failed slide does not stop the rest')

  g.fail.clear()
  const r2 = await publishStories({ setId: SET, platform: 'facebook', targets, cards, storyUrls: urls, store, graphFor: async () => g })
  assert.equal(r2.status, 'posted')
  assert.equal(calls.filter(c => c.path === 'PG1/photo_stories').length, 4, 'retry posts only the failed slide')
  slides = store.sets.get(SET).filter._he_stories.facebook.accounts.PG1.slides
  assert.deepEqual(slides.map(s => s.status), ['posted', 'posted', 'posted'])
  assert.equal(storySummary(store.sets.get(SET).filter)[0].posted, 3)
  ok('facebook stories: retry posts only the slide that failed')
}

{
  const k = (i, ev) => slideKey(SET, 'instagram', 'IG1', i, ev)
  const store = memStore(new Map([[SET, { id: SET, status: 'posted', updated_at: 'u0', cards, filter: { _he_stories: { instagram: { status: 'posting', started_at: 'x', accounts: { IG1: { status: 'posting', claimed_at: '2020-01-01T00:00:00Z', slides: [
    { index: 0, event_id: 'ev1', key: k(0, 'ev1'), status: 'posted', external_id: 'a' },
    { index: 1, event_id: 'ev2', key: k(1, 'ev2'), status: 'posting', publishing: true, container_id: 'c2' },
    { index: 2, event_id: 'ev3', key: k(2, 'ev3'), status: 'scheduled' },
  ] } } } } } }]]))
  const calls = []
  const g = fakeGraph({ calls })
  await publishStories({ setId: SET, platform: 'instagram', targets: [{ account_id: 'IG1' }], cards, storyUrls: urls, store, graphFor: async () => g })
  const slides = store.sets.get(SET).filter._he_stories.instagram.accounts.IG1.slides
  assert.equal(slides[1].status, 'failed')
  assert.match(slides[1].error, /^interrupted/)
  assert.equal(slides[2].status, 'posted')
  assert.equal(calls.filter(c => c.path === 'IG1/media_publish').length, 1, 'only the untouched slide is published')
  ok('a slide interrupted mid-publish is not posted again automatically')
}

{
  const store = memStore(new Map([[SET, { id: SET, status: 'posted', filter: {}, updated_at: 'u0', cards }]]))
  const calls = []
  const g = fakeGraph({ calls })
  let t = 0
  await publishStories({ setId: SET, platform: 'instagram', targets: [{ account_id: 'IG1' }], cards, storyUrls: urls, store, graphFor: async () => g, now: () => (t += 6000), deadline: 20000 })
  const slides = store.sets.get(SET).filter._he_stories.instagram.accounts.IG1.slides
  assert.ok(slides.some(s => s.status === 'scheduled'), 'unfinished slides stay scheduled')
  assert.ok(storiesPending(store.sets.get(SET).filter))
  ok('out of time leaves the remaining slides scheduled for the next run')
}

const TOKEN = 'EAAmetatoken1234567890abcdefghijk'
const SVC = 'service-role-secret-key-xyz'
const ADMIN = 'admin-jwt'
const ADMIN_ID = '00000000-0000-4000-a000-000000000013'
const SID = '9aec4d99-aa43-413c-bc96-dd018f37f107'
const EV = (i) => `eeeeeeee-0000-4000-8000-00000000000${i}`
const evCards = () => [1, 2, 3].map(i => ({ id: EV(i), title: `E${i}`, flyer_url: `https://cdn.test/${i}.jpg`, flyer_hash: `h${i}` }))

function world({ placement = null, status = 'posted' } = {}) {
  const db = {
    set: { id: SID, kind: 'roundup', name: 'NYE', status, approved_at: '2026-12-31T14:00:00Z', platforms: ['facebook', 'instagram'], updated_at: '2026-12-31T14:53:00Z',
      filter: { venue_ids: [], ...(placement ? { _he_placement: placement } : {}) } },
    posts: [
      { id: 'p-fb', set_id: SID, platform: 'facebook', kind: 'album', status: status === 'posted' ? 'posted' : 'scheduled' },
      { id: 'p-ig', set_id: SID, platform: 'instagram', kind: 'carousel', status: status === 'posted' ? 'posted' : 'scheduled' },
    ],
  }
  const calls = { rpc: [], graph: [] }
  const flags = {}
  let n = 0
  const fetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.hostname === 'graph.facebook.com') {
      const body = init.body ? JSON.parse(init.body) : Object.fromEntries(u.searchParams)
      calls.graph.push({ method: init.method || 'GET', path: u.pathname, body })
      n++
      if (u.pathname.endsWith('/content_publishing_limit')) return Response.json({ data: [{ quota_usage: 0, config: { quota_total: 50 } }] })
      if ((init.method || 'GET') === 'GET' && String(u.searchParams.get('fields')).includes('status_code')) return Response.json({ status_code: 'FINISHED' })
      if ((init.method || 'GET') === 'GET') return Response.json({ id: 'x', permalink: 'https://instagram.test/s', permalink_url: 'https://facebook.test/p' })
      if (u.pathname.endsWith('/photos')) return Response.json({ id: `photo${n}`, post_id: `fbpost${n}` })
      if (u.pathname.endsWith('/photo_stories')) return flags.failFbStories ? Response.json({ error: { message: 'story refused', code: 100 } }, { status: 400 }) : Response.json({ success: true, post_id: `fbstory${n}` })
      return Response.json({ id: `g${n}` })
    }
    if (u.pathname === '/auth/v1/user') return auth === ADMIN ? Response.json({ id: ADMIN_ID }) : new Response('{}', { status: 401 })
    if (u.pathname === '/rest/v1/social_sets') {
      if (init.method === 'PATCH') {
        const want = decodeURIComponent((u.searchParams.get('updated_at') || '').replace(/^eq\./, ''))
        if (want !== db.set.updated_at) return Response.json([])
        const body = JSON.parse(init.body)
        db.set.filter = body.filter; db.set.updated_at = body.updated_at
        return Response.json([db.set])
      }
      return Response.json([db.set])
    }
    if (u.pathname === '/rest/v1/social_set_items') return Response.json([1, 2, 3].map(i => ({ event_id: EV(i), sort_order: i })))
    if (u.pathname === '/rest/v1/events') {
      const ids = (u.searchParams.get('id') || '').replace(/^in\.\(|\)$/g, '').split(',').filter(Boolean)
      return Response.json(ids.map(id => ({ id, flyer_url: `https://cdn.test/${id}.jpg`, flyer_hash: id.slice(-1), flyer_media_type: 'image', flyer_media_url: null })))
    }
    if (u.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = u.pathname.split('/').pop(); const body = JSON.parse(init.body || '{}')
      calls.rpc.push({ fn, body })
      if (fn === 'he_is_admin') return Response.json(auth === ADMIN)
      if (fn === 'social_post_targets_for') return Response.json([])
      if (fn === 'social_post_status') return Response.json({ set_id: SID, set_status: db.set.status, posts: db.posts })
      if (fn === 'social_post_begin') {
        if (db.set.status === 'posted') return Response.json({ message: 'conflict: this set was already posted' }, { status: 409 })
        db.posts.forEach(p => { p.status = 'posting' })
        return Response.json({ set: db.set, posts: db.posts, events: evCards() })
      }
      if (fn === 'social_post_finish') {
        const p = db.posts.find(x => x.id === body.p_id)
        if (p) { p.status = body.p_ok ? 'posted' : body.p_requeue ? 'scheduled' : 'failed'; p.error = body.p_error }
        if (db.posts.every(x => x.status === 'posted')) db.set.status = 'posted'
        return Response.json({ post: p, set_status: db.set.status })
      }
      if (fn === 'social_posts_mark_stuck') return Response.json(0)
      if (fn === 'social_roundup_ensure') return Response.json({ roundup: 'exists' })
      if (fn === 'social_posts_claim_due') {
        db.posts.forEach(p => { p.status = 'posting' })
        return Response.json(db.posts.map(p => ({ post: { ...p }, set: db.set, events: evCards() })))
      }
      if (fn === 'social_notify_claim') return Response.json([])
      return Response.json({ message: `no rpc ${fn}` }, { status: 404 })
    }
    return new Response('{}', { status: 404 })
  }
  const env = { SUPABASE_SERVICE_ROLE_KEY: SVC, CRON_SECRET: 'cron', META_PAGE_ID: 'PAGE', META_IG_BUSINESS_ID: 'IG', META_SYSTEM_USER_TOKEN: TOKEN, META_APP_ID: '1', META_APP_SECRET: 's' }
  const r2 = { async head() { return true }, publicUrl(k) { return `https://cdn.test/${k}` }, async put() {} }
  async function call(action, { method = 'POST', body, query = '', auth = ADMIN } = {}) {
    const chunks = []
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v }, write(c) { chunks.push(c) }, end(c) { if (c) chunks.push(c) } }
    const req = { method, query: { action }, url: `/api/social/${action}${query}`, headers: { authorization: `Bearer ${auth}` }, body }
    await handler(req, res, { env, fetch, r2, log: () => {} })
    let payload = null
    try { payload = JSON.parse(chunks.map(String).join('')) } catch { payload = chunks.join('') }
    return { status: res.statusCode, body: payload }
  }
  return { db, calls, call, flags }
}

const posts = (w, suffix) => w.calls.graph.filter(c => c.method === 'POST' && c.path.endsWith(suffix))
const feedPublished = (w) => posts(w, '/PAGE/feed').length + w.calls.graph.filter(c => c.method === 'POST' && c.body?.published === true).length
const igStories = (w) => w.calls.graph.filter(c => c.method === 'POST' && c.path.endsWith('/IG/media') && c.body?.media_type === 'STORIES').length

{
  const w = world()
  const r = await w.call('placement', { body: { set_id: SID, placement: 'both' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(w.db.set.filter._he_placement, 'both')
  assert.equal((await w.call('placement', { body: { set_id: SID, placement: 'reels' } })).status, 400)
  assert.equal((await w.call('placement', { method: 'GET', query: `?set_id=${SID}` })).body.placement, 'both')
  assert.equal((await w.call('placement', { body: { set_id: SID, placement: 'feed' }, auth: 'nope' })).status, 401)
  ok('placement endpoint saves feed/stories/both and rejects anything else')
}

{
  const w = world({ status: 'posted' })
  const r = await w.call('stories', { body: { set_id: SID } })
  console.log(JSON.stringify(r.body).slice(0,1500)); console.log(JSON.stringify(w.calls.graph).slice(0,3000))
  assert.ok(!w.calls.rpc.some(c => c.fn === 'social_post_begin'), 'stories action never calls social_post_begin')
  assert.ok(!w.calls.rpc.some(c => c.fn === 'social_post_finish'), 'stories action never changes feed rows')
  assert.deepEqual(w.db.posts.map(p => p.status), ['posted', 'posted'])
  assert.equal(igStories(w), 3)
  assert.equal(posts(w, '/PAGE/photo_stories').length, 3)
  assert.equal(feedPublished(w), 0)
  assert.deepEqual(r.body.stories.map(s => [s.platform, s.status, s.posted]), [['facebook', 'posted', 3], ['instagram', 'posted', 3]])
  ok('posted set: Post as stories posts 3 FB + 3 IG stories and never reposts the feed')

  const before = w.calls.graph.filter(c => c.method === 'POST').length
  assert.equal((await w.call('stories', { body: { set_id: SID } })).status, 200)
  assert.equal(w.calls.graph.filter(c => c.method === 'POST').length, before, 'second stories run posts nothing')
  ok('posted set: repeating Post as stories does not double-post')
}

{
  const w = world({ status: 'draft', placement: 'stories' })
  const r = await w.call('post', { body: { set_id: SID } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(feedPublished(w), 0)
  assert.equal(posts(w, '/PAGE/photo_stories').length, 3)
  assert.equal(igStories(w), 3)
  assert.equal(r.body.placement, 'stories')
  ok('placement stories: post now publishes stories and no feed post')
}

{
  const w = world({ status: 'draft' })
  const r = await w.call('post', { body: { set_id: SID } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(posts(w, '/PAGE/photo_stories').length, 0)
  assert.equal(igStories(w), 0)
  assert.ok(feedPublished(w) > 0, 'feed still posts')
  ok('placement feed (default): feed posts as before, no stories')
}

{
  const w = world({ status: 'draft', placement: 'both' })
  const r = await w.call('post', { body: { set_id: SID } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(feedPublished(w) > 0, 'feed posts')
  assert.equal(posts(w, '/PAGE/photo_stories').length, 3)
  assert.equal(r.body.stories.length, 2)
  ok('placement both: feed posts and stories post')
}

{
  const w = world({ status: 'scheduled', placement: 'stories' })
  const r = await w.call('tick', { method: 'GET', auth: 'cron' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(feedPublished(w), 0)
  assert.equal(posts(w, '/PAGE/photo_stories').length, 3)
  ok('scheduled publisher honours stories-only placement')
}

{
  // Both: every Facebook story fails. The feed posts stay posted, and Instagram stories still go out.
  const w = world({ status: 'draft', placement: 'both' })
  w.flags.failFbStories = true
  const r = await w.call('post', { body: { set_id: SID } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(feedPublished(w) > 0, 'feed posts')
  assert.deepEqual(w.db.posts.map(p => p.status), ['posted', 'posted'], 'feed rows stay posted')
  const fb = r.body.stories.find(s => s.platform === 'facebook')
  const ig = r.body.stories.find(s => s.platform === 'instagram')
  assert.equal(fb.status, 'failed')
  assert.equal(ig.status, 'posted')
  assert.equal(igStories(w), 3)
  const st = await w.call('status', { method: 'GET', query: `?set_id=${SID}` })
  assert.equal(st.body.placement, 'both')
  assert.equal(st.body.stories.find(s => s.platform === 'facebook').status, 'failed')
  ok('both: a story failure does not undo the feed posts, and is shown in status')
}

console.log(`social stories: ${passed} passed`)
