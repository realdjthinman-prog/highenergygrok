// Daily owner report ("High Energy daily: <date>"), sent every morning around 9 AM Detroit time.
// GET /api/social/daily-report            cron: Authorization: Bearer CRON_SECRET
// POST /api/social/daily-report?test_email=1   test: Authorization: Bearer IG_DISCOVERY_SECRET (or CRON_SECRET); subject starts with TEST
// Always sends (daily heartbeat), even when nothing happened. Recipients: ADMIN_NOTIFY_EMAILS.
// Contents: events added in the last 24 h (gathering sweep vs users), review-queue count, site funnel for the last 24 h
// (no ad-platform API credentials exist server-side), ticket activity in the last 24 h per upcoming event.
import { createHash, timingSafeEqual } from 'node:crypto'
import { SUPABASE_URL, sendJson } from './supabaseAdmin.js'
import { discoverySecretMatches } from './instagramDiscovery.js'
import { adminRecipients, esc, sendEmail } from './email.js'

const TZ = 'America/Detroit'
const DAY = 86400000
const SITE = 'https://highenergy.app'

const matches = (given, secret) => {
  if (typeof secret !== 'string' || !secret || typeof given !== 'string') return false
  return timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update('Bearer ' + secret).digest())
}
const fmtDay = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(ms))
const fmtShort = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric' }).format(new Date(ms))
const detroitDate = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
// events.event_date is stored as midnight UTC of the event's calendar day
const eventDay = (v) => {
  const t = Date.parse(v)
  if (!Number.isFinite(t)) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(t))
}
const eventDayKey = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : '' }
const money = (cents) => '$' + (Number(cents || 0) / 100).toFixed(2)

function rest(ctx) {
  const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
  return async (path) => {
    const r = await ctx.fetch(SUPABASE_URL + '/rest/v1/' + path, {
      headers: { apikey: key, Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000),
    })
    if (!r.ok) throw new Error('db ' + r.status + ' ' + path.split('?')[0])
    return r.json()
  }
}

export async function gatherReport(ctx) {
  const now = ctx.now()
  const since = new Date(now - DAY).toISOString()
  const get = rest(ctx)
  const today = detroitDate(now)
  const out = { now, since, errors: [] }
  const safe = async (name, fn, fallback) => { try { return await fn() } catch (e) { out.errors.push(name + ': ' + String(e?.message || e).slice(0, 80)); return fallback } }

  out.events = await safe('events', () => get('events?select=id,title,event_date,created_at,source,inserted_via,status,venue_address,venues(city,state)&created_at=gte.' + since + '&order=created_at.desc&limit=200'), [])
  out.review = await safe('review', () => get('event_review_queue?select=id,status,created_at&created_at=gte.' + since + '&limit=500'), [])
  out.reviewPending = await safe('review_pending', () => get('event_review_queue?select=id&status=eq.pending&limit=500'), [])
  out.actions = await safe('funnel', () => get('action_events?select=action,event_id,created_at&created_at=gte.' + since + '&limit=10000'), [])
  out.seats = await safe('seats', () => get('ticket_seats?select=id,order_id,event_id,status,paid_cents,created_at,paid_at,pass_id,from_reserve&or=(created_at.gte.' + since + ',paid_at.gte.' + since + ')&limit=5000'), [])
  const ids = [...new Set(out.seats.map((s) => s.event_id).filter(Boolean))]
  out.seatEvents = ids.length ? await safe('seat_events', () => get('events?select=id,title,event_date,status&id=in.(' + ids.join(',') + ')'), []) : []
  out.today = today
  return out
}

