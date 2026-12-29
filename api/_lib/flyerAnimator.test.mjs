// Unit tests for api/_lib/flyerAnimator.js + /api/social/(animate-flyer|animate-status|set-flyer-animation).
import assert from 'node:assert/strict'
import {
  validateAnimateInput,
  validateStatusInput,
  validateVideoUrl,
  checkAnimateLimit,
  resetAnimateLimits,
  startFlyerAnimation,
  pollFlyerAnimation,
} from './flyerAnimator.js'
import handler from '../social/[action].js'

const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '00000000-0000-4000-a000-000000000099'
const R2_MP4 = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/u/00000000-0000-4000-a000-000000000099/animations-test.mp4'

// 1. Input validation
assert.equal(validateAnimateInput(null).ok, false)
assert.equal(validateAnimateInput({ flyer_url: 'not-a-url' }).ok, false)
assert.equal(validateAnimateInput({ flyer_url: 'https://a.com/x.jpg', event_id: 'bad' }).ok, false)
assert.equal(validateAnimateInput({ flyer_url: 'https://a.com/x.jpg', tier: 'nope' }).ok, false)
{
  const v = validateAnimateInput({ flyer_url: 'https://a.com/x.jpg' })
  assert.equal(v.ok, true)
  assert.equal(v.tier.id, 'pro_ai')
  assert.equal(v.tier.videoModel, 'grok-imagine-video')
  assert.equal(v.tier.resolution, '720p')
  assert.equal(v.tier.duration, 6)
}
assert.equal(validateStatusInput({ job_id: 'fc-abc123' }).ok, true)
assert.equal(validateStatusInput({ job_id: 'bad/id' }).ok, false)
assert.equal(validateVideoUrl(R2_MP4), R2_MP4)
assert.equal(validateVideoUrl('http://insecure.example/x.mp4'), null)

// 2. Rate limiting
resetAnimateLimits()
for (let i = 0; i < 6; i++) assert.equal(checkAnimateLimit('u1', 1000 + i).ok, true)
assert.equal(checkAnimateLimit('u1', 2000).ok, false)
resetAnimateLimits()

// 3. startFlyerAnimation & pollFlyerAnimation
{
  let workerReq = null
  const mockFetch = async (url, init) => {
    workerReq = { url, headers: init.headers, body: init.body ? JSON.parse(init.body) : null }
    if (url.endsWith('/animate')) {
      return Response.json({ status: 'pending', job_id: 'fc-999' })
    }
    if (url.includes('/status/fc-999')) {
      return Response.json({ status: 'completed', ok: true, video_url: R2_MP4, stage_used: 'stage1_ai_video', total_cost_usd: 0.43 })
    }
    return new Response('err', { status: 404 })
  }
  const s = await startFlyerAnimation(
    { flyerUrl: 'https://a.com/flyer.jpg', eventId: EVENT_ID, event: { title: 'AFRO Plus' }, tier: 'pro_ai' },
    { workerUrl: 'https://modal.example', webhookSecret: 'sec-123', fetchImpl: mockFetch },
  )
  assert.equal(s.status, 'pending')
  assert.equal(s.job_id, 'fc-999')
  assert.equal(workerReq.headers.Authorization, 'Bearer sec-123')
  assert.equal(workerReq.body.video_model, 'grok-imagine-video')
  assert.equal(workerReq.body.video_duration, 6)
  assert.equal(workerReq.body.video_resolution, '720p')
  assert.equal(workerReq.body.async_job, true)

  const p = await pollFlyerAnimation(
    { jobId: 'fc-999', tier: 'pro_ai' },
    { workerUrl: 'https://modal.example', webhookSecret: 'sec-123', fetchImpl: mockFetch },
  )
  assert.equal(p.status, 'completed')
  assert.equal(p.video_url, R2_MP4)
  assert.equal(p.stage_used, 'stage1_ai_video')
}

