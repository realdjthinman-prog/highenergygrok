// Door links: any phone can run the door for one event / pay link without an account. The host opens a link (/d/<token>) and has a
// 6-digit one-time code e-mailed to a staffer; the staffer's phone trades link + code for a door session kept in an httpOnly, Secure,
// SameSite=Strict cookie (he_door, Path=/api/rsvp). The database (supabase/deploy/door-links/door_links.sql) stores only sha256 hashes of
// the codes and session keys and a masked e-mail. A staff request must also carry the header "x-door: 1" (a cross-site page can't add it
// without a CORS preflight this API never grants); with that header ONLY the door session counts, never a bearer token.
// A door session can: scan, admit / refuse, undo its own check-in within 10 minutes, admit offline from the stripped staff list, and
// take payment only when the host turned that on for the link. Every other action needs a signed-in account, which a door phone has not.
// No answer to a staff session carries an e-mail, a full name, a view id, an amount (except what a guest owes, when payment is on) or a total.
import { createHash, randomBytes, randomInt } from 'node:crypto'
import { sendEmail, esc } from './email.js'
import { allow, clientIp } from './rateLimit.js'

export const DOOR_COOKIE = 'he_door'
export const DOOR_TOKEN = /^[A-Za-z0-9_-]{22,64}$/
const SESSION_KEY = /^[A-Za-z0-9_-]{43}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/
// the actions a door session may call (everything else answers it exactly as it answers an anonymous caller)
export const DOOR_ACTIONS = ['scan', 'admit', 'refuse', 'collect', 'undo', 'guests', 'door-session', 'door-signout', 'door-charge-create', 'door-charge-status', 'door-charge-cancel', 'door-charge-admit']

export const sha256 = (s) => createHash('sha256').update(String(s), 'utf8').digest('hex')
export const newDoorToken = () => randomBytes(16).toString('base64url')        // 22 characters
export const newSessionKey = () => randomBytes(32).toString('base64url')       // 43 characters
export const newDoorCode = () => String(randomInt(0, 1000000)).padStart(6, '0')
export const codeHash = (token, code) => sha256(token + ':' + code)

// "jo@gmail.com" -> "j…@g…" (all the host and the database ever keep of a staffer's address)
export function maskEmail(email) {
  const [u = '', d = ''] = String(email || '').trim().split('@')
  return (u[0] || '?') + '…@' + (d[0] || '?') + '…'
}
export function cleanName(v) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40) : ''
}
export function deviceLabel(ua) {
  const s = String(ua || '')
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android' : /Mac OS X/.test(s) ? 'Mac' : /Windows/.test(s) ? 'Windows' : 'Phone'
  const br = /CriOS|Chrome\//.test(s) && !/Edg\//.test(s) ? 'Chrome' : /FxiOS|Firefox\//.test(s) ? 'Firefox' : /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/.test(s) ? 'Samsung' : /Safari\//.test(s) ? 'Safari' : ''
  return (br ? os + ' · ' + br : os).slice(0, 80)
}

const header = (req, n) => { const h = req?.headers || {}; return String((typeof h.get === 'function' ? h.get(n) : h[n]) || '') }
export const isDoorReq = (req) => header(req, 'x-door').trim() === '1'
export function readCookie(req, name) {
  for (const part of header(req, 'cookie').split(';')) {
    const i = part.indexOf('=')
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim()
  }
  return ''
}
export function doorCookie(key, maxAgeSec) {
  return DOOR_COOKIE + '=' + key + '; Path=/api/rsvp; Max-Age=' + Math.max(60, Math.floor(maxAgeSec)) + '; HttpOnly; Secure; SameSite=Strict'
}
export const clearDoorCookie = () => DOOR_COOKIE + '=; Path=/api/rsvp; Max-Age=0; HttpOnly; Secure; SameSite=Strict'

