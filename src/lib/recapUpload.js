// Browser uploader for past-event recap photos & videos.
// Skips analyse-flyer AI analysis completely; uploads via /api/media-upload (kind: 'recap') with Supabase Storage fallback.
import { eventMediaKey } from './mediaKeys'
import { validateRecapFile } from './recap'

const BUCKET = 'flyers'
let recapR2Off = false

function readImageDimensions(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const w = img.naturalWidth || null
      const h = img.naturalHeight || null
      URL.revokeObjectURL(url)
      resolve({ width: w, height: h })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      resolve({ width: null, height: null })
    }
    img.src = url
  })
}

function readVideoMetaAndPoster(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.muted = true
    video.playsInline = true
    let settled = false
    const done = (val) => {
      if (settled) return
      settled = true
      URL.revokeObjectURL(url)
      resolve(val)
    }
    const timer = setTimeout(() => done({ width: null, height: null, duration: null, posterBlob: null }), 5000)
    video.onloadedmetadata = () => {
      const width = video.videoWidth || null
      const height = video.videoHeight || null
      const duration = Number.isFinite(video.duration) ? Math.round(video.duration) : null
      try {
        video.currentTime = Math.min(0.4, (video.duration || 0) / 3)
      } catch {
        clearTimeout(timer)
        done({ width, height, duration, posterBlob: null })
      }
    }
    video.onseeked = () => {
      clearTimeout(timer)
      const width = video.videoWidth || null
      const height = video.videoHeight || null
      const duration = Number.isFinite(video.duration) ? Math.round(video.duration) : null
      try {
        const canvas = document.createElement('canvas')
        const maxSide = 720
        const scale = width && height ? Math.min(1, maxSide / Math.max(width, height)) : 1
        canvas.width = Math.max(1, Math.round((width || 640) * scale))
        canvas.height = Math.max(1, Math.round((height || 360) * scale))
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height)
        canvas.toBlob(
          (blob) => done({ width, height, duration, posterBlob: blob || null }),
          'image/jpeg',
          0.82,
        )
      } catch {
        done({ width, height, duration, posterBlob: null })
      }
    }
    video.onerror = () => {
      clearTimeout(timer)
      done({ width: null, height: null, duration: null, posterBlob: null })
    }
    video.src = url
  })
}

async function putViaR2(supabase, files, fetchImpl = fetch) {
  if (recapR2Off) return null
  let token = ''
  try { token = (await supabase.auth.getSession())?.data?.session?.access_token || '' } catch { /* signed out */ }
  if (!token) throw new Error('Sign in to upload recap media.')
  let res
  try {
    res = await fetchImpl('/api/media-upload', {
      method: 'POST',
      headers: { 'content-type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        kind: 'recap',
        files: files.map(f => ({ path: f.path, contentType: f.contentType, size: f.body.size })),
      }),
    })
  } catch {
    return null
  }
  if (res.status === 503 || res.status === 404) {
    recapR2Off = true
    return null
  }
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || `Upload failed (${res.status})`)
  const out = {}
  for (const [i, f] of files.entries()) {
    const slot = j.files[i]
    const put = await fetchImpl(slot.uploadUrl, { method: 'PUT', headers: slot.headers, body: f.body })
    if (!put.ok) throw new Error(`Could not upload ${f.what} (${put.status})`)
    out[f.path] = slot.publicUrl
  }
  return out
}

export async function uploadRecapFile(supabase, file, { eventId, userId, fetchImpl = fetch }) {
  const check = validateRecapFile(file)
  if (!check.ok) throw new Error(check.error)

  const { mediaType, contentType } = check
  const mainKey = eventMediaKey({
    eventId,
    kind: mediaType === 'video' ? 'recap-video' : 'recap-photo',
    userId,
    name: file.name || (mediaType === 'video' ? 'recap.mp4' : 'recap.jpg'),
    contentType,
  })

  let width = null
  let height = null
  let duration = null
  let posterBlob = null

  if (mediaType === 'image') {
    const dim = await readImageDimensions(file)
    width = dim.width
    height = dim.height
  } else {
    const meta = await readVideoMetaAndPoster(file)
    width = meta.width
    height = meta.height
    duration = meta.duration
    posterBlob = meta.posterBlob
  }

  const files = [{ path: mainKey, body: file, contentType, what: mediaType }]
  let posterKey = null
  if (mediaType === 'video' && posterBlob) {
    posterKey = eventMediaKey({
      eventId,
      kind: 'recap-photo',
      userId,
      name: 'poster.jpg',
      contentType: 'image/jpeg',
    })
    files.push({ path: posterKey, body: posterBlob, contentType: 'image/jpeg', what: 'poster' })
  }

  let urls = await putViaR2(supabase, files, fetchImpl)
  if (!urls) {
    urls = {}
    for (const f of files) {
      const { error } = await supabase.storage.from(BUCKET).upload(f.path, f.body, {
        contentType: f.contentType,
        cacheControl: '31536000',
        upsert: false,
      })
      if (error) throw new Error(error.message || `Could not upload ${f.what}`)
      urls[f.path] = supabase.storage.from(BUCKET).getPublicUrl(f.path).data.publicUrl
    }
  }

  return {
    url: urls[mainKey],
    mediaType,
    posterUrl: posterKey ? urls[posterKey] : null,
    thumbnailUrl: posterKey ? urls[posterKey] : null,
    width,
    height,
    duration,
  }
}
