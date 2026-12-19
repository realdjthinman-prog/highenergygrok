// Browser uploader for past-event recap photos & videos.
// Skips analyse-flyer AI analysis completely; uploads via /api/media-upload (kind: 'recap') with Supabase Storage fallback.
import { eventMediaKey } from './mediaKeys'
import { validateRecapFile } from './recap'

const BUCKET = 'flyers'

export const RECAP_FILE_UNREADABLE = 'Couldn’t read that file from your phone. If it is stored in the cloud (Google Photos, iCloud), download it to the device first, then pick it again.'

/**
 * Copy a picked file into memory right away.
 * Android Chrome can hand the picker a file backed by a content:// provider (Photo Picker / cloud gallery).
 * Streaming that File later as a fetch() body can reject with a bare TypeError "Failed to fetch" even though the
 * phone is online. Reading the bytes up front either succeeds (and the upload sends an in-memory Blob) or fails
 * with a clear message.
 * Returns a new File with the same name, type and lastModified. Throws Error(RECAP_FILE_UNREADABLE) if unreadable.
 */
export async function snapshotRecapFile(file) {
  if (!file || typeof file.arrayBuffer !== 'function') return file
  let buf
  try {
    buf = await file.arrayBuffer()
  } catch {
    // One more try shortly after the picker closes; the provider is sometimes not ready on the first resume frame.
    await new Promise(r => setTimeout(r, 400))
    try {
      buf = await file.arrayBuffer()
    } catch {
      throw new Error(RECAP_FILE_UNREADABLE)
    }
  }
  if (!buf || buf.byteLength === 0) throw new Error(RECAP_FILE_UNREADABLE)
  try {
    return new File([buf], file.name || 'recap', { type: file.type || '', lastModified: file.lastModified || Date.now() })
  } catch {
    const blob = new Blob([buf], { type: file.type || '' })
    blob.name = file.name || 'recap'
    return blob
  }
}

function friendlyNetworkError(what) {
  return new Error(`Could not upload ${what}. The connection to storage failed. Check your connection and try again.`)
}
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
    // The presign request never got an answer. The Supabase fallback cannot store recap keys
    // (its upload policy only allows u/<user id>/), so say what happened instead of falling through to it.
    throw friendlyNetworkError('recap media')
  }
  if (res.status === 503 || res.status === 404) {
    recapR2Off = true
    return null
  }
  const j = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(j.error || `Upload failed (${res.status})`)
  const out = {}
  for (const [i, f] of files.entries()) {
    const slot = j.files && j.files[i]
    if (!slot || !slot.uploadUrl) throw new Error(`Could not upload ${f.what}`)
    let put
    try {
      put = await fetchImpl(slot.uploadUrl, { method: 'PUT', headers: slot.headers, body: f.body })
    } catch {
      // No automatic retry: the upload is signed with If-None-Match: *, so if the first PUT landed and only the
      // response was lost, a retry would be refused. The file stays selected so the user can publish again.
      throw friendlyNetworkError(f.what)
    }
    if (!put.ok) throw new Error(`Could not upload ${f.what} (${put.status})`)
    out[f.path] = slot.publicUrl
  }
  return out
}


// Upload one recap file. Presigned R2 PUT first; the Supabase bucket only when R2 uploads are off (503/404).
async function putOne(supabase, f, fetchImpl) {
  let urls = await putViaR2(supabase, [f], fetchImpl)
  if (!urls) {
    const { error } = await supabase.storage.from(BUCKET).upload(f.path, f.body, {
      contentType: f.contentType,
      cacheControl: '31536000',
      upsert: false,
    })
    if (error) throw new Error(error.message || `Could not upload ${f.what}`)
    return supabase.storage.from(BUCKET).getPublicUrl(f.path).data.publicUrl
  }
  return urls[f.path]
}

export async function uploadRecapFile(supabase, picked, { eventId, userId, fetchImpl = fetch }) {
  // Send an in-memory copy, never a picker File that Android may only be able to stream from a content provider.
  const file = await snapshotRecapFile(picked)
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

  const main = { path: mainKey, body: file, contentType, what: mediaType }
  const mainUrl = await putOne(supabase, main, fetchImpl)

  // The poster frame is optional. If its upload fails, still publish the video (the gallery falls back to the video).
  let posterUrl = null
  if (mediaType === 'video' && posterBlob && posterBlob.size > 0) {
    const posterKey = eventMediaKey({
      eventId,
      kind: 'recap-photo',
      userId,
      name: 'poster.jpg',
      contentType: 'image/jpeg',
    })
    try {
      posterUrl = await putOne(supabase, { path: posterKey, body: posterBlob, contentType: 'image/jpeg', what: 'poster' }, fetchImpl)
    } catch {
      posterUrl = null
    }
  }

  return {
    url: mainUrl,
    mediaType,
    posterUrl,
    thumbnailUrl: posterUrl,
    width,
    height,
    duration,
  }
}
