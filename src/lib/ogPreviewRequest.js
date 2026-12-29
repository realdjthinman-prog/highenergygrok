// Ask the site to have the Modal worker write the compact <stem>-og.mp4 share preview beside a video flyer,
// right after that flyer is uploaded. Fire-and-forget: never awaited by the upload, never throws, and the
// upload result does not depend on it. The server side is POST /api/social/og-preview, which holds the
// Modal worker URL + shared secret (ANIMATOR_WORKER_URL / ANIMATOR_WEBHOOK_SECRET).
import { compactOgVideoUrl } from './flyerMedia.js'
import { r2KeyFromUrl } from './mediaKeys.js'

// The R2 key of a video flyer that can get a compact preview, or '' when it cannot:
// our public R2 host, .mp4, not already -og.mp4, and not recap media (events/<id>/recap/...).
export function ogPreviewSourceKey(mediaUrl) {
  const url = String(mediaUrl || '').trim()
  if (!compactOgVideoUrl(url)) return ''
  const key = r2KeyFromUrl(url)
  if (!key || !/\.mp4$/i.test(key)) return ''
  if (key.split('/').slice(0, -1).some(s => s.toLowerCase() === 'recap')) return ''
  return key
}

export function requestOgPreview(supabase, mediaUrl, { fetchImpl = globalThis.fetch } = {}) {
  try {
    const key = ogPreviewSourceKey(mediaUrl)
    if (!key || typeof fetchImpl !== 'function') return Promise.resolve(false)
    return Promise.resolve()
      .then(() => supabase?.auth?.getSession?.())
      .then(s => s?.data?.session?.access_token || '')
      .then(token => token ? fetchImpl('/api/social/og-preview', {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: String(mediaUrl).trim() }),
      }) : null)
      .then(r => !!r && r.ok !== false)
      .catch(() => false)
  } catch {
    return Promise.resolve(false)
  }
}
