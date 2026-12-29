// Server side of the compact <stem>-og.mp4 share preview: asks the Modal flyer-animation worker
// (POST <ANIMATOR_WORKER_URL>/og-preview, same shared secret as /animate) to write the preview beside a video flyer
// in the high-energy-media bucket. Uses the existing /api/social/[action].js function (no new Vercel function).
import { r2KeyFromUrl } from '../../src/lib/mediaKeys.js'

export const OG_PREVIEW_TIMEOUT_MS = 8000

// R2 key of an eligible video flyer, or '' (not our R2, not .mp4, already -og.mp4, or recap media).
export function ogPreviewKeyFor(input) {
  const raw = String(input || '').trim()
  if (!raw) return ''
  let key = null
  if (/^https:\/\//i.test(raw)) key = r2KeyFromUrl(raw.split(/[?#]/)[0])
  else if (!raw.includes('://')) key = raw
  if (!key || key.length > 400 || key.includes('..') || key.startsWith('/') || key.includes('//')) return ''
  if (!/^[A-Za-z0-9._~%@+\-/]{1,400}$/.test(key)) return ''
  if (!/\.mp4$/i.test(key) || /-og\.mp4$/i.test(key)) return ''
  if (key.split('/').slice(0, -1).some(s => s.toLowerCase() === 'recap')) return ''
  if (/^(avatars|logos)\//i.test(key)) return ''
  return key
}

// Fire the worker job and return quickly (the worker spawns it and answers "pending"). Never throws.
export async function startOgPreview(key, { workerUrl, webhookSecret, fetchImpl = fetch, timeoutMs = OG_PREVIEW_TIMEOUT_MS } = {}) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetchImpl(`${String(workerUrl).replace(/\/+$/, '')}/og-preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${webhookSecret}` },
      body: JSON.stringify({ key, async_job: true }),
      signal: ctl.signal,
    })
    const text = await r.text().catch(() => '')
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
    if (!r.ok) return { ok: false, status: 'worker_error', http: r.status, error: String(json?.detail || json?.error || '').slice(0, 200) }
    return { ok: true, status: json?.status || 'pending', job_id: json?.job_id || null, preview_key: json?.preview_key || null }
  } catch (e) {
    return { ok: false, status: 'worker_unreachable', error: String(e?.message || e).slice(0, 200) }
  } finally {
    clearTimeout(timer)
  }
}

// Best effort for server-side saves (e.g. a Pro AI animation becoming the event's video flyer). Never throws.
export async function queueOgPreview(videoUrl, ctx) {
  try {
    const key = ogPreviewKeyFor(videoUrl)
    if (!key) return null
    const workerUrl = String(ctx?.env?.ANIMATOR_WORKER_URL || '').trim()
    const webhookSecret = String(ctx?.env?.ANIMATOR_WEBHOOK_SECRET || '').trim()
    if (!workerUrl || !webhookSecret) return null
    const out = await startOgPreview(key, { workerUrl, webhookSecret, fetchImpl: ctx.fetch || fetch })
    ctx.log?.({ action: 'og-preview', key, status: out.status, ok: out.ok })
    return out
  } catch {
    return null
  }
}

// The compact preview URL the worker says it stored beside videoUrl, or '' if it is not exactly <stem>-og.mp4 of that video.
export function matchingPreviewUrl(videoUrl, previewUrl) {
  const key = ogPreviewKeyFor(videoUrl)
  const preview = String(previewUrl || '').trim()
  if (!key || !preview) return ''
  const pk = ogPreviewKeyFor(preview.replace(/-og\.mp4$/i, '.mp4'))
  if (!pk || pk !== key || !/-og\.mp4$/i.test(preview.split(/[?#]/)[0])) return ''
  try {
    const a = new URL(String(videoUrl).trim())
    const b = new URL(preview)
    return a.host === b.host ? preview : ''
  } catch { return '' }
}

// HEAD the sibling preview. true only when it is stored.
export async function previewExists(videoUrl, { fetchImpl = fetch, timeoutMs = 3000 } = {}) {
  const key = ogPreviewKeyFor(videoUrl)
  if (!key) return false
  const url = String(videoUrl).trim().split(/[?#]/)[0].replace(/\.mp4$/i, '-og.mp4')
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetchImpl(url, { method: 'HEAD', signal: ctl.signal })
    return !!r?.ok
  } catch { return false } finally { clearTimeout(timer) }
}

// Approve a preview-size animation: ask the Modal worker (POST /animate-approve, same shared secret) to write the
// full-size <stem>.mp4 beside the <stem>-og.mp4 preview. The worker never calls xAI for this.
export const ANIMATION_APPROVE_TIMEOUT_MS = 120000

// The preview key of an animation preview URL/key on our media hosts, or ''.
export function animationPreviewKeyFor(input) {
  const raw = String(input || '').trim().split(/[?#]/)[0]
  if (!/-og\.mp4$/i.test(raw)) return ''
  const full = ogPreviewKeyFor(raw.replace(/-og\.mp4$/i, '.mp4'))
  return full ? full.replace(/\.mp4$/i, '-og.mp4') : ''
}

export function isAnimationPreviewUrl(input) {
  return !!animationPreviewKeyFor(input)
}

// True when the preview belongs to this user (u/<user id>/...) or is a draft under flyers/.
export function previewOwnedBy(previewKey, userId) {
  const k = String(previewKey || '')
  if (k.startsWith('flyers/')) return true
  const uid = String(userId || '').toLowerCase()
  return !!uid && k.toLowerCase().startsWith('u/' + uid + '/')
}

export async function approveAnimationPreview(preview, { workerUrl, webhookSecret, fetchImpl = fetch, timeoutMs = ANIMATION_APPROVE_TIMEOUT_MS } = {}) {
  const key = animationPreviewKeyFor(preview)
  if (!key) return { ok: false, status: 'invalid_preview', error: 'Not an animation preview' }
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  try {
    const r = await fetchImpl(String(workerUrl).replace(/\/+$/, '') + '/animate-approve', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: 'Bearer ' + webhookSecret },
      body: JSON.stringify({ key }),
      signal: ctl.signal,
    })
    const text = await r.text().catch(() => '')
    let json = null
    try { json = text ? JSON.parse(text) : null } catch { /* non-json */ }
    if (!r.ok || !json?.ok || !json?.video_url) {
      return { ok: false, status: json?.status || 'worker_error', http: r.status, error: String(json?.detail || json?.error || json?.status || 'Full-size render failed').slice(0, 200) }
    }
    return { ok: true, status: json.status || 'created', video_url: json.video_url, preview_url: json.preview_url || null, key: json.key || null }
  } catch (e) {
    return { ok: false, status: 'worker_unreachable', error: String(e?.message || e).slice(0, 200) }
  } finally {
    clearTimeout(timer)
  }
}
