// The guest photo for a Birthday Package: made ready in the browser (the original stays untouched when it is a JPG / PNG / WebP up to 15 MB;
// anything else the browser can draw, like an iPhone HEIC in Safari, becomes a JPEG), plus a 600 px thumbnail for the promoter's list, then PUT
// straight to the PRIVATE bucket through the presigned URLs of POST /api/rsvp/party-photo. Nothing here touches a public bucket.
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const PHOTO_MAX = 15 * 1024 * 1024
export const THUMB_EDGE = 600
export const FULL_EDGE = 4096

// the size that fits in edge x edge, never larger than the source
export function fitSize(w, h, edge) {
  const a = Math.max(1, Math.round(Number(w) || 0)); const b = Math.max(1, Math.round(Number(h) || 0))
  const k = Math.min(1, edge / Math.max(a, b))
  return { w: Math.max(1, Math.round(a * k)), h: Math.max(1, Math.round(b * k)) }
}

async function draw(blob, edge, quality, deps = {}) {
  const makeBitmap = deps.createImageBitmap || (typeof createImageBitmap === 'function' ? createImageBitmap : null)
  const doc = deps.document || (typeof document !== 'undefined' ? document : null)
  if (!makeBitmap || !doc?.createElement) return null
  const bmp = await makeBitmap(blob)
  try {
    const { w, h } = fitSize(bmp.width, bmp.height, edge)
    const canvas = doc.createElement('canvas'); canvas.width = w; canvas.height = h
    const ctx = canvas.getContext('2d'); ctx.drawImage(bmp, 0, 0, w, h)
    const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality))
    return out ? { blob: out, w: bmp.width, h: bmp.height } : null
  } finally { bmp.close?.() }
}

// -> { orig: Blob, thumb: Blob | null, mime, name, w, h }. Throws an Error with words for the guest.
export async function preparePhoto(file, deps = {}) {
  if (!file || typeof file.size !== 'number') throw new Error('Add the photo for the flyer')
  const okType = PHOTO_TYPES.includes(file.type)
  let orig = file; let mime = file.type; let w = 0; let h = 0
  if (!okType || file.size > PHOTO_MAX) {
    let full = null
    try { full = await draw(file, FULL_EDGE, 0.92, deps) } catch { full = null }
    if (!full) throw new Error(okType ? 'That photo is over 15 MB. Pick a smaller one' : 'Use a JPG, PNG or WebP photo')
    if (full.blob.size > PHOTO_MAX) throw new Error('That photo is over 15 MB. Pick a smaller one')
    orig = full.blob; mime = 'image/jpeg'; w = full.w; h = full.h
  }
  let thumb = null
  try {
    const t = await draw(orig, THUMB_EDGE, 0.82, deps)
    if (t) { thumb = t.blob; w = w || t.w; h = h || t.h }
  } catch { thumb = null }
  const base = String(file.name || 'photo').replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60) || 'photo'
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'
  return { orig, thumb, mime, name: base + '.' + ext, w, h }
}

// -> the photo block party-book takes. partyPhoto = ticketApi.partyPhoto; put = (url, blob, headers) => Response
export async function uploadPhoto(prep, { partyPhoto, put }) {
  const files = [{ kind: 'orig', contentType: prep.mime, size: prep.orig.size }]
  if (prep.thumb) files.push({ kind: 'thumb', contentType: 'image/jpeg', size: prep.thumb.size })
  const { files: signed } = await partyPhoto(files)
  const by = Object.fromEntries((signed || []).map((f) => [f.kind, f]))
  if (!by.orig) throw new Error('Could not upload the photo. Try again')
  for (const [kind, blob] of [['orig', prep.orig], ['thumb', prep.thumb]]) {
    if (!blob || !by[kind]) continue
    const r = await put(by[kind].uploadUrl, blob, by[kind].headers || {})
    if (!r?.ok) throw new Error('Could not upload the photo. Try again')
  }
  return { key: by.orig.key, thumb_key: by.thumb?.key || null, name: prep.name, mime: prep.mime, bytes: prep.orig.size, w: prep.w || null, h: prep.h || null }
}
export const browserPut = (url, blob, headers) => fetch(url, { method: 'PUT', headers, body: blob })
