// DJ flyer submissions & bulk past-event upload (single or up to 20 flyers per batch).
// Wired into api/rsvp/[action].js so we add 0 new Vercel Functions (Hobby plan 12-function limit).
import { createHash } from 'node:crypto'
import { completeVenueAddress } from '../../src/lib/venueAddress.js'
import { waitUntil } from '@vercel/functions'
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, userRpc, readJson } from './supabaseAdmin.js'
import { sendWebPush } from './webPush.js'

export const MAX_DJ_BATCH_FILES = 20
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export class DjBatchError extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

// Normalize a string for fuzzy DJ-name matching (lowercase, collapse punctuation/spaces).
export function normalizeMatchText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// Check whether the DJ's verified stage name, handle, or aliases appear on the analyzed flyer.
export function checkDjNameOnFlyer(extracted, djProfile) {
  if (!djProfile || (!djProfile.name && !djProfile.handle)) return null
  const candidates = new Set()
  const addCandidate = (raw) => {
    const norm = normalizeMatchText(raw)
    if (norm.length >= 2) candidates.add(norm)
    const stripped = norm.replace(/^dj\s+/, '').trim()
    if (stripped.length >= 3) candidates.add(stripped)
  }
  addCandidate(djProfile.name)
  addCandidate(djProfile.handle)
  if (Array.isArray(djProfile.aliases)) {
    for (const a of djProfile.aliases) addCandidate(a)
  }
  if (!candidates.size) return null

  // Direct person-id match from analyse-flyer's match_entities RPC
  const matchedPeople = extracted?.matches?.people
  if (Array.isArray(matchedPeople) && djProfile.id) {
    for (const mp of matchedPeople) {
      if (mp?.matched?.id === djProfile.id || mp?.person_id === djProfile.id) return true
      if (Array.isArray(mp?.candidates) && mp.candidates.some(c => c?.id === djProfile.id)) return true
    }
  }

  const haystackParts = [
    extracted?.performers,
    Array.isArray(extracted?.entertainers) ? extracted.entertainers.join(' ') : '',
    extracted?.title,
    extracted?.description,
    extracted?.special_details,
    extracted?.raw_text,
    Array.isArray(extracted?.hosts) ? extracted.hosts.join(' ') : '',
  ]
  const haystack = ' ' + normalizeMatchText(haystackParts.filter(Boolean).join(' ')) + ' '
  if (haystack.trim().length === 0) return false

  for (const cand of candidates) {
    if (haystack.includes(' ' + cand + ' ')) return true
    // Also allow tight handle match without spaces (e.g. "@djthinman" vs "dj thinman")
    const compactCand = cand.replace(/\s+/g, '')
    if (compactCand.length >= 4 && haystack.replace(/\s+/g, '').includes(compactCand)) return true
  }
  return false
}

// Compare YYYY-MM-DD against today in Detroit (America/Detroit).
export function todayDetroitYmd(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Detroit',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now)
    const y = parts.find(p => p.type === 'year')?.value
    const m = parts.find(p => p.type === 'month')?.value
    const d = parts.find(p => p.type === 'day')?.value
    if (y && m && d) return `${y}-${m}-${d}`
  } catch { /* fallback */ }
  return now.toISOString().slice(0, 10)
}

export function isPastEventDate(dateStr, now = new Date()) {
  const s = String(dateStr || '').trim()
  if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return false
  const day = s.slice(0, 10)
  if (day === '1970-01-01') return false
  return day < todayDetroitYmd(now)
}

