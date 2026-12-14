// The browser side of the featured-events actions in api/rsvp/[action].js (api/_lib/featuredActions.js).
// loadFeatured() never throws and never logs: any problem (offline, the SQL not applied yet, local dev without /api) = nothing featured.
import { supabase } from './supabase'

const EMPTY = Object.freeze({ ids: new Set(), pricePerDayCents: 0, currency: 'usd' })
let cache = null   // { at, p } one request per 60 s for the feed, the calendar and the landing pages

export function loadFeatured({ fresh = false, timeoutMs = 2500 } = {}) {
  if (!fresh && cache && Date.now() - cache.at < 60000) return cache.p
  const p = (async () => {
    if (typeof fetch !== 'function') return EMPTY
    const ctl = typeof AbortController === 'function' ? new AbortController() : null
    const t = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : 0
    try {
      const r = await fetch(`/api/rsvp/featured${fresh ? '?fresh=1' : ''}`, ctl ? { signal: ctl.signal } : {})
      if (!r.ok || !String(r.headers.get('content-type') || '').includes('json')) return EMPTY
      const j = await r.json()
      return { ids: new Set(Array.isArray(j?.ids) ? j.ids : []), pricePerDayCents: Number(j?.price_per_day_cents) || 0, currency: j?.currency || 'usd' }
    } catch { return EMPTY } finally { clearTimeout(t) }
  })()
  if (!fresh) cache = { at: Date.now(), p }
  return p
}
export const forgetFeatured = () => { cache = null }

export class FeaturedError extends Error { constructor(code, message, status) { super(message || code); this.code = code; this.status = status } }
async function call(action, { method = 'GET', body } = {}) {
  const { data } = await supabase.auth.getSession()
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${data?.session?.access_token || ''}` }
  let res
  try { res = await fetch(`/api/rsvp/${action}`, { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body || {}) } : {}) }) } catch {
    throw new FeaturedError('network', 'Could not reach the server. Check your connection and try again.', 0)
  }
  const j = await res.json().catch(() => null)
  if (!res.ok) throw new FeaturedError(j?.error || 'error', j?.message || 'Something went wrong', res.status)
  return j
}
export const startFeature = (eventId, startDay, endDay) => call('featured-start', { method: 'POST', body: { event_id: eventId, start_day: startDay, end_day: endDay } })
export const cancelFeature = (id) => call('featured-cancel', { method: 'POST', body: { id } })
export const myFeatures = () => call('featured-mine')
export const adminFeatured = () => call('featured-admin')
export const adminSetFeaturedPrice = (cents) => call('featured-admin', { method: 'POST', body: { op: 'price', cents } })
export const adminStopFeature = (id) => call('featured-admin', { method: 'POST', body: { op: 'stop', id } })
