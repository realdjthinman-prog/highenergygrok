// SMS ticket receipts via Twilio REST API (no extra npm dependency).
// Env (server only):
//   TWILIO_ACCOUNT_SID            required to send
//   TWILIO_AUTH_TOKEN             required to send
//   TWILIO_FROM_NUMBER            E.164 sender number (+1...), OR
//   TWILIO_MESSAGING_SERVICE_SID  Twilio Messaging Service SID (MG...)
// Unset -> every send returns { ok: false, skipped: 'no_twilio_config' } without throwing.
import { SITE_ORIGIN } from './emailTemplates.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const GOOD = ['paid', 'free', 'comp', 'reserved']

export function smsEnv(env = {}) {
  const sid = String(env.TWILIO_ACCOUNT_SID || '').trim()
  const token = String(env.TWILIO_AUTH_TOKEN || '').trim()
  const from = String(env.TWILIO_FROM_NUMBER || '').trim()
  const msid = String(env.TWILIO_MESSAGING_SERVICE_SID || '').trim()
  return { sid, token, from, msid, configured: !!(sid && token && (from || msid)) }
}

export function smsConfigured(env = {}) {
  return smsEnv(env).configured
}

// Normalize a US 10-digit / 11-digit or international E.164 phone number; null if invalid.
export function normalizePhone(raw) {
  const s = String(raw || '').trim()
  if (!s) return null
  const digits = s.replace(/[^\d+]/g, '')
  if (/^\+[1-9]\d{9,14}$/.test(digits)) return digits
  const just = s.replace(/\D/g, '')
  if (just.length === 10 && /^[2-9]/.test(just)) return '+1' + just
  if (just.length === 11 && just.startsWith('1') && /^[2-9]/.test(just.slice(1))) return '+' + just
  return null
}

function fmtDate(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''))
  if (!m) return ''
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12))
  return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function buildTicketSms({ ev, seats = [], siteOrigin = SITE_ORIGIN, viewId = '', access = '', groupToken = '' }) {
  const title = String(ev?.title || 'High Energy Event').trim().slice(0, 80)
  const when = fmtDate(ev?.event_date)
  const venue = String(ev?.venue_name || '').trim().slice(0, 60)
  const count = seats.length || 1
  const totalCents = seats.reduce((sum, s) => sum + (Number(s?.paid_cents ?? s?.price_cents) || 0), 0)
  const paidStr = totalCents > 0 ? '$' + (totalCents % 100 === 0 ? String(totalCents / 100) : (totalCents / 100).toFixed(2)) : ''
  const hasGroup = /^g_[A-Za-z0-9_-]{20,40}$/.test(String(groupToken || '').trim())
  const vid = viewId || seats[0]?.view_id || ''
  const base = String(siteOrigin || SITE_ORIGIN).replace(/\/+$/, '')
  const link = hasGroup ? `${base}/t/${String(groupToken).trim()}` : (vid ? `${base}/t/${vid}${access ? '#a=' + encodeURIComponent(access) : ''}` : base)
  const parts = [
    `High Energy Receipt: ${count} ticket${count === 1 ? '' : 's'}${paidStr ? ' (' + paidStr + ' paid)' : ''} for ${title}`,
    [when, venue].filter(Boolean).join(' · '),
    hasGroup ? `All ${count} tickets (shareable link): ${link}` : `Your ticket: ${link}`,
  ].filter(Boolean)
  return parts.join('\n')
}

export async function sendTicketSms(ctx, opts = {}) {
  try {
    const cfg = smsEnv(ctx?.env || {})
    if (!cfg.configured) return { ok: false, skipped: 'no_twilio_config' }
    const to = normalizePhone(opts.to)
    if (!to) return { ok: false, skipped: 'bad_phone' }
    const ids = [...new Set((opts.seatIds || []).map((x) => String(x).toLowerCase()).filter((x) => UUID.test(x)))].slice(0, 20)
    let seats = []
    if (ids.length && ctx?.svc) {
      const rows = await ctx.svc('tkt_seats_json', { p_seat_ids: ids, p_viewer: null, p_as_holder: true }).catch(() => null)
      seats = (Array.isArray(rows) ? rows : rows ? [rows] : []).filter((s) => s && GOOD.includes(s.status))
      if (!seats.length) return { ok: false, skipped: 'no_confirmed_seat' }
    }
    const ev = seats[0]?.event || opts.event
    if (!ev?.id) return { ok: false, skipped: 'no_event' }
    const site = String(ctx?.env?.SITE_URL || SITE_ORIGIN).replace(/\/+$/, '')
    const body = buildTicketSms({ ev, seats, siteOrigin: site, viewId: opts.viewId || seats[0]?.view_id || '', access: opts.access || '', groupToken: opts.groupToken || '' })
    const form = new URLSearchParams({ To: to, Body: body })
    if (cfg.msid) form.set('MessagingServiceSid', cfg.msid)
    else form.set('From', cfg.from)
    const auth = typeof btoa === 'function'
      ? btoa(`${cfg.sid}:${cfg.token}`)
      : Buffer.from(`${cfg.sid}:${cfg.token}`).toString('base64')
    const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.sid)}/Messages.json`
    const r = await ctx.fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(6000),
      headers: { Authorization: `Basic ${auth}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    })
    if (!r.ok) {
      try { ctx?.log?.({ ticket_sms: true, status: r.status }) } catch { /* ignore */ }
      return { ok: false, status: r.status, error: 'twilio_error' }
    }
    const data = await r.json().catch(() => ({}))
    return { ok: true, sid: data?.sid || null }
  } catch (e) {
    try { ctx?.log?.({ ticket_sms: true, error: String(e?.message || e).slice(0, 160) }) } catch { /* ignore */ }
    return { ok: false, error: 'exception' }
  }
}
