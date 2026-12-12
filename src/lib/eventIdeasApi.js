// RPC wrappers for the admin concept ideas (supabase/migrations/20261225000000_event_ideas.sql, 20261227000000_event_ideas_seed.sql)
// and the one admin route /api/admin/ideas?action=... (seed, batch, flyer, publish). Admins only: the database refuses others.
import { supabase } from './supabase'

async function rpc(name, args) {
  const res = await supabase.rpc(name, args)
  if (res.error) throw res.error
  return res.data
}
export const listEventIdeas = (status = null, limit = 60) => rpc('admin_list_event_ideas', { p_status: status, p_limit: limit })
export const updateEventIdea = (id, status = null, patch = null) => rpc('admin_update_event_idea', { p_id: id, p_status: status, p_patch: patch })
export const eventIdeaOptions = () => rpc('admin_event_idea_options', {})
// -> { status: 'exists' | 'near' | 'created', person | venue, candidates? }
export const createIdeaPerson = (name, type = 'dj', force = false) => rpc('admin_create_idea_person', { p_name: name, p_type: type, p_force: force })
export const createIdeaVenue = ({ name, address, city, state }, force = false) =>
  rpc('admin_create_idea_venue', { p_name: name, p_address: address || null, p_city: city || null, p_state: state || null, p_force: force })

export class IdeasApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code }
}
// timeoutMs: the browser gives up after this long (the flyer call can legitimately take ~100 s; the server saves the flyer even if we have left).
async function ideasAction(action, body, { timeoutMs } = {}) {
  const { data } = await supabase.auth.getSession()
  let res
  try {
    res = await fetch(`/api/admin/ideas?action=${encodeURIComponent(action)}`, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${data?.session?.access_token || ''}` },
      body: JSON.stringify(body || {}),
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    })
  } catch (e) { throw new IdeasApiError(0, e?.name === 'TimeoutError' ? 'client_timeout' : 'network', e?.message) }
  const j = await res.json().catch(() => null)
  if (!res.ok) { const e = new IdeasApiError(res.status, j?.error || 'error', j?.message); if (j?.retry_after) e.retryAfter = j.retry_after; if (j?.event_id) e.eventId = j.event_id; throw e }
  return j
}
/** -> { id, idea, warnings, locked, from_description } */
export const seedIdea = (seed) => ideasAction('seed', { seed })
/** -> { ids, accepted, topped_up, rejected } */
export const generateIdeaBatch = (count = 3) => ideasAction('batch', { count })
/** { id, style?: 'ref:<event id>' | 'preset:<key>', text?: 'full' | 'artwork', format?: 'portrait' | 'story' | 'square' }
 *  -> { id, url, key, width, height, style, text, format, model, prompt, saved, idea? } */
export const FLYER_CLIENT_TIMEOUT_MS = 125000   // a little over the server's 120 s limit
export const generateIdeaFlyer = (args) => ideasAction('flyer', args, { timeoutMs: FLYER_CLIENT_TIMEOUT_MS })
/** { id, flyer_url?, force? } -> { action: 'drafted' | 'already', event_id, hidden, idea? }; 409 'match' carries e.eventId */
export const publishIdeaDraft = (args) => ideasAction('publish', args)
/** Concept flyers: { id, facts, avoid?: [{ template, name }] } -> { concepts: [x3 with preview], source, tags, history } (Grok pitch + small vector previews) */
export const pitchIdeaConcepts = (args) => ideasAction('concepts', args, { timeoutMs: 60000 })
/** Saved photo / logo per lineup person + the venue logo, and whether this admin may overwrite them ({ available: false } before SQL 20270102000000). */
export const ideaPeopleMedia = (args) => ideasAction('people_media', args, { timeoutMs: 15000 })
