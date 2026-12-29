// 1-tap Pro AI flyer animation config & client helpers.
//
// Three tiers live in configuration so lower-cost tiers can be turned on later for paying users.
// Only `pro_ai` (6s grok-imagine-video @ 720p, with Stage 2 Python-agent fallback on the Modal worker)
// is exposed in the UI right now.
//
// Storage:
//   - Live video playback uses existing events columns: `flyer_media_type = 'video'`, `flyer_media_url = <R2 mp4 URL>`
//     (played natively by FlyerMotion on EventSlide, EventPage, and fullscreen MediaViewer — no DB migration needed).
//   - Metadata (tier, duration, stage_used, cached video_url when toggled off) is stored in
//     `events.primary_extracted.flyer_animation`.
import { eventMedia } from './flyerMedia.js'
import { isMotionEnabled } from './motionPlan.js'

export const DEFAULT_ANIMATION_TIER = 'pro_ai'
export const DEFAULT_ANIMATION_DURATION = 6

export const ANIMATION_TIERS = Object.freeze({
  effects_only: Object.freeze({
    id: 'effects_only',
    label: 'Effects Only',
    mode: 'agent-only',
    videoModel: null,
    resolution: '720p',
    duration: DEFAULT_ANIMATION_DURATION,
    visible: false,
    default: false,
  }),
  standard_ai: Object.freeze({
    id: 'standard_ai',
    label: 'Standard AI',
    mode: 'auto',
    videoModel: 'grok-imagine-video-1.5-lite',
    resolution: '720p',
    duration: DEFAULT_ANIMATION_DURATION,
    visible: false,
    default: false,
  }),
  pro_ai: Object.freeze({
    id: 'pro_ai',
    label: 'Pro AI',
    mode: 'auto',
    videoModel: 'grok-imagine-video',
    resolution: '720p',
    duration: DEFAULT_ANIMATION_DURATION,
    visible: true,
    default: true,
  }),
})

export const ANIMATION_TIER_IDS = Object.freeze(Object.keys(ANIMATION_TIERS))

/** Only tiers visible in the current 1-tap UI (hides effects_only & standard_ai for now). */
export function visibleAnimationTiers() {
  return Object.values(ANIMATION_TIERS).filter(t => t.visible)
}

/** Resolve a tier id (or null/undefined -> DEFAULT_ANIMATION_TIER). Throws on unknown tier. */
export function resolveAnimationTier(tierId) {
  const key = String(tierId || DEFAULT_ANIMATION_TIER).trim().toLowerCase()
  const tier = ANIMATION_TIERS[key]
  if (!tier) throw new Error(`Unknown animation tier "${tierId}"`)
  return { ...tier }
}

/** Read Pro AI animation metadata from an event row (or derive it from flyer_media_url). */
export function flyerAnimationOf(ev) {
  if (!ev || typeof ev !== 'object') return null
  const ext = ev.primary_extracted && typeof ev.primary_extracted === 'object' ? ev.primary_extracted.flyer_animation : null
  const media = eventMedia(ev)
  if (ext && typeof ext === 'object') {
    const videoUrl = String(ext.video_url || (media.type === 'video' ? media.mediaUrl : '') || '').trim()
    const enabled = ext.enabled === false ? false : (media.type === 'video' || Boolean(ext.enabled && videoUrl))
    return {
      enabled,
      tier: ANIMATION_TIERS[ext.tier] ? ext.tier : DEFAULT_ANIMATION_TIER,
      duration: Number(ext.duration) || DEFAULT_ANIMATION_DURATION,
      video_url: videoUrl || null,
      stage_used: ext.stage_used || null,
      updated_at: ext.updated_at || null,
    }
  }
  if (media.type === 'video' && media.mediaUrl) {
    return {
      enabled: true,
      tier: DEFAULT_ANIMATION_TIER,
      duration: DEFAULT_ANIMATION_DURATION,
      video_url: media.mediaUrl,
      stage_used: null,
      updated_at: null,
    }
  }
  return null
}

/** True when the event currently plays an animated flyer (Pro AI video, uploaded video/GIF, or legacy motion_plan). */
export function isFlyerAnimated(ev) {
  if (!ev || typeof ev !== 'object') return false
  if (eventMedia(ev).type !== 'image') return true
  return isMotionEnabled(ev)
}

/** Attach or update flyer_animation inside events.primary_extracted. Clears legacy motion_plan when a Pro AI video is active. */
export function withFlyerAnimation(extracted, anim) {
  const base = extracted && typeof extracted === 'object' ? { ...extracted } : {}
  if (!anim) {
    delete base.flyer_animation
    return base
  }
  const videoUrl = String(anim.video_url || '').trim() || null
  const tier = ANIMATION_TIERS[anim.tier] ? anim.tier : DEFAULT_ANIMATION_TIER
  const enabled = Boolean(anim.enabled && videoUrl)
  const record = {
    enabled,
    tier,
    duration: Number(anim.duration) || DEFAULT_ANIMATION_DURATION,
    video_url: videoUrl,
    ...(anim.stage_used ? { stage_used: String(anim.stage_used) } : {}),
    updated_at: anim.updated_at || new Date().toISOString(),
  }
  const next = { ...base, flyer_animation: record }
  // When Pro AI video is enabled (or explicitly turned off), remove legacy Canvas motion_plan so it never conflicts.
  delete next.motion_plan
  return next
}