export function summarize(d) {
  const sinceMs = Date.parse(d.since)
  const evs = (d.events || []).filter((e) => e.status !== 'removed')
  const sweep = evs.filter((e) => e.source === 'sweep' || String(e.inserted_via || '').startsWith('sweep'))
  const users = evs.filter((e) => !sweep.includes(e))
  const acts = d.actions || []
  const count = (names) => acts.filter((a) => names.includes(a.action)).length
  const funnel = {
    landing: count(['landing_view', 'share_open']),
    picker: count(['picker_view', 'ticket_tap', 'reserve_tap']),
  }
  const seats = d.seats || []
  const inWindow = (t) => t && Date.parse(t) >= sinceMs
  const paid = seats.filter((s) => s.status === 'paid' && (inWindow(s.paid_at) || (!s.paid_at && inWindow(s.created_at))))
  funnel.paidOrders = new Set(paid.map((s) => s.order_id || s.id)).size
  funnel.paidCents = paid.reduce((n, s) => n + Number(s.paid_cents || 0), 0)
  funnel.checkoutStarts = seats.filter((s) => inWindow(s.created_at) && !s.pass_id && ['paid', 'expired', 'reserved'].includes(s.status) && !s.from_reserve).length

  const byEvent = new Map()
  const evInfo = new Map((d.seatEvents || []).map((e) => [e.id, e]))
  const bump = (s, field, n = 1) => {
    const e = evInfo.get(s.event_id)
    if (!e || e.status !== 'active' || eventDayKey(e.event_date) < d.today) return
    if (!byEvent.has(e.id)) byEvent.set(e.id, { id: e.id, title: e.title, date: e.event_date, paid: 0, paidCents: 0, reserved: 0, comps: 0, passes: 0, free: 0 })
    byEvent.get(e.id)[field] += n
  }
  for (const s of paid) bump(s, 'paid')
  for (const s of paid) bump(s, 'paidCents', Number(s.paid_cents || 0))
  for (const s of seats) {
    if (!inWindow(s.created_at)) continue
    if (s.status === 'reserved') bump(s, 'reserved')
    else if (s.status === 'comp') bump(s, 'comps')
    else if (s.status === 'issued') bump(s, 'passes')
    else if (s.status === 'free') bump(s, 'free')
  }
  return {
    sweep, users,
    reviewNew: (d.review || []).length,
    reviewPending: (d.reviewPending || []).length,
    funnel,
    sales: [...byEvent.values()].sort((a, b) => String(a.date).localeCompare(String(b.date))),
    errors: d.errors || [],
  }
}

const cityOf = (e) => e?.venues?.city || ''

