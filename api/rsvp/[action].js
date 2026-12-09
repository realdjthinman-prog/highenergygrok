// Free RSVP / reservations: one Vercel function for every /api/rsvp/* action (Hobby allows 12 functions in total, so the actions
// share one file, like api/social/[action].js).
//   POST /api/rsvp/reserve   signed in  { event_id, name, email, party_size?, tier_id? } -> { token, ticket_path, tier_*, ... }. 401 "Sign in first"
//                            without a valid Supabase Bearer token; the account id is stored on the reservation. An account may hold up to 10
//                            reservations per event (5 new ones a minute at most); tier_id picks a ticket tier (the database keeps a snapshot).
//   GET  /api/rsvp/mine      signed in  the caller's own reservations (for /tickets)
//   GET  /api/rsvp/ticket?token=   public  the private ticket (name, party, event facts; never the email)
//   GET  /api/rsvp/guests?event_id=   owner / admin  the guest list + totals
//   POST /api/rsvp/checkin   owner / admin  { token, undo?, event_id? } check a guest in (or undo it); event_id refuses a ticket for another event
// Owner / admin = a signed-in Supabase user for whom he_can_manage(event) is true (the event's owner, or app_admins). That is
// the same check edit_event uses, and it is made in the database as the caller, never in this file.
// The browser never touches the reservations table (RLS on, no policy): every write and read goes through the rsvp_* functions
// with SUPABASE_SERVICE_ROLE_KEY, a server-only env var (the one the other API routes already use). No email is sent.
import { SUPABASE_URL, ANON_KEY, bearer, userFromToken, readJson, sendJson } from '../_lib/supabaseAdmin.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TOKEN = /^[0-9a-f]{32}$/
const STATUS_FOR = { unauthorized: 401, validation: 400, not_found: 404, conflict: 409, closed: 409, full: 409, rate_limited: 429 }
const TIER_ID = /^[A-Za-z0-9_-]{1,64}$/

export class ApiError extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code } }

// One RPC. `key` is the service-role key (apikey + bearer) or, for a user check, the user's token (apikey = anon key).
async function rpc(fetchImpl, key, fn, body, asUser = false) {
  const r = await fetchImpl(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST', headers: { apikey: asUser ? ANON_KEY : key, Authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const text = await r.text()
  let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  if (!r.ok) {
    // the SQL raises "<code>: message"
    const m = /^([a-z_]+):\s*(.*)$/s.exec(String(json?.message || ''))
    if (m && STATUS_FOR[m[1]]) throw new ApiError(STATUS_FOR[m[1]], m[1], m[2])
    // abuse protection (20261222000000): a banned account, and an event that is still waiting for approval (looks like a missing one)
    if (json?.details === 'he_banned') throw new ApiError(403, 'banned', String(json.message || 'This account can’t reserve.'))
    if (json?.details === 'event_not_public') throw new ApiError(404, 'not_found', 'Event not found')
    throw new ApiError(502, 'db_error', `${fn} failed (${r.status})`)
  }
  return json
}

function ctxFor(deps) {
  const env = deps.env || process.env
  const fetchImpl = deps.fetch || fetch
  const log = deps.log || ((o) => console.log(JSON.stringify({ rsvp: true, ...o })))
  const key = env.SUPABASE_SERVICE_ROLE_KEY
  return { env, fetch: fetchImpl, log, svc: key ? (fn, body) => rpc(fetchImpl, key, fn, body) : null }
}
function needSvc(ctx) { if (!ctx.svc) throw new ApiError(500, 'not_configured', 'SUPABASE_SERVICE_ROLE_KEY is not set'); return ctx.svc }

// Signed in AND allowed to manage this event.
async function requireManager(req, ctx, eventId) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  const ok = await rpc(ctx.fetch, token, 'he_can_manage', { p_event_id: eventId }, true).catch(() => false)
  if (ok !== true) throw new ApiError(403, 'forbidden', 'Only the event’s owner or an admin can do this')
  return user
}

// Any signed-in account (verified by Supabase with the caller's token). -> { id, token }
async function requireSignedIn(req, ctx) {
  const token = bearer(req)
  const user = await userFromToken(token, ctx.fetch)
  if (!user) throw new ApiError(401, 'unauthorized', 'Sign in first')
  return user
}

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

