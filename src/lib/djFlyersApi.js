import { supabase } from './supabase'

async function authHeaders() {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) {
    const e = new Error('Sign in first')
    e.code = 'sign_in'
    throw e
  }
  return { token, headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' } }
}

function extFor(file) {
  const t = String(file?.type || '').toLowerCase()
  if (t === 'image/png') return 'png'
  if (t === 'image/webp') return 'webp'
  if (t === 'image/gif') return 'gif'
  if (t === 'image/heic' || t === 'image/heif') return 'heic'
  return 'jpg'
}

// Upload 1..20 flyer images to R2 via /api/media-upload (kind: 'dj_flyer'), falling back to Supabase Storage flyers bucket.
export async function uploadDjFlyerFiles(files, userId, onProgress) {
  const { token } = await authHeaders()
  const stamp = Date.now()
  const planned = files.map((file, i) => {
    const rand = Math.random().toString(36).slice(2, 8)
    const path = `u/${userId}/${stamp}-${i}-${rand}.${extFor(file)}`
    return { file, path, contentType: file.type || 'image/jpeg', size: file.size }
  })

  // Try R2 presigned upload first
  const preRes = await fetch('/api/media-upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      kind: 'dj_flyer',
      files: planned.map(p => ({ path: p.path, contentType: p.contentType, size: p.size })),
    }),
  })

  const uploaded = []
  if (preRes.ok) {
    const { files: slots } = await preRes.json()
    for (let i = 0; i < planned.length; i++) {
      const p = planned[i]
      const slot = slots[i]
      const putRes = await fetch(slot.uploadUrl, {
        method: 'PUT',
        headers: slot.headers || { 'content-type': p.contentType },
        body: p.file,
      })
      if (!putRes.ok) throw new Error(`Could not upload ${p.file.name} (${putRes.status})`)
      uploaded.push({ url: slot.publicUrl, path: slot.path, file_name: p.file.name })
      onProgress?.(i + 1, planned.length)
    }
    return uploaded
  }

  const preJson = await preRes.json().catch(() => ({}))
  if (preRes.status === 401 || preRes.status === 403 || preRes.status === 400) {
    const e = new Error(preJson.error || 'Could not upload flyers')
    e.code = preJson.code || ''
    throw e
  }

  // Fallback: Supabase Storage 'flyers' bucket
  for (let i = 0; i < planned.length; i++) {
    const p = planned[i]
    const { error } = await supabase.storage.from('flyers').upload(p.path, p.file, {
      contentType: p.contentType,
      upsert: false,
    })
    if (error) throw error
    const { data: pub } = supabase.storage.from('flyers').getPublicUrl(p.path)
    uploaded.push({ url: pub.publicUrl, path: p.path, file_name: p.file.name })
    onProgress?.(i + 1, planned.length)
  }
  return uploaded
}

export async function startDjBatch({ files, bookedConfirmed = true }) {
  const { headers } = await authHeaders()
  const res = await fetch('/api/rsvp/dj-batch-start', {
    method: 'POST',
    headers,
    body: JSON.stringify({ files, booked_confirmed: bookedConfirmed }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const e = new Error(data.message || data.error || 'Could not start batch analysis')
    e.code = data.code || data.error || ''
    throw e
  }
  return data
}

export async function getDjBatch(batchId = '') {
  const { headers } = await authHeaders()
  const url = batchId ? `/api/rsvp/dj-batch?id=${encodeURIComponent(batchId)}` : '/api/rsvp/dj-batch'
  const res = await fetch(url, { headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const e = new Error(data.message || data.error || 'Could not load batch')
    e.code = data.code || data.error || ''
    throw e
  }
  return data
}

export async function confirmDjBatchItems(items) {
  const { headers } = await authHeaders()
  const res = await fetch('/api/rsvp/dj-batch-confirm', {
    method: 'POST',
    headers,
    body: JSON.stringify({ items }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const e = new Error(data.message || data.error || 'Could not confirm items')
    e.code = data.code || data.error || ''
    throw e
  }
  return data
}

export async function claimDjSubmittedEvent(eventId) {
  const { data, error } = await supabase.rpc('claim_dj_submitted_event', { p_event_id: eventId })
  if (error) {
    const e = new Error(error.message || 'Could not claim event')
    e.code = error.details || error.code || ''
    throw e
  }
  return data
}