export function renderReport(s, now, { test = false } = {}) {
  const dateLabel = fmtDay(now)
  const subject = (test ? 'TEST - ' : '') + 'High Energy daily: ' + dateLabel
  const lines = []
  const html = []
  const h = (t) => { lines.push('', t.toUpperCase()); html.push('<h3 style="margin:18px 0 6px;font:bold 15px Arial,sans-serif">' + esc(t) + '</h3>') }
  const p = (t, htmlT) => { lines.push(t); html.push('<div style="font:14px/1.5 Arial,sans-serif;margin:2px 0">' + (htmlT ?? esc(t)) + '</div>') }
  const evLine = (e) => {
    const city = cityOf(e)
    const backfill = e.inserted_via === 'sweep_backfill' ? ' (past event)' : ''
    const t = e.title + (city ? ' · ' + city : '') + ' · ' + eventDay(e.event_date) + backfill
    return p('- ' + t + '  ' + SITE + '/event/' + e.id, '- <a href="' + SITE + '/event/' + e.id + '">' + esc(e.title) + '</a>' + esc((city ? ' · ' + city : '') + ' · ' + eventDay(e.event_date) + backfill))
  }

  lines.push('High Energy daily report for ' + dateLabel + ' (last 24 hours, since ' + fmtShort(Date.parse(now - DAY)) + ')')
  html.push('<div style="font:14px/1.5 Arial,sans-serif"><b>High Energy daily report for ' + esc(dateLabel) + '</b><br><span style="color:#666">Last 24 hours</span></div>')

  h('Events added')
  p('Gathering sweep: ' + s.sweep.length)
  s.sweep.slice(0, 40).forEach(evLine)
  p('Added by users: ' + s.users.length)
  s.users.slice(0, 40).forEach(evLine)
  p('Sent to review: ' + s.reviewNew + (s.reviewPending ? ' (' + s.reviewPending + ' waiting for review now)' : ''),
    'Sent to review: ' + s.reviewNew + (s.reviewPending ? ' (' + s.reviewPending + ' waiting for review now)' : '') + ' · <a href="' + SITE + '/admin/discovery">review list</a>')

  h('Site funnel (last 24 h)')
  p('Event page views: ' + s.funnel.landing)
  p('Ticket / reserve taps and picker views: ' + s.funnel.picker)
  p('Checkouts started: ' + s.funnel.checkoutStarts)
  p('Paid tickets: ' + s.funnel.paidOrders + ' (' + money(s.funnel.paidCents) + ')')
  p('Meta and TikTok ad numbers are not included: the ad accounts are not connected to the site server.', '<span style="color:#666">Meta and TikTok ad numbers are not included: the ad accounts are not connected to the site server.</span>')

  h('Tickets (last 24 h, upcoming events)')
  if (!s.sales.length) p('No ticket activity.')
  for (const e of s.sales) {
    const parts = [e.paid + ' paid' + (e.paidCents ? ' (' + money(e.paidCents) + ')' : ''), e.reserved + ' reserved', e.comps + ' comps']
    if (e.passes) parts.push(e.passes + ' pass-link tickets')
    if (e.free) parts.push(e.free + ' free/RSVP')
    const t = e.title + ' · ' + eventDay(e.date) + ': ' + parts.join(', ')
    p('- ' + t, '- <a href="' + SITE + '/event/' + e.id + '">' + esc(e.title) + '</a>' + esc(' · ' + eventDay(e.date) + ': ' + parts.join(', ')))
  }
  if (s.errors.length) { h('Notes'); p('Some data could not be loaded: ' + s.errors.join('; ')) }
  return { subject, text: lines.join('\n'), html: '<div style="max-width:640px">' + html.join('') + '</div>' }
}

export async function handleDailyReport(req, ctx, res) {
  const url = new URL(req.url || '/', 'http://local')
  const test = url.searchParams.get('test_email') === '1'
  const cron = matches(req.headers?.authorization, ctx.env.CRON_SECRET)
  const diag = test && discoverySecretMatches(req, ctx.env)
  if (!cron && !diag) return sendJson(res, 401, { error: 'unauthorized' })
  if (test ? req.method !== 'POST' : req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })
  if (!ctx.env.SUPABASE_SERVICE_ROLE_KEY) return sendJson(res, 503, { error: 'not_configured' })
  const to = adminRecipients(ctx.env)
  if (!to.length) return sendJson(res, 503, { error: 'no_admin_recipients' })
  const data = await gatherReport(ctx)
  const summary = summarize(data)
  const msg = renderReport(summary, ctx.now(), { test })
  const day = detroitDate(ctx.now())
  const sent = await sendEmail({ to, subject: msg.subject, text: msg.text, html: msg.html,
    idempotencyKey: (test ? 'daily-report-test-' : 'daily-report-') + day + (test ? '-' + Math.floor(ctx.now() / 60000) : ''),
    tags: [{ name: 'kind', value: 'daily_report' }] }, { env: ctx.env, fetch: ctx.fetch, timeoutMs: 15000 })
  if (!sent.ok) return sendJson(res, 502, { error: 'email_failed', detail: sent.error || sent.skipped })
  return sendJson(res, 200, { ok: true, test, sent: true, subject: msg.subject, recipients: to.length, id: sent.id || null,
    counts: { sweep: summary.sweep.length, users: summary.users.length, review: summary.reviewNew, sales_events: summary.sales.length }, errors: summary.errors })
}