const actions = {
  async reserve(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const user = await requireSignedIn(req, ctx)
    const b = await readJson(req)
    if (!b) throw new ApiError(400, 'validation', 'Send JSON')
    if (text(b.website, 200)) throw new ApiError(400, 'validation', 'Could not reserve')   // honeypot: real guests never see this field
    if (!UUID.test(String(b.event_id || ''))) throw new ApiError(400, 'validation', 'Unknown event')
    const party = b.party_size == null || b.party_size === '' ? 1 : Number(b.party_size)
    if (!Number.isInteger(party) || party < 1 || party > 10) throw new ApiError(400, 'validation', 'Party size is 1 to 10')
    const tierId = b.tier_id == null || b.tier_id === '' ? '' : String(b.tier_id)
    if (tierId && !TIER_ID.test(tierId)) throw new ApiError(400, 'validation', 'Pick a ticket')
    const svc = needSvc(ctx)
    // p_tier_id only when a tier was picked, so a reservation without a tier is the same 5-argument call as before
    const out = await svc('rsvp_reserve', { p_event_id: b.event_id, p_name: text(b.name, 200), p_email: text(b.email, 300), p_party_size: party, p_user_id: user.id, ...(tierId ? { p_tier_id: tierId } : {}) })
    return {
      ok: true, token: out.token, name: out.name, party_size: out.party_size, event_id: out.event_id, ticket_path: `/ticket/${out.token}`,
      tier_id: out.tier_id ?? null, tier_name: out.tier_name ?? null, tier_price: out.tier_price ?? null, tier_notes: out.tier_notes ?? null,
    }
  },

  async mine(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const user = await requireSignedIn(req, ctx)
    const list = await needSvc(ctx)('rsvp_mine', { p_user_id: user.id })
    return { reservations: Array.isArray(list) ? list : [] }
  },

  async ticket(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const token = String(new URL(req.url, 'http://local').searchParams.get('token') || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'Ticket not found')
    const t = await needSvc(ctx)('rsvp_ticket', { p_token: token })
    if (!t) throw new ApiError(404, 'not_found', 'Ticket not found')
    return t
  },

  async guests(req, ctx) {
    if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only')
    const eventId = new URL(req.url, 'http://local').searchParams.get('event_id') || ''
    if (!UUID.test(eventId)) throw new ApiError(400, 'validation', 'event_id required')
    await requireManager(req, ctx, eventId)
    const g = await needSvc(ctx)('rsvp_guests', { p_event_id: eventId })
    if (!g) throw new ApiError(404, 'not_found', 'Event not found')
    return g
  },

  async checkin(req, ctx) {
    if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only')
    const b = await readJson(req)
    const token = String(b?.token || '').trim().toLowerCase()
    if (!TOKEN.test(token)) throw new ApiError(404, 'not_found', 'No reservation with that code')
    const svc = needSvc(ctx)
    const t = await svc('rsvp_ticket', { p_token: token })
    if (!t) throw new ApiError(404, 'not_found', 'No reservation with that code')
    // the code belongs to one event: only that event's owner / an admin may check it in, and the answer says which event it is
    await requireManager(req, ctx, t.event.id)
    // the door screen sends the event it is open on, so a ticket for another night is refused instead of checked in
    if (b?.event_id && String(b.event_id).toLowerCase() !== String(t.event.id).toLowerCase()) throw new ApiError(409, 'wrong_event', `That ticket is for ${t.event.title || 'another event'}`)
    const out = await svc('rsvp_checkin', { p_token: token, p_undo: b?.undo === true })
    return { ...out, event_title: t.event.title, event_id: t.event.id }
  },
}

export default async function handler(req, res, deps = {}) {
  const action = String(req.query?.action || new URL(req.url || '/', 'http://local').pathname.split('/').filter(Boolean).pop() || '')
  const fn = Object.hasOwn(actions, action) ? actions[action] : null
  if (!fn) return sendJson(res, 404, { error: 'not_found', message: 'unknown action' })
  const ctx = ctxFor(deps)
  try {
    const out = await fn(req, ctx)
    return sendJson(res, 200, out)
  } catch (e) {
    if (e instanceof ApiError) return sendJson(res, e.status, { error: e.code, message: e.message })
    ctx.log({ action, error: String(e?.message || e).slice(0, 300) })
    return sendJson(res, 500, { error: 'server_error', message: 'Something went wrong' })
  }
}