// Strictly extract flyer fields without EVER defaulting a missing price to "Free".
export function sanitizeBatchFields(extracted) {
  const e = extracted && typeof extracted === 'object' ? extracted : {}
  const str = (v, max = 300) => {
    if (Array.isArray(v)) return v.map(x => String(x || '').trim()).filter(Boolean).join(', ').slice(0, max) || null
    const s = String(v ?? '').trim()
    return s ? s.slice(0, max) : null
  }
  const rawDate = str(e.event_date || e.date, 32)
  const eventDate = rawDate && /^\d{4}-\d{2}-\d{2}/.test(rawDate) && rawDate.slice(0, 10) !== '1970-01-01'
    ? rawDate.slice(0, 10)
    : null
  // Preserve printed price text only if explicitly read; never infer "Free"
  const rawPrice = str(e.ticket_price_raw || e.ticket_price || e.price, 120)
  return {
    title: str(e.title, 200),
    event_date: eventDate,
    start_time: str(e.start_time, 40),
    end_time: str(e.end_time, 40),
    venue: str(e.venue, 200),
    venue_address: str(e.venue_address, 300),
    performers: str(e.performers || e.entertainers, 500),
    promoter: str(e.promoter || e.organizers, 200),
    description: str(e.description, 1000),
    ticket_price_raw: rawPrice,
  }
}

export function buildBatchNotificationText(batchId, items) {
  const total = items.length
  const ready = items.filter(i => i.status === 'ready').length
  const failed = items.filter(i => i.status === 'failed').length
  const dups = items.filter(i => i.status === 'ready' && i.duplicate_event_id).length
  const missing = items.filter(i => i.status === 'ready' && (!i.title || !i.event_date || !(i.venue || i.venue_address))).length
  const title = total === 1
    ? (failed === 1 ? 'Flyer analysis failed' : 'Your flyer is ready to review')
    : `Your ${total} flyers are ready to review`
  const parts = []
  if (ready) parts.push(`${ready} ready`)
  if (dups) parts.push(`${dups} already on the site`)
  if (missing) parts.push(`${missing} missing details`)
  if (failed) parts.push(`${failed} failed`)
  const body = (parts.length ? parts.join(' · ') : 'Open to review and confirm') + ' — tap to review before publishing.'
  return { title, body, url: `/dj/flyers?batch=${batchId}` }
}

function isAllowedFlyerUrl(url) {
  try {
    const u = new URL(String(url || ''))
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return host.endsWith('.supabase.co') || host.endsWith('.r2.dev') || host.endsWith('highenergy.app') || host.includes('cloudflarestorage.com')
  } catch {
    return false
  }
}

