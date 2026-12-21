// Unit tests for 1-tap Pro AI flyer animation config & client helpers.
import assert from 'node:assert/strict'
import {
  ANIMATION_TIERS,
  DEFAULT_ANIMATION_TIER,
  DEFAULT_ANIMATION_DURATION,
  visibleAnimationTiers,
  resolveAnimationTier,
  flyerAnimationOf,
  isFlyerAnimated,
  withFlyerAnimation,
  requestFlyerAnimation,
  saveEventFlyerAnimation,
} from './flyerAnimation.js'

// 1. Three tiers in config, first two hidden, default is 6s Pro AI (grok-imagine-video 720p).
assert.deepEqual(Object.keys(ANIMATION_TIERS).sort(), ['effects_only', 'pro_ai', 'standard_ai'])
assert.equal(DEFAULT_ANIMATION_TIER, 'pro_ai')
assert.equal(DEFAULT_ANIMATION_DURATION, 6)
assert.equal(ANIMATION_TIERS.effects_only.visible, false)
assert.equal(ANIMATION_TIERS.standard_ai.visible, false)
assert.equal(ANIMATION_TIERS.pro_ai.visible, true)
assert.equal(ANIMATION_TIERS.pro_ai.videoModel, 'grok-imagine-video')
assert.equal(ANIMATION_TIERS.pro_ai.resolution, '720p')
assert.equal(ANIMATION_TIERS.pro_ai.duration, 6)
assert.equal(ANIMATION_TIERS.standard_ai.videoModel, 'grok-imagine-video-1.5-lite')

const visible = visibleAnimationTiers()
assert.equal(visible.length, 1)
assert.equal(visible[0].id, 'pro_ai')

assert.equal(resolveAnimationTier().id, 'pro_ai')
assert.equal(resolveAnimationTier('standard_ai').videoModel, 'grok-imagine-video-1.5-lite')
assert.equal(resolveAnimationTier('effects_only').mode, 'agent-only')
assert.throws(() => resolveAnimationTier('bogus'), /Unknown animation tier/)

// 2. withFlyerAnimation / flyerAnimationOf / isFlyerAnimated
const videoUrl = 'https://pub-4b2a3cfdba984ff6a8a5ff0f22860593.r2.dev/animations/ev1.mp4'
const ext = withFlyerAnimation({ title: 'AFRO Plus', motion_plan: { version: 1 } }, {
  enabled: true,
  tier: 'pro_ai',
  duration: 6,
  video_url: videoUrl,
  stage_used: 'stage1_ai_video',
})
assert.equal('motion_plan' in ext, false, 'legacy motion_plan cleared when Pro AI animation is attached')
assert.equal(ext.flyer_animation.enabled, true)
assert.equal(ext.flyer_animation.video_url, videoUrl)
assert.equal(ext.flyer_animation.stage_used, 'stage1_ai_video')

const evActive = { flyer_url: 'https://example.com/a.jpg', flyer_media_type: 'video', flyer_media_url: videoUrl, primary_extracted: ext }
assert.equal(isFlyerAnimated(evActive), true)
assert.equal(flyerAnimationOf(evActive).enabled, true)
assert.equal(flyerAnimationOf(evActive).video_url, videoUrl)

const extOff = withFlyerAnimation(ext, { enabled: false, tier: 'pro_ai', video_url: videoUrl })
const evOff = { flyer_url: 'https://example.com/a.jpg', flyer_media_type: 'image', flyer_media_url: null, primary_extracted: extOff }
assert.equal(isFlyerAnimated(evOff), false)
assert.equal(flyerAnimationOf(evOff).enabled, false)
assert.equal(flyerAnimationOf(evOff).video_url, videoUrl, 'cached video_url preserved when toggled off')

// 3. requestFlyerAnimation: async job polling (pending -> pending -> completed)
{
  const calls = []
  let polls = 0
  const mockFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) })
    if (url === '/api/social/animate-flyer') {
      return Response.json({ ok: true, status: 'pending', job_id: 'fc-12345', tier: 'pro_ai' })
    }
    if (url === '/api/social/animate-status') {
      polls += 1
      if (polls < 2) return Response.json({ ok: true, status: 'pending', job_id: 'fc-12345' })
      return Response.json({ ok: true, status: 'completed', video_url: videoUrl, stage_used: 'stage1_ai_video', tier: 'pro_ai', duration: 6 })
    }
    return new Response('not found', { status: 404 })
  }
  const statuses = []
  const res = await requestFlyerAnimation(
    { flyerUrl: 'https://example.com/flyer.jpg', accessToken: 'tok', onStatus: s => statuses.push(s), pollIntervalMs: 1 },
    mockFetch,
    async () => {},
  )
  assert.equal(res.video_url, videoUrl)
  assert.equal(res.tier, 'pro_ai')
  assert.equal(res.duration, 6)
  assert.equal(polls, 2)
  assert.deepEqual(statuses, ['starting', 'rendering', 'completed'])
  assert.equal(calls[0].body.tier, 'pro_ai')
}

// 4. requestFlyerAnimation: immediate sync completion
{
  const mockFetch = async () => Response.json({ ok: true, status: 'completed', video_url: videoUrl, stage_used: 'stage2_agent_renderer' })
  const res = await requestFlyerAnimation({ flyerUrl: 'https://example.com/flyer.jpg' }, mockFetch, async () => {})
  assert.equal(res.video_url, videoUrl)
  assert.equal(res.stage_used, 'stage2_agent_renderer')
}

// 5. saveEventFlyerAnimation
{
  let sent = null
  const mockFetch = async (url, init) => {
    sent = { url, body: JSON.parse(init.body) }
    return Response.json({ ok: true, flyer_media_type: 'image', flyer_media_url: null })
  }
  const res = await saveEventFlyerAnimation({ eventId: '11111111-1111-4111-8111-111111111111', enabled: false, accessToken: 'tok' }, mockFetch)
  assert.equal(sent.url, '/api/social/set-flyer-animation')
  assert.equal(sent.body.enabled, false)
  assert.equal(res.flyer_media_type, 'image')
}

console.log('flyerAnimation tests passed')
