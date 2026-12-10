// Browser side of flyer fingerprints. The browser's SHA-256 is only used for an early WARNING ("you've posted this
// exact file before"); the stored fingerprint always comes from /api/fingerprint (bytes as stored, signed).

export async function sha256OfBlob(blob, subtle = globalThis.crypto?.subtle) {
  if (!blob || !subtle) return null
  const buf = await blob.arrayBuffer()
  const d = new Uint8Array(await subtle.digest('SHA-256', buf))
  return Array.from(d, b => b.toString(16).padStart(2, '0')).join('')
}

// -> [{event_id, title, event_date, venue, same_date, near_date, mine, as}] ; [] on any failure (never blocks posting)
export async function precheckDuplicate(supabase, sha, eventDate) {
  if (!/^[0-9a-f]{64}$/.test(sha || '')) return []
  try {
    const { data, error } = await supabase.rpc('check_flyer_duplicate', { p_sha256: sha, p_event_date: eventDate || null })
    return error || !Array.isArray(data) ? [] : data
  } catch { return [] }
}

// Words for the warning banner. Exact same file on the same (or next) date = "already posted"; on another date it's
// fine (a new event), so it's just a heads-up.
export function precheckMessage(hits, eventDate) {
  if (!hits?.length) return null
  const sameDay = hits.find(h => h.same_date || h.near_date)
  const h = sameDay || hits[0]
  const when = h.event_date ? new Date(h.event_date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : ''
  const what = `“${h.title || 'an event'}”${when ? ` on ${when}` : ''}`
  if (sameDay) return { level: 'dup', eventId: h.event_id, text: `This exact flyer is already posted as ${what}. Posting it again adds nothing; you can open that event instead${h.mine ? ' or replace its flyer from My events' : ''}.` }
  if (!eventDate) return { level: 'info', eventId: h.event_id, text: `You've used this exact file before (${what}). That's fine if this is a new date.` }
  return { level: 'info', eventId: h.event_id, text: `Same file as ${what}. A different date makes a new event.` }
}

// sha256 (64 hex) of a string or bytes; null when WebCrypto is missing. Same digest code as sha256OfBlob.
export async function sha256Hex(data, subtle = globalThis.crypto?.subtle) {
  if (data == null || !subtle) return null
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return Array.from(new Uint8Array(await subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
}

// POST /api/fingerprint for an uploaded flyer. -> fingerprint object, or null if the function is unavailable.
export async function serverFingerprint({ url, posterUrl, token }, fetchImpl = fetch) {
  if (!url || !token) return null
  try {
    const r = await fetchImpl('/api/fingerprint', {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(posterUrl ? { url, poster_url: posterUrl } : { url }),
    })
    const body = await r.json().catch(() => null)
    if (r.ok && body?.sha256) return body
    if (r.status === 422 && body?.code === 'unsupported') throw Object.assign(new Error(body.error), { code: 'unsupported' })
    return null
  } catch (e) { if (e.code === 'unsupported') throw e; return null }
}

// What submit_flyer gets as p_fp. Falls back to the browser SHA (unverified) when the function didn't answer.
export function fpForSubmit(media, server, browserSha) {
  const base = { flyer_media_type: media.flyer_media_type, flyer_media_url: media.flyer_media_url, storage_paths: media.storage_paths || [] }
  if (server) return { ...base, ...server }
  return browserSha ? { ...base, sha256: browserSha } : base
}