// ── what a staff phone may see ──
const DEAL_WORD = { paid: 'Paid', paid_discount: 'Paid', collected: 'Paid in person', free: 'Free', comp: 'Comp', reserved_owes: 'Not paid yet', refunded: 'Refunded' }
// a scan answer (presentScan) for a door session: no counts, no view id, no paid amounts; what's owed and "collect" only with payment on
export function staffScan(out, allowCollect = false) {
  if (!out || typeof out !== 'object') return out
  const s = out.seat
  const d = out.deal || { kind: 'none' }
  const tier = s?.tier?.name || ''
  const deal = d.kind === 'none' ? { kind: 'none', line: '', detail: '', owes_cents: null }
    : allowCollect && d.kind === 'reserved_owes' ? { kind: d.kind, line: d.line || '', detail: tier, owes_cents: Number(d.owes_cents) || 0 }
    : { kind: d.kind, line: DEAL_WORD[d.kind] || '', detail: tier, owes_cents: null }
  const r = {
    scan_id: out.scan_id ?? null, result: out.result, tone: out.tone, title: out.title, subtitle: out.subtitle ?? null,
    seat: s ? { seat_id: s.seat_id ?? null, seat_label: s.seat_label ?? null, status: s.status ?? null, tier: s.tier ? { id: s.tier.id ?? null, name: tier } : null } : null,
    holder_short: out.holder_short ?? null, holder_photo_url: null,
    deal,
    entry: out.entry ? { state: out.entry.state, entries: out.entry.entries, first_at: out.entry.first_at ?? null, last_at: out.entry.last_at ?? null, minutes_since_last: out.entry.minutes_since_last ?? null } : null,
    actions: (Array.isArray(out.actions) ? out.actions : []).filter((a) => allowCollect || a !== 'collect'),
    counts: null,
    context: out.context ? { id: out.context.id ?? null, kind: out.context.kind ?? null, title: out.context.title ?? '' } : null,
    // group check-in carries only counts and seat ids (no names or amounts)
    ...(out.group && typeof out.group === 'object' ? { group: { ...(out.group.left != null ? { left: Number(out.group.left) || 0 } : {}), ...(out.group.admitted != null ? { admitted: Number(out.group.admitted) || 0 } : {}), ...(out.group.total != null ? { total: Number(out.group.total) || 0 } : {}), seat_ids: Array.isArray(out.group.seat_ids) ? out.group.seat_ids : [] } } : {}),
    ...(Array.isArray(out.group_admitted) ? { group_admitted: out.group_admitted } : {}),
    legacy_seats: Array.isArray(out.legacy_seats) ? out.legacy_seats.map((x) => ({ seat_id: x?.seat_id ?? null, seat_label: x?.seat_label ?? null, holder_short: x?.holder_short ?? null, status: x?.status ?? null })) : null,
    offline: out.offline === true, manual: out.manual === true, staff: true,
  }
  if (out.event) r.event = { kind: out.event.kind ?? null, title: out.event.title ?? '', event_date: out.event.event_date ?? null, flyer_url: null }
  if ('admitted_at' in out) r.admitted_at = out.admitted_at ?? null
  if (typeof out.replayed === 'boolean') r.replayed = out.replayed
  return r
}
// tkt_guests_staff's answer, re-whitelisted here (defence in depth): short names, ticket type, status, entry; owed amount only with payment on
export function staffGuests(g, allowCollect = false) {
  const e = g?.event, l = g?.link
  return {
    event: e ? { id: e.id ?? null, title: e.title ?? '', event_date: e.event_date ?? null, event_tz: e.event_tz ?? null } : null,
    link: l ? { id: l.id ?? null, title: l.title ?? '', date: l.date ?? null } : null,
    counts: null, by_tier: [], staff: true, allow_collect: !!allowCollect,
    guests: (Array.isArray(g?.guests) ? g.guests : []).map((x) => ({
      seat_id: x?.seat_id ?? null, holder_short: x?.holder_short ?? null, name: x?.holder_short ?? null,
      tier_name: x?.tier_name ?? null, seat_label: x?.seat_label ?? null, status: x?.status ?? null,
      entry: x?.entry ? { state: x.entry.state ?? null, entries: x.entry.entries ?? 0, last_at: x.entry.last_at ?? null } : null,
      ...(allowCollect && Number.isFinite(Number(x?.owes_cents)) ? { owes_cents: Number(x.owes_cents) } : {}),
    })),
  }
}