// Service-role REST helpers for dj_flyer_batches / dj_flyer_batch_items / notifications / push_subscriptions
function makeRest(serviceKey, fetchImpl) {
  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'content-type': 'application/json',
  }
  return {
    async select(table, query) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}?${query}`, { headers })
      if (!r.ok) throw new Error(`select ${table} failed (${r.status})`)
      return r.json()
    },
    async insert(table, rows) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(rows),
      })
      if (!r.ok) {
        const t = await r.text().catch(() => '')
        throw new Error(`insert ${table} failed (${r.status}) ${t.slice(0, 160)}`)
      }
      return r.json()
    },
    async patch(table, query, body) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/${table}?${query}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(body),
      })
      if (!r.ok) throw new Error(`patch ${table} failed (${r.status})`)
      return r.json()
    },
    async rpc(fn, body) {
      const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body || {}),
      })
      if (!r.ok) {
        const t = await r.text().catch(() => '')
        throw new Error(`rpc ${fn} failed (${r.status}) ${t.slice(0, 160)}`)
      }
      return r.json()
    },
  }
}

async function analyzeSingleItem(item, { userToken, djProfile, rest, fetchImpl }) {
  await rest.patch('dj_flyer_batch_items', `id=eq.${item.id}`, {
    status: 'analyzing',
    updated_at: new Date().toISOString(),
  })

  // 1. Download flyer image bytes and compute SHA-256 fingerprint
  const imgRes = await fetchImpl(item.flyer_url, { signal: AbortSignal.timeout(15_000) })
  if (!imgRes.ok) throw new Error(`Could not read uploaded flyer (${imgRes.status})`)
  const buf = Buffer.from(await imgRes.arrayBuffer())
  if (buf.length < 32) throw new Error('Uploaded image was empty')
  const mimeType = (imgRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim()
  const flyerHash = createHash('sha256').update(buf).digest('hex')

  // 2. Call analyse-flyer Supabase Edge Function using the caller's JWT
  const afRes = await fetchImpl(`${SUPABASE_URL}/functions/v1/analyse-flyer`, {
    method: 'POST',
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${userToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      imageBase64: buf.toString('base64'),
      mimeType,
    }),
    signal: AbortSignal.timeout(60_000),
  })
  const extracted = await afRes.json().catch(() => ({}))
  if (!afRes.ok) {
    throw new Error(extracted?.error || `Flyer analysis failed (${afRes.status})`)
  }

  const fields = sanitizeBatchFields(extracted)
  // Partial flyer address -> full address from the printed city/state and venues / earlier events already saved.
  try {
    const cands = []
    const num = String(fields.venue_address || '').trim().match(/^(\d+)/)?.[1]
    const tok = String(fields.venue || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(t => t.length >= 3).sort((a, b) => b.length - a.length)[0]
    if (num) {
      cands.push(...(await rest.select('venues', `street_number=eq.${num}&select=name,address,city,state,aliases&limit=20`).catch(() => [])))
      cands.push(...(await rest.select('events', `venue_address=ilike.${num}%20*&select=venue,venue_address&limit=60`).catch(() => [])).map(e => ({ name: e.venue, address: e.venue_address })))
    }
    if (tok) {
      cands.push(...(await rest.select('venues', `name=ilike.*${encodeURIComponent(tok)}*&select=name,address,city,state,aliases&limit=30`).catch(() => [])))
      cands.push(...(await rest.select('events', `venue=ilike.*${encodeURIComponent(tok)}*&venue_address=not.is.null&select=venue,venue_address&limit=60`).catch(() => [])).map(e => ({ name: e.venue, address: e.venue_address })))
    }
    const done = completeVenueAddress({ venue: fields.venue, venue_address: fields.venue_address, city: extracted?.city, state: extracted?.state }, cands)
    if (done.changed && done.venue_address) fields.venue_address = done.venue_address
  } catch { /* keep the address as read */ }
  const isPast = isPastEventDate(fields.event_date)
  const djNameFound = checkDjNameOnFlyer(extracted, djProfile)

  // 3. Check for duplicate existing events on the site
  let duplicateEventId = null
  let duplicateMatch = null
  try {
    const dups = await rest.rpc('dj_find_duplicate_events', {
      p_flyer_hash: flyerHash,
      p_event_date: fields.event_date,
      p_title: fields.title,
      p_venue: fields.venue,
    })
    if (Array.isArray(dups) && dups.length > 0) {
      duplicateEventId = dups[0].id || null
      duplicateMatch = dups[0]
    }
  } catch { /* non-fatal */ }

  const [updated] = await rest.patch('dj_flyer_batch_items', `id=eq.${item.id}`, {
    status: 'ready',
    flyer_hash: flyerHash,
    title: fields.title,
    event_date: fields.event_date,
    start_time: fields.start_time,
    end_time: fields.end_time,
    venue: fields.venue,
    venue_address: fields.venue_address,
    performers: fields.performers,
    promoter: fields.promoter,
    description: fields.description,
    ticket_price_raw: fields.ticket_price_raw,
    is_past: isPast,
    dj_name_found: djNameFound,
    duplicate_event_id: duplicateEventId,
    duplicate_match: duplicateMatch,
    extracted_json: extracted,
    error_message: null,
    updated_at: new Date().toISOString(),
  })
  return updated
}

export async function runBatchAnalysis({ batchId, userId, userToken, djProfile, items, env, fetchImpl = fetch }) {
  const serviceKey = env?.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) return
  const rest = makeRest(serviceKey, fetchImpl)

  await rest.patch('dj_flyer_batches', `id=eq.${batchId}`, {
    status: 'analyzing',
    updated_at: new Date().toISOString(),
  }).catch(() => {})

  let analyzed = 0
  let failed = 0
  const finalItems = []

  // Process up to 3 flyers concurrently so large batches stay fast without hitting rate limits
  const queue = [...items]
  const worker = async () => {
    while (queue.length) {
      const item = queue.shift()
      if (!item) break
      try {
        const u = await analyzeSingleItem(item, { userToken, djProfile, rest, fetchImpl })
        analyzed += 1
        finalItems.push(u || { ...item, status: 'ready' })
      } catch (err) {
        failed += 1
        const msg = String(err?.message || err || 'Analysis failed').slice(0, 240)
        await rest.patch('dj_flyer_batch_items', `id=eq.${item.id}`, {
          status: 'failed',
          error_message: msg,
          updated_at: new Date().toISOString(),
        }).catch(() => {})
        finalItems.push({ ...item, status: 'failed', error_message: msg })
      }
      await rest.patch('dj_flyer_batches', `id=eq.${batchId}`, {
        analyzed_count: analyzed,
        failed_count: failed,
        updated_at: new Date().toISOString(),
      }).catch(() => {})
    }
  }
  await Promise.all([worker(), worker(), worker()])

  const finalStatus = analyzed > 0 ? 'ready' : 'failed'
  const note = buildBatchNotificationText(batchId, finalItems)

  await rest.patch('dj_flyer_batches', `id=eq.${batchId}`, {
    status: finalStatus,
    analyzed_count: analyzed,
    failed_count: failed,
    notified_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).catch(() => {})

  // Insert in-app notification
  await rest.insert('notifications', [{
    user_id: userId,
    kind: 'dj_batch_ready',
    title: note.title,
    body: `${note.body} [batch:${batchId}]`,
  }]).catch(() => {})

  // Send Web Push if VAPID keys are configured and the DJ has active push subscriptions
  const vapid = env?.VAPID_PUBLIC_KEY && env?.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT || 'mailto:alerts@highenergy.app' }
    : null
  if (vapid) {
    try {
      const subs = await rest.select('push_subscriptions', `user_id=eq.${userId}&select=endpoint,p256dh,auth`)
      if (Array.isArray(subs) && subs.length) {
        await Promise.all(subs.map(s => sendWebPush(s, {
          title: note.title,
          body: note.body,
          url: note.url,
          tag: `dj-batch-${batchId}`,
        }, vapid, fetchImpl).catch(() => null)))
      }
    } catch { /* non-fatal */ }
  }
}

async function requireDjSubmitter(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new DjBatchError(401, 'sign_in', 'Sign in first')
  let allowed = false
  try {
    allowed = (await userRpc(token, 'he_can_submit_dj_flyer', {}, ctx.fetch)) === true
  } catch {
    throw new DjBatchError(503, 'migration_pending', 'DJ flyer submissions are waiting on database setup.')
  }
  if (!allowed) {
    throw new DjBatchError(403, 'he_cannot_create', 'Only verified DJs, promoters, venues, or admins can submit flyers.')
  }
  return user
}

export async function handleDjBatchStart(req, ctx) {
  if (req.method !== 'POST') throw new DjBatchError(405, 'method_not_allowed', 'POST only')
  const user = await requireDjSubmitter(req, ctx)
  const serviceKey = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) throw new DjBatchError(500, 'not_configured', 'Server configuration missing')

  const body = await readJson(req)
  if (!body || !Array.isArray(body.files) || body.files.length < 1 || body.files.length > MAX_DJ_BATCH_FILES) {
    throw new DjBatchError(400, 'validation', `Pick between 1 and ${MAX_DJ_BATCH_FILES} flyers.`)
  }
  if (body.booked_confirmed !== true) {
    throw new DjBatchError(400, 'validation', 'Confirm that you are booked on these events.')
  }

  for (const f of body.files) {
    if (!f || !isAllowedFlyerUrl(f.url)) {
      throw new DjBatchError(400, 'validation', 'Invalid flyer URL.')
    }
  }

  const rest = makeRest(serviceKey, ctx.fetch)
  const people = await rest.select('people', `auth_user_id=eq.${user.id}&select=id,name,handle,aliases&order=created_at.asc&limit=1`).catch(() => [])
  const djProfile = Array.isArray(people) && people[0] ? people[0] : null

  const [batch] = await rest.insert('dj_flyer_batches', [{
    user_id: user.id,
    dj_person_id: djProfile?.id || null,
    dj_name: djProfile?.name || null,
    booked_confirmed: true,
    status: 'queued',
    total_count: body.files.length,
    analyzed_count: 0,
    failed_count: 0,
    confirmed_count: 0,
  }])

  const itemRows = body.files.map((f, idx) => ({
    batch_id: batch.id,
    user_id: user.id,
    sort_order: idx,
    file_name: String(f.file_name || '').slice(0, 160) || null,
    storage_path: String(f.path || '').slice(0, 300) || null,
    flyer_url: String(f.url),
    status: 'pending',
  }))
  const items = await rest.insert('dj_flyer_batch_items', itemRows)

  const work = runBatchAnalysis({
    batchId: batch.id,
    userId: user.id,
    userToken: user.token,
    djProfile,
    items,
    env: ctx.env,
    fetchImpl: ctx.fetch,
  })
  if (typeof ctx.waitUntil === 'function') {
    ctx.waitUntil(work)
  } else {
    waitUntil(work)
  }

  return { batch, items }
}

export async function handleDjBatchGet(req, ctx) {
  if (req.method !== 'GET') throw new DjBatchError(405, 'method_not_allowed', 'GET only')
  const user = await requireDjSubmitter(req, ctx)
  const serviceKey = ctx.env?.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceKey) throw new DjBatchError(500, 'not_configured', 'Server configuration missing')

  const u = new URL(req.url || '/', 'http://local')
  const id = (req.query?.id || u.searchParams.get('id') || '').trim()
  const rest = makeRest(serviceKey, ctx.fetch)

  if (!id) {
    const batches = await rest.select(
      'dj_flyer_batches',
      `user_id=eq.${user.id}&order=created_at.desc&limit=10`
    )
    return { batches: Array.isArray(batches) ? batches : [] }
  }
  if (!UUID_RE.test(id)) throw new DjBatchError(400, 'validation', 'Invalid batch id')

  const [batch] = await rest.select('dj_flyer_batches', `id=eq.${id}&limit=1`)
  if (!batch) throw new DjBatchError(404, 'not_found', 'Batch not found')
  if (batch.user_id !== user.id) {
    const admin = await userRpc(user.token, 'he_is_admin', {}, ctx.fetch).catch(() => false)
    if (admin !== true) throw new DjBatchError(403, 'forbidden', 'Not your batch')
  }
  const items = await rest.select(
    'dj_flyer_batch_items',
    `batch_id=eq.${batch.id}&order=sort_order.asc`
  )
  return { batch, items: Array.isArray(items) ? items : [] }
}

export async function handleDjBatchConfirm(req, ctx) {
  if (req.method !== 'POST') throw new DjBatchError(405, 'method_not_allowed', 'POST only')
  const user = await requireDjSubmitter(req, ctx)
  const body = await readJson(req)
  const list = Array.isArray(body?.items) ? body.items : (body?.item_id ? [body] : [])
  if (list.length < 1 || list.length > MAX_DJ_BATCH_FILES) {
    throw new DjBatchError(400, 'validation', 'Send 1 to 20 items to confirm.')
  }

  const results = []
  for (const entry of list) {
    if (!entry || !UUID_RE.test(String(entry.item_id || ''))) {
      results.push({ item_id: entry?.item_id || null, ok: false, error: 'Invalid item_id' })
      continue
    }
    try {
      const data = await userRpc(user.token, 'dj_confirm_flyer_item', {
        p_item_id: entry.item_id,
        p_action: String(entry.action || ''),
        p_fields: entry.fields && typeof entry.fields === 'object' ? entry.fields : {},
      }, ctx.fetch)
      results.push({ item_id: entry.item_id, ok: true, ...data })
    } catch (e) {
      results.push({ item_id: entry.item_id, ok: false, error: String(e?.message || e).slice(0, 200) })
    }
  }
  return { results }
}
