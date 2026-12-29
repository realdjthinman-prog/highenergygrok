// Server-side bridge between /api/social/[action].js and the Modal Pro AI flyer animation worker.
// Keeps Vercel on the existing /api/social/[action].js function (11/12 Hobby limit).
import { ANIMATION_TIERS, DEFAULT_ANIMATION_TIER, resolveAnimationTier } from '../../src/lib/flyerAnimation.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const HTTP_URL = /^https?:\/\/[^\s"'<>]+$/i
const JOB_ID_RE = /^[A-Za-z0-9._:-]{4,160}$/

// Per-user sliding-window rate limit (in-memory per warm serverless instance).
const HOUR_MS = 3600_000
const DAY_MS = 86400_000
const MAX_PER_HOUR = 6
const MAX_PER_DAY = 20
const buckets = new Map()

export function checkAnimateLimit(userId, now = Date.now()) {
  const key = String(userId || 'anon')
  const list = (buckets.get(key) || []).filter(t => now - t < DAY_MS)
  const lastHour = list.filter(t => now - t < HOUR_MS)
  if (lastHour.length >= MAX_PER_HOUR) {
    return { ok: false, message: 'You have animated several flyers recently. Try again in a bit.' }
  }
  if (list.length >= MAX_PER_DAY) {
    return { ok: false, message: 'Daily flyer animation limit reached. Try again tomorrow.' }
  }
  list.push(now)
  buckets.set(key, list)
  return { ok: true }
}

export function resetAnimateLimits() {
  buckets.clear()
}

export function validateVideoUrl(url) {
  const s = String(url || '').trim()
  if (!/^https:\/\/[^\s"'<>]+$/i.test(s)) return null
  return s
}

export function validateAnimateInput(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'JSON body required' }
  const flyerUrl = String(body.flyer_url || '').trim()
  if (!HTTP_URL.test(flyerUrl)) return { ok: false, error: 'flyer_url must be a public HTTP(S) URL' }
  const eventId = body.event_id == null || body.event_id === '' ? null : String(body.event_id).trim()
  if (eventId && !UUID.test(eventId)) return { ok: false, error: 'event_id must be a UUID' }
  const tierRaw = body.tier == null || body.tier === '' ? DEFAULT_ANIMATION_TIER : String(body.tier).trim().toLowerCase()
  if (!ANIMATION_TIERS[tierRaw]) return { ok: false, error: `Unknown animation tier "${tierRaw}"` }
  const tier = resolveAnimationTier(tierRaw)
  const event = body.event && typeof body.event === 'object' ? {
    title: body.event.title ? String(body.event.title).slice(0, 200) : undefined,
    venue: body.event.venue ? String(body.event.venue).slice(0, 200) : undefined,
    category: body.event.category ? String(body.event.category).slice(0, 80) : undefined,
    event_date: body.event.event_date ? String(body.event.event_date).slice(0, 32) : undefined,
  } : null
  return { ok: true, flyerUrl, eventId, tier, event }
}

export function validateStatusInput(body) {
  if (!body || typeof body !== 'object') return { ok: false, error: 'JSON body required' }
  const jobId = String(body.job_id || '').trim()
  if (!JOB_ID_RE.test(jobId)) return { ok: false, error: 'Invalid job_id' }
  const eventId = body.event_id == null || body.event_id === '' ? null : String(body.event_id).trim()
  if (eventId && !UUID.test(eventId)) return { ok: false, error: 'event_id must be a UUID' }
  const tierRaw = body.tier == null || body.tier === '' ? DEFAULT_ANIMATION_TIER : String(body.tier).trim().toLowerCase()
  const tier = ANIMATION_TIERS[tierRaw] ? resolveAnimationTier(tierRaw) : resolveAnimationTier(DEFAULT_ANIMATION_TIER)
  return { ok: true, jobId, eventId, tier }
}

export function animatorEnv(env = process.env) {
  const workerUrl = String(env.ANIMATOR_WORKER_URL || '').trim().replace(/\/+$/, '')
  const webhookSecret = String(env.ANIMATOR_WEBHOOK_SECRET || '').trim()
  return {
    configured: Boolean(workerUrl && webhookSecret),
    workerUrl,
    webhookSecret,
  }
}

export async function startFlyerAnimation(
  { flyerUrl, eventId, event, tier, userId },
  { workerUrl, webhookSecret, fetchImpl = fetch },
) {
  const resolved = typeof tier === 'string' ? resolveAnimationTier(tier) : tier
  const jobKey = eventId || `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const r = await fetchImpl(`${workerUrl}/animate`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${webhookSecret}`,
    },
    body: JSON.stringify({
      flyer_url: flyerUrl,
      event_id: jobKey,
      event_json: event || null,
      upload_r2: true,
      tier: resolved.id,
      mode: resolved.mode,
      video_model: resolved.videoModel,
      video_resolution: resolved.resolution,
      video_duration: resolved.duration,
      async_job: true,
      ...(userId ? { user_id: String(userId) } : {}),
    }),
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!r.ok) {
    const detail = json?.detail || json?.error || `Worker HTTP ${r.status}`
    throw new Error(String(detail).slice(0, 300))
  }
  if (json?.status === 'pending' && json?.job_id) {
    return {
      status: 'pending',
      job_id: String(json.job_id),
      tier: resolved.id,
      duration: resolved.duration,
    }
  }
  const videoUrl = validateVideoUrl(json?.video_url)
  if (json?.ok && videoUrl) {
    return {
      status: 'completed',
      video_url: videoUrl,
      preview_url: validateVideoUrl(json?.preview_url),
      stage_used: json.stage_used || null,
      total_cost_usd: typeof json.total_cost_usd === 'number' ? json.total_cost_usd : null,
      tier: resolved.id,
      duration: resolved.duration,
    }
  }
  throw new Error(json?.error || 'Animation worker did not return a valid video URL')
}

export async function pollFlyerAnimation(
  { jobId, tier },
  { workerUrl, webhookSecret, fetchImpl = fetch },
) {
  const resolved = typeof tier === 'string' ? resolveAnimationTier(tier) : (tier || resolveAnimationTier(DEFAULT_ANIMATION_TIER))
  const r = await fetchImpl(`${workerUrl}/status/${encodeURIComponent(jobId)}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${webhookSecret}` },
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
  if (!r.ok) {
    const detail = json?.detail || json?.error || `Worker status HTTP ${r.status}`
    throw new Error(String(detail).slice(0, 300))
  }
  if (json?.status === 'pending' || json?.status === 'running') {
    return { status: 'pending', job_id: jobId, tier: resolved.id }
  }
  if (json?.status === 'failed' || json?.ok === false) {
    return { status: 'failed', job_id: jobId, error: String(json?.error || 'Animation failed').slice(0, 300) }
  }
  const videoUrl = validateVideoUrl(json?.video_url)
  if (videoUrl) {
    return {
      status: 'completed',
      job_id: jobId,
      video_url: videoUrl,
      preview_url: validateVideoUrl(json?.preview_url),
      stage_used: json?.stage_used || null,
      total_cost_usd: typeof json?.total_cost_usd === 'number' ? json.total_cost_usd : null,
      tier: resolved.id,
      duration: resolved.duration,
    }
  }
  return { status: 'pending', job_id: jobId, tier: resolved.id }
}
