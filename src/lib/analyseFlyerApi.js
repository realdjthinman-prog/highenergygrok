// The one call that reads a flyer (the analyse-flyer edge function). Used by the Create page and by "Add a flyer" on an
// existing event, so both read a flyer the same way and fail the same way (see friendlyCreateError in createErrors.js).
//
// Public anon key (same one as src/lib/supabase.js); not a secret.
import { readKey, sessionGet, sessionPut, userOf } from './analyseCache.js'

export const ANALYSE_URL = 'https://amcigukirevotwxzjlxq.supabase.co/functions/v1/analyse-flyer'
export const ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFtY2lndWtpcmV2b3R3eHpqbHhxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYyMjUwNjEsImV4cCI6MjExMTgwMTA2MX0.DLDRTK-UClUhHWiVNV2yNPXPedlI1ul4Y9puQSgCJxA'

// POST the prepared frames (buildAnalyseRequest) and return the parsed analysis.
// body.event_id (optional): the event whose manager is reading a flyer for it (lets owners without a promoter / venue role through the gate).
// Same file again in this tab (e.g. a save failed after the read): the earlier answer comes back from sessionStorage with no call
// (data.cached = true, data.cached_from = 'session'). Otherwise the server may answer from its own cache (data.cached = true) when the
// same bytes were read before. forceRefresh: true skips both and makes the server read again (it replaces the stored answer).
// Throws Error with .status and, for the gate answers, .code in sign_in | he_cannot_create | gate_unavailable.
export async function callAnalyseFlyer({ body, accessToken, signal, fetchImpl = fetch, forceRefresh = false, storage } = {}) {
  const user = userOf(accessToken)
  const key = user ? await readKey(body, user).catch(() => null) : null // signed in only (the answer carries this user's moderation read_id)
  const opts = storage ? { storage } : {}
  if (key && !forceRefresh) {
    const hit = sessionGet(key, opts)
    if (hit) return { ...hit, cached: true, cached_from: 'session' }
  }
  const res = await fetchImpl(ANALYSE_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${accessToken || ANON_KEY}`, // the user's JWT (analyse-flyer can require it)
      'apikey': ANON_KEY,
    },
    body: JSON.stringify(forceRefresh ? { ...body, force_refresh: true } : body),
    signal,
  })
  const text = await res.text()
  if (!res.ok) {
    // role gate (analyse-flyer): 401 sign_in / 403 he_cannot_create / 503 gate_unavailable
    // Grok failures (502): grok_auth / grok_quota / grok_rate_limit / grok_unavailable
    let code = ''; try { code = JSON.parse(text)?.code || '' } catch { /* not JSON */ }
    throw Object.assign(new Error(`Function returned ${res.status}: ${text}`), { status: res.status, code: /^(sign_in|he_cannot_create|gate_unavailable|grok_auth|grok_quota|grok_rate_limit|grok_unavailable)$/.test(code) ? code : undefined })
  }
  let data
  try { data = JSON.parse(text) } catch { throw new Error(`Unreadable answer from analyse-flyer: ${text.slice(0, 300)}`) }
  if (data.error) throw new Error(data.error)
  if (key) sessionPut(key, data, opts)
  return data
}