// The door session of this request (cookie + x-door), or a 401 the staff screen reads as "signed out" (it then clears its offline list).
export async function doorSession(req, ctx, { ApiError, needSvc }) {
  const out = () => { const e = new ApiError(401, 'door_signed_out', 'This phone is signed out of the door. Ask the host for a new code.'); e.extra = { door: 'signed_out' }; return e }
  const key = readCookie(req, DOOR_COOKIE)
  if (!SESSION_KEY.test(key)) throw out()
  let s
  try { s = await needSvc(ctx)('door_session_check', { p_session_hash: sha256(key) }) } catch (e) {
    if (e instanceof ApiError && (e.code === 'db_error' || e.code === 'not_found')) throw out()
    throw e
  }
  if (!s || !UUID.test(String(s.session_id || ''))) throw out()
  if (!allow('door-session:' + s.session_id, 300, 60_000)) throw new ApiError(429, 'rate_limited', 'Too many requests. Slow down.')
  return s
}

const ctxOf = (b) => {
  const ev = String(b?.event_id || ''), ln = String(b?.link_id || '')
  if (UUID.test(ev) === UUID.test(ln)) return null
  return UUID.test(ev) ? { kind: 'event', id: ev } : { kind: 'link', id: ln }
}

// h: { ApiError, needSvc, readJson, siteOrigin, requireHost(req, ctx, kind, id) }
export function makeDoorActions(h) {
  const { ApiError, needSvc, readJson, siteOrigin, requireHost } = h
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const get = (req) => { if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only') }
  const body = async (req) => { const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'Send JSON'); return b }
  const q = (req) => new URL(req.url || '/', 'http://local').searchParams
  const need = (c) => { if (!c) throw new ApiError(400, 'validation', 'event_id or link_id required'); return c }
  const host = async (req, ctx, c) => {
    if (isDoorReq(req)) throw new ApiError(403, 'forbidden', 'Only the host can do this')
    return requireHost(req, ctx, c.kind, c.id)
  }
  const doorUrl = (req, ctx, token) => siteOrigin(req, ctx.env) + '/d/' + token
  const withUrl = (req, ctx, st) => (st?.link?.token ? { ...st, link: { ...st.link, url: doorUrl(req, ctx, st.link.token) } } : st)
  // the door SQL is not applied yet: the host sheet hides itself instead of erroring
  const pending = (e) => { if (e instanceof ApiError && e.code === 'db_error') return { pending: true }; throw e }

  return {
    // host: the door link of this event / pay link, its phones and the codes still waiting
    async 'door-links'(req, ctx) {
      get(req)
      const sp = q(req), c = need(ctxOf({ event_id: sp.get('event_id'), link_id: sp.get('link_id') }))
      await host(req, ctx, c)
      try { return withUrl(req, ctx, await needSvc(ctx)('door_links_state', { p_ctx_kind: c.kind, p_ctx_id: c.id })) } catch (e) { return pending(e) }
    },
    async 'door-open'(req, ctx) {
      post(req)
      const b = await body(req), c = need(ctxOf(b))
      const user = await host(req, ctx, c)
      return withUrl(req, ctx, await needSvc(ctx)('door_link_open', { p_ctx_kind: c.kind, p_ctx_id: c.id, p_by: user.id, p_token: newDoorToken() }))
    },
    async 'door-set'(req, ctx) {
      post(req)
      const b = await body(req), c = need(ctxOf(b))
      if (!UUID.test(String(b.door_link_id || ''))) throw new ApiError(400, 'validation', 'door_link_id required')
      if (typeof b.allow_collect !== 'boolean') throw new ApiError(400, 'validation', 'allow_collect is true or false')
      await host(req, ctx, c)
      return withUrl(req, ctx, await needSvc(ctx)('door_link_set', { p_link_id: b.door_link_id, p_ctx_kind: c.kind, p_ctx_id: c.id, p_allow_collect: b.allow_collect }))
    },
    // turn the link off: every phone is signed out (and wipes its offline list on its next request), waiting codes die
    async 'door-off'(req, ctx) {
      post(req)
      const b = await body(req), c = need(ctxOf(b))
      if (!UUID.test(String(b.door_link_id || ''))) throw new ApiError(400, 'validation', 'door_link_id required')
      await host(req, ctx, c)
      return needSvc(ctx)('door_link_revoke', { p_link_id: b.door_link_id, p_ctx_kind: c.kind, p_ctx_id: c.id })
    },
    async 'door-phone-off'(req, ctx) {
      post(req)
      const b = await body(req), c = need(ctxOf(b))
      if (!UUID.test(String(b.session_id || ''))) throw new ApiError(400, 'validation', 'session_id required')
      await host(req, ctx, c)
      return withUrl(req, ctx, await needSvc(ctx)('door_session_revoke', { p_session_id: b.session_id, p_ctx_kind: c.kind, p_ctx_id: c.id }))
    },
    // host: e-mail a one-time code to a staffer. The code goes only into that e-mail; the host's screen gets the masked address.
    async 'door-send-code'(req, ctx) {
      post(req)
      const b = await body(req), c = need(ctxOf(b))
      if (!UUID.test(String(b.door_link_id || ''))) throw new ApiError(400, 'validation', 'door_link_id required')
      const email = String(b.email || '').trim().toLowerCase()
      // e-mail is optional: without one the code is only shown on the host's screen (host-only endpoint)
      if (email && (email.length > 254 || !EMAIL.test(email))) throw new ApiError(400, 'validation', 'That e-mail doesn’t look right')
      const name = cleanName(b.name)
      const user = await host(req, ctx, c)
      if (!allow('door-code:' + user.id, 20, 60 * 60_000)) throw new ApiError(429, 'rate_limited', 'Too many codes. Try again later.')
      const code = newDoorCode()
      const st = await needSvc(ctx)('door_links_state', { p_ctx_kind: c.kind, p_ctx_id: c.id })
      const token = st?.link?.id === b.door_link_id ? st.link.token : null
      if (!token) throw new ApiError(404, 'not_found', 'Open the door link first')
      const made = await needSvc(ctx)('door_code_new', { p_link_id: b.door_link_id, p_ctx_kind: c.kind, p_ctx_id: c.id, p_code_hash: codeHash(token, code),
        p_email_masked: email ? maskEmail(email) : 'shown on screen', p_name: name || null, p_by: user.id })
      const title = made?.ctx?.title || 'the event'
      const url = doorUrl(req, ctx, token)
      if (!email) return { sent: false, shown: true, code, url, to: null, staff_name: name || null, expires_at: made?.expires_at ?? null }
      const hi = name ? 'Hi ' + name + ',' : 'Hi,'
      const sent = await sendEmail({
        to: email,
        subject: 'Your door code for ' + title,   // never the code itself: a skipped send logs the subject
        text: hi + '\n\nYou were added to the door for ' + title + '.\n\n1. Open ' + url + ' on the phone you will scan with.\n2. Enter this code: ' + code +
          '\n\nThe code works once, on one phone, for 10 minutes. Do not share it. The phone stays signed in until 6 hours after the event ends.\n\nHigh Energy Events',
        html: '<p>' + esc(hi) + '</p><p>You were added to the door for <b>' + esc(title) + '</b>.</p><p>1. Open <a href="' + esc(url) + '">' + esc(url) +
          '</a> on the phone you will scan with.<br>2. Enter this code:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">' + esc(code) +
          '</p><p>The code works once, on one phone, for 10 minutes. Do not share it. The phone stays signed in until 6 hours after the event ends.</p><p>High Energy Events</p>',
        idempotencyKey: made?.code_id ? 'door-code-' + made.code_id : undefined,
      }, { env: ctx.env, fetch: ctx.fetch })
      if (!sent?.ok) {
        if (sent?.skipped === 'no_resend_key') throw new ApiError(503, 'email_off', 'E-mail is not set up on the server, so no code was sent')
        throw new ApiError(502, 'email_failed', 'The e-mail did not go out. Try again.')
      }
      return { sent: true, shown: true, code, url, to: maskEmail(email), staff_name: name || null, expires_at: made?.expires_at ?? null }
    },
    async 'door-activity'(req, ctx) {
      get(req)
      const sp = q(req), c = need(ctxOf({ event_id: sp.get('event_id'), link_id: sp.get('link_id') }))
      await host(req, ctx, c)
      try { return await needSvc(ctx)('door_activity', { p_ctx_kind: c.kind, p_ctx_id: c.id }) } catch (e) { return pending(e) }
    },

    // public: what /d/<token> shows before the code (the event's title and date, whether the link still works)
    async 'door-public'(req, ctx) {
      get(req)
      const token = String(q(req).get('token') || '')
      if (!DOOR_TOKEN.test(token)) throw new ApiError(404, 'not_found', 'This door link doesn’t work')
      if (!allow('door-public:' + (clientIp(req) || 'x'), 60, 10 * 60_000)) throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a few minutes.')
      let p
      try { p = await needSvc(ctx)('door_link_public', { p_token: token }) } catch (e) {
        if (e instanceof ApiError && e.code === 'db_error') throw new ApiError(404, 'not_found', 'This door link doesn’t work')
        throw e
      }
      if (!p) throw new ApiError(404, 'not_found', 'This door link doesn’t work')
      let signedIn = false
      const key = readCookie(req, DOOR_COOKIE)
      if (SESSION_KEY.test(key)) {
        const s = await needSvc(ctx)('door_session_check', { p_session_hash: sha256(key) }).catch(() => null)
        signedIn = !!s && s.link_id === p.link_id
      }
      const t = p.ctx || {}
      return { state: p.state, locked_until: p.locked_until ?? null, signed_in: signedIn,
        ctx: { kind: p.ctx_kind, title: t.title ?? '', event_date: t.event_date ?? null, start_time: t.start_time ?? null, venue: t.venue ?? null } }
    },
    // public: link + code -> a door session (cookie). The database counts wrong codes (5 burn a code, 20 an hour lock the link 15 min).
    async 'door-redeem'(req, ctx, res) {
      post(req)
      const b = await body(req)
      const token = String(b.token || ''), code = String(b.code || '').replace(/\D/g, '')
      if (!DOOR_TOKEN.test(token)) throw new ApiError(404, 'not_found', 'This door link doesn’t work')
      if (code.length !== 6) throw new ApiError(400, 'bad_code', 'Enter the 6-digit code from the e-mail')
      if (!allow('door-redeem:' + (clientIp(req) || 'x'), 30, 15 * 60_000) || !allow('door-redeem-t:' + token, 60, 15 * 60_000)) {
        throw new ApiError(429, 'rate_limited', 'Too many tries. Wait a few minutes.')
      }
      const key = newSessionKey()
      const r = await needSvc(ctx)('door_redeem', { p_token: token, p_code_hash: codeHash(token, code), p_session_hash: sha256(key), p_device: deviceLabel(header(req, 'user-agent')) })
      if (!r?.ok) {
        const err = r?.error
        if (err === 'locked') { const e = new ApiError(429, 'locked', 'Too many wrong codes. This link is paused for 15 minutes.'); e.extra = { locked_until: r.locked_until ?? null }; throw e }
        if (err === 'ended') throw new ApiError(409, 'event_ended', 'This event is over')
        if (err === 'off') throw new ApiError(404, 'not_found', 'This door link was turned off')
        if (err === 'not_found') throw new ApiError(404, 'not_found', 'This door link doesn’t work')
        throw new ApiError(400, 'bad_code', 'That code didn’t work. Check the e-mail or ask the host for a new one.')
      }
      const secs = (Date.parse(r.expires_at) - ctx.now()) / 1000
      res?.setHeader?.('set-cookie', doorCookie(key, Number.isFinite(secs) ? secs : 3600))
      res?.setHeader?.('cache-control', 'no-store')
      return sessionView(r)
    },
    // staff: who am I (the scanner screen's first call); 401 door_signed_out when revoked / expired
    async 'door-session'(req, ctx) {
      get(req)
      if (!isDoorReq(req)) throw new ApiError(400, 'validation', 'Door phones only')
      return sessionView(await doorSession(req, ctx, h))
    },
    async 'door-signout'(req, ctx, res) {
      post(req)
      const key = readCookie(req, DOOR_COOKIE)
      if (SESSION_KEY.test(key)) await needSvc(ctx)('door_session_end', { p_session_hash: sha256(key) }).catch(() => null)
      res?.setHeader?.('set-cookie', clearDoorCookie())
      return { ok: true }
    },
  }
}

function sessionView(s) {
  const t = s?.ctx || {}
  return { ok: true, staff_name: s?.staff_name ?? null, allow_collect: s?.allow_collect === true, expires_at: s?.expires_at ?? null,
    ctx: { kind: s?.ctx_kind ?? t.kind ?? null, id: s?.ctx_id ?? t.id ?? null, title: t.title ?? '', event_date: t.event_date ?? null, start_time: t.start_time ?? null, venue: t.venue ?? null } }
}