const DEFAULT_POLL_INTERVAL_MS = 2500
const DEFAULT_MAX_POLLS = 100 // ~4 minutes max

function defaultSleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function parseJsonResponse(res) {
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  return json
}

/**
 * Trigger 1-tap Pro AI 6-second flyer animation via POST /api/social/animate-flyer.
 * Supports both immediate completion and async Modal job polling via POST /api/social/animate-status.
 */
export async function requestFlyerAnimation(
  {
    flyerUrl,
    eventId = null,
    eventContext = null,
    tier = DEFAULT_ANIMATION_TIER,
    accessToken = '',
    onStatus = null,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    maxPolls = DEFAULT_MAX_POLLS,
  },
  fetchImpl = fetch,
  sleepImpl = defaultSleep,
) {
  const resolved = resolveAnimationTier(tier)
  const headers = { 'content-type': 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`

  onStatus?.('starting')
  const startRes = await fetchImpl('/api/social/animate-flyer', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      flyer_url: flyerUrl,
      ...(eventId ? { event_id: eventId } : {}),
      ...(eventContext ? { event: eventContext } : {}),
      tier: resolved.id,
    }),
  })
  const startJson = await parseJsonResponse(startRes)
  if (!startRes.ok) {
    throw new Error(startJson?.error || startJson?.message || `Flyer animation failed (${startRes.status})`)
  }
  if (startJson?.status === 'completed' && startJson?.video_url) {
    onStatus?.('completed')
    return {
      video_url: startJson.video_url,
      preview_url: startJson.preview_url || startJson.video_url,
      needs_approval: startJson.needs_approval !== false,
      tier: startJson.tier || resolved.id,
      duration: startJson.duration || resolved.duration,
      stage_used: startJson.stage_used || null,
      primary_extracted: startJson.primary_extracted || null,
    }
  }
  const jobId = startJson?.job_id
  if (!jobId) {
    throw new Error(startJson?.error || 'Animation worker did not return a video or job id')
  }

  onStatus?.('rendering')
  for (let i = 0; i < maxPolls; i++) {
    await sleepImpl(pollIntervalMs)
    const pollRes = await fetchImpl('/api/social/animate-status', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        job_id: jobId,
        ...(eventId ? { event_id: eventId } : {}),
        tier: resolved.id,
      }),
    })
    const pollJson = await parseJsonResponse(pollRes)
    if (!pollRes.ok) {
      throw new Error(pollJson?.error || pollJson?.message || `Animation status check failed (${pollRes.status})`)
    }
    if (pollJson?.status === 'completed' && pollJson?.video_url) {
      onStatus?.('completed')
      return {
        video_url: pollJson.video_url,
        preview_url: pollJson.preview_url || pollJson.video_url,
        needs_approval: pollJson.needs_approval !== false,
        tier: pollJson.tier || resolved.id,
        duration: pollJson.duration || resolved.duration,
        stage_used: pollJson.stage_used || null,
        primary_extracted: pollJson.primary_extracted || null,
      }
    }
    if (pollJson?.status === 'failed') {
      throw new Error(pollJson?.error || 'Flyer animation failed')
    }
  }
  throw new Error('Flyer animation timed out — please try again')
}

/** Toggle an existing event's Pro AI flyer animation on or off (Edit parity). */
export async function saveEventFlyerAnimation(
  { eventId, enabled, videoUrl = null, tier = DEFAULT_ANIMATION_TIER, stageUsed = null, accessToken = '' },
  fetchImpl = fetch,
) {
  const headers = { 'content-type': 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const r = await fetchImpl('/api/social/set-flyer-animation', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      event_id: eventId,
      enabled: Boolean(enabled),
      ...(videoUrl ? { video_url: videoUrl } : {}),
      tier,
      ...(stageUsed ? { stage_used: stageUsed } : {}),
    }),
  })
  const json = await parseJsonResponse(r)
  if (!r.ok) throw new Error(json?.error || json?.message || `Could not update flyer animation (${r.status})`)
  return json
}

/** True for a preview-size animation (<stem>-og.mp4). It is shown for approval and is never the saved flyer. */
export function isAnimationPreviewUrl(url) {
  return /-og\.mp4(?:[?#]|$)/i.test(String(url || '').trim())
}

/**
 * Approve an animation preview via POST /api/social/approve-flyer-animation.
 * The worker writes the full-size <stem>.mp4 beside the preview. With eventId, the server saves it as the flyer.
 * Throws on failure; the preview is kept so the creator can retry.
 */
export async function approveFlyerAnimation(
  { previewUrl, eventId = null, tier = DEFAULT_ANIMATION_TIER, stageUsed = null, accessToken = '' },
  fetchImpl = fetch,
) {
  const headers = { 'content-type': 'application/json' }
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`
  const r = await fetchImpl('/api/social/approve-flyer-animation', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      preview_url: previewUrl,
      ...(eventId ? { event_id: eventId } : {}),
      tier,
      ...(stageUsed ? { stage_used: stageUsed } : {}),
    }),
  })
  const json = await parseJsonResponse(r)
  if (!r.ok || !json?.video_url) {
    throw new Error(json?.error || json?.message || `Could not make the full-size animation (${r.status})`)
  }
  return json
}