// 4. End-to-end /api/social/[action] routes: animate-flyer, animate-status, set-flyer-animation
{
  let dbRow = { id: EVENT_ID, flyer_url: 'https://a.com/flyer.jpg', flyer_media_type: 'image', flyer_media_url: null, primary_extracted: { title: 'AFRO Plus' } }
  const patches = []
  const mockFetch = async (url, init = {}) => {
    const u = new URL(url)
    const auth = (init.headers?.Authorization || '').replace(/^Bearer /, '')
    if (u.pathname === '/auth/v1/user') {
      return auth === 'creator-jwt' ? Response.json({ id: USER_ID }) : new Response('{}', { status: 401 })
    }
    if (u.pathname === '/rest/v1/rpc/he_can_create' || u.pathname === '/rest/v1/rpc/he_can_manage') {
      return Response.json(true)
    }
    if (u.pathname === '/rest/v1/events' && (!init.method || init.method === 'GET')) {
      return Response.json([dbRow])
    }
    if (u.pathname === '/rest/v1/events' && init.method === 'PATCH') {
      const patch = JSON.parse(init.body)
      patches.push(patch)
      dbRow = { ...dbRow, ...patch }
      return new Response(null, { status: 204 })
    }
    return new Response('unexpected ' + url, { status: 404 })
  }

  function makeReq(action, body) {
    return {
      method: 'POST',
      query: { action },
      headers: { authorization: 'Bearer creator-jwt', 'content-type': 'application/json' },
      body,
    }
  }
  function makeRes() {
    let json = null
    return {
      statusCode: 200,
      setHeader() { return this },
      end(str) { json = str ? JSON.parse(str) : null },
      get out() { return { status: this.statusCode, json } },
    }
  }

  const baseCtx = {
    env: { SUPABASE_SERVICE_ROLE_KEY: 'svc-key', ANIMATOR_WORKER_URL: 'https://modal.example', ANIMATOR_WEBHOOK_SECRET: 'sec' },
    fetch: mockFetch,
    now: () => 10_000,
    log: () => {},
  }

  // 4a. animate-flyer returns pending job_id
  {
    const res = makeRes()
    await handler(makeReq('animate-flyer', { flyer_url: 'https://a.com/flyer.jpg', event_id: EVENT_ID }), res, {
      ...baseCtx,
      flyerAnimator: async () => ({ status: 'pending', job_id: 'fc-777', tier: 'pro_ai', duration: 6 }),
    })
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.status, 'pending')
    assert.equal(res.out.json.job_id, 'fc-777')
    assert.equal(patches.length, 0)
  }

  // 4b. animate-status completes with the preview only: the event flyer is not changed until approval
  const PREVIEW = R2_MP4.replace(/\.mp4$/, '-og.mp4')
  {
    const res = makeRes()
    await handler(makeReq('animate-status', { job_id: 'fc-777', event_id: EVENT_ID }), res, {
      ...baseCtx,
      flyerAnimatorPoll: async () => ({ status: 'completed', job_id: 'fc-777', video_url: PREVIEW, preview_url: PREVIEW, stage_used: 'stage1_ai_video', tier: 'pro_ai', duration: 6 }),
    })
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.status, 'completed')
    assert.equal(res.out.json.video_url, PREVIEW)
    assert.equal(res.out.json.flyer_media_type, undefined)
    assert.equal(patches.length, 0)
    assert.equal(dbRow.flyer_media_type, 'image')
  }

  // 4b2. a preview cannot be saved as the flyer through set-flyer-animation
  {
    const res = makeRes()
    await handler(makeReq('set-flyer-animation', { event_id: EVENT_ID, enabled: true, video_url: PREVIEW }), res, baseCtx)
    assert.equal(res.out.status, 400)
    assert.equal(dbRow.flyer_media_type, 'image')
  }

  // 4b3. failed approval keeps the event unchanged
  {
    const res = makeRes()
    await handler(makeReq('approve-flyer-animation', { preview_url: PREVIEW, event_id: EVENT_ID }), res, {
      ...baseCtx,
      animationApprover: async () => ({ ok: false, status: 'master_missing' }),
    })
    assert.equal(res.out.status, 502)
    assert.equal(dbRow.flyer_media_type, 'image')
  }

  // 4b4. approval saves the full-size video as the flyer
  {
    const res = makeRes()
    await handler(makeReq('approve-flyer-animation', { preview_url: PREVIEW, event_id: EVENT_ID }), res, {
      ...baseCtx,
      animationApprover: async ({ previewKey }) => {
        assert.ok(previewKey.endsWith('-og.mp4'))
        return { ok: true, status: 'created', video_url: R2_MP4, preview_url: PREVIEW }
      },
    })
    if (res.out.status !== 200) console.log('approve response', res.out)
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.video_url, R2_MP4)
    assert.equal(dbRow.flyer_media_type, 'video')
    assert.equal(dbRow.flyer_media_url, R2_MP4)
  }

  // 4c. set-flyer-animation toggles OFF (restores static image, keeps cached video_url)
  {
    const res = makeRes()
    await handler(makeReq('set-flyer-animation', { event_id: EVENT_ID, enabled: false }), res, baseCtx)
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.flyer_media_type, 'image')
    assert.equal(res.out.json.flyer_media_url, null)
    assert.equal(dbRow.primary_extracted.flyer_animation.enabled, false)
    assert.equal(dbRow.primary_extracted.flyer_animation.video_url, R2_MP4)
  }

  // 4d. set-flyer-animation toggles back ON without re-rendering (reuses cached video_url)
  {
    const res = makeRes()
    await handler(makeReq('set-flyer-animation', { event_id: EVENT_ID, enabled: true }), res, baseCtx)
    assert.equal(res.out.status, 200)
    assert.equal(res.out.json.flyer_media_type, 'video')
    assert.equal(res.out.json.flyer_media_url, R2_MP4)
  }
}

console.log('flyerAnimator tests passed')
