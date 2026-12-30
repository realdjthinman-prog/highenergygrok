import { forwardInboundEmail } from './inboundEmail.js'
// E-mail reminders + marketing campaigns (Resend). Lives behind the one Vercel function api/rsvp/[action].js (Hobby allows 12 functions; this adds none):
// that file builds these with makeEmailActions(h) and merges them into its actions. Every read and write goes through the email_* SQL functions
// (supabase/deploy/email-reminders/email_marketing.sql) with the service-role key. Resend: RESEND_API_KEY / RESEND_FROM (api/_lib/email.js).
//
//   POST email-consent         signed in  { opt_in, source, email? } record / withdraw "Email me about upcoming High Energy events" (never defaults on)
//   GET  email-consent-mine    signed in  { opt_in, unsubscribed, suppressed } for the caller (the profile switch)
//   GET|POST email-unsub       public     ?t=<token>  POST = RFC 8058 one-click (List-Unsubscribe-Post); GET sends the browser to /email/unsubscribe
//   GET  email-ics             public     ?event_id=  the event as an .ics file ("Add to calendar" in e-mails)
//   POST email-webhook         Resend     (Svix signature, RESEND_WEBHOOK_SECRET) delivered / bounced / complained -> status + suppression
//   GET  email-reminders       cron       Authorization: Bearer CRON_SECRET (not scheduled: the vercel.json cron was removed 2026-12-17 to save e-mail; add it back to run it daily). Sends the day-before reminders when an admin switched them on,
//                                         and finishes any campaign an admin already pressed Send on.
//   GET|POST email-settings    admin      reminders on / off, lead time, mailing address; what is configured
//   GET  email-options         admin      past events / series with opted-in guests (the audience picker)
//   POST email-audience        admin      { event_id, filter } -> recipient count
//   POST email-preview         admin      { event_id, subject, message, filter } -> { subject, html, text, count }
//   POST email-test            admin      { event_id, subject, message, kind } -> sent ONLY to the admin's own account address
//   POST email-send            admin      { event_id, subject, message, filter, expected_count } the Send button: queues the audience, sends the first batch
//   POST email-drain           admin      { campaign_id } sends the next batch (the page repeats this until nothing is left)
//   GET  email-campaigns       admin      the log (?id= one campaign with every recipient's status)
// Nothing here mails a guest unless an admin presses Send (email-send) or switched reminders on (email_config.reminders_enabled, off by default).
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { SUPABASE_URL, ANON_KEY } from './supabaseAdmin.js'
import { emailEnv, parseEmails, sendEmail, sendBatch } from './email.js'
import { SITE_ORIGIN, buildCampaignEmail, buildReminderEmail, icsFor } from './emailTemplates.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SOURCES = ['rsvp', 'checkout', 'claim', 'signup', 'package', 'profile', 'other']
const MAX_SERIES = 20, MAX_EVENTS = 40

const safeEqual = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }
const sha = (s) => createHash('sha1').update(s).digest('hex')

// Svix (Resend webhook) signature: HMAC-SHA256 over "<id>.<timestamp>.<raw body>" with the base64 part of the whsec_ secret; header holds "v1,<sig> v1,<sig2>".
export function verifySvix({ id, timestamp, signature, secret, raw, now = Date.now(), toleranceSec = 300 }) {
  if (!id || !timestamp || !signature || !secret) return false
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(now / 1000 - ts) > toleranceSec) return false
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${raw}`).digest('base64')
  return String(signature).split(' ').some((p) => { const [v, sig] = p.split(','); return v === 'v1' && !!sig && safeEqual(sig, expected) })
}

// The audience filter, cleaned: { mode, event_ids, series_ids, exclude_rsvped }
export function cleanFilter(f) {
  const x = f && typeof f === 'object' ? f : {}
  return {
    mode: x.mode === 'everyone' ? 'everyone' : 'past',
    event_ids: (Array.isArray(x.event_ids) ? x.event_ids : []).map(String).filter((v) => UUID.test(v)).slice(0, MAX_EVENTS),
    series_ids: (Array.isArray(x.series_ids) ? x.series_ids : []).map((v) => String(v).slice(0, 80)).filter(Boolean).slice(0, MAX_SERIES),
    exclude_rsvped: x.exclude_rsvped !== false,
  }
}

export function makeEmailActions(h) {
  const { ApiError, needSvc, requireAdmin, requireSignedIn, readJson, readRaw } = h
  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
  const q = (req) => new URL(req.url || '/', 'http://local').searchParams
  const post = (req) => { if (req.method !== 'POST') throw new ApiError(405, 'method', 'POST only') }
  const get = (req) => { if (req.method !== 'GET') throw new ApiError(405, 'method', 'GET only') }
  const body = async (req) => { const b = await readJson(req); if (!b) throw new ApiError(400, 'validation', 'Send JSON'); return b }
  // the SQL is not applied yet -> say so instead of a bare 502
  const db = async (p) => { try { return await p } catch (e) { if (e instanceof ApiError && e.code === 'db_error') throw new ApiError(503, 'not_ready', 'E-mail tools are not switched on yet: the database update has not been applied.'); throw e } }
  // links inside e-mails always point at the real site, never at a preview deployment
  const site = (ctx) => String(ctx.env.SITE_URL || SITE_ORIGIN).replace(/\/+$/, '')

  // the caller's own account e-mail(s): the sign-in e-mail and, for phone-only accounts, the optional (unverified) contact_email
  async function accountInfo(token, ctx) {
    const r = await ctx.fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` } })
    const u = r.ok ? await r.json().catch(() => null) : null
    const email = parseEmails(u?.email)[0] || null, contact = parseEmails(u?.user_metadata?.contact_email)[0] || null
    return { email, contact, own: [email, contact].filter(Boolean) }
  }

  async function eventFor(ctx, id) {
    if (!UUID.test(String(id || ''))) throw new ApiError(400, 'validation', 'Pick an event')
    const ev = await db(needSvc(ctx)('email_event_public', { p_event_id: id }))
    if (!ev) throw new ApiError(404, 'not_found', 'Event not found')
    return ev
  }

  const campaignMail = (ctx, ev, camp, { address, token, test = false }) => {
    const o = site(ctx)
    return buildCampaignEmail({
      ev, subject: camp.subject, message: camp.message, campaign: camp.name || ev.title, address, siteOrigin: o, test, now: new Date(ctx.now()),
      unsubUrl: `${o}/email/unsubscribe?t=${token || 'test'}`, oneClickUrl: token ? `${o}/api/rsvp/email-unsub?t=${token}` : '',
    })
  }

  // ── sending ──
  // One batch of a campaign: claim (consent is re-checked in the database), render one e-mail per person, send, record each outcome.
  async function drainCampaign(ctx, campaignId, { limit = 50 } = {}) {
    const cfg = emailEnv(ctx.env)
    if (!cfg.configured) throw new ApiError(503, 'not_configured', 'Add RESEND_API_KEY to send e-mail')
    const svc = needSvc(ctx)
    const conf = await db(svc('email_config_get', {}))
    if (!String(conf?.mailing_address || '').trim()) throw new ApiError(409, 'no_address', 'Add the mailing address before sending marketing e-mail')
    const claim = await db(svc('email_campaign_claim', { p_campaign_id: campaignId, p_limit: limit }))
    const camp = claim.campaign, items = claim.items || []
    const out = { campaign_id: campaignId, status: camp.status, claimed: items.length, sent: 0, failed: 0, retry: 0, remaining: claim.remaining || 0 }
    if (!items.length) return out
    const ev = await svc('email_event_public', { p_event_id: camp.event_id })
    if (!ev) {
      for (const it of items) await svc('email_send_finish', { p_id: it.id, p_ok: false, p_error: 'event is no longer public', p_retry: false })
      return { ...out, failed: items.length, remaining: Math.max(0, out.remaining - items.length) }
    }
    const msgs = items.map((it) => { const m = campaignMail(ctx, ev, camp, { address: conf.mailing_address, token: it.unsub_token }); return { to: it.email, subject: m.subject, html: m.html, text: m.text, headers: m.headers, tags: [{ name: 'type', value: 'campaign' }, { name: 'campaign', value: camp.id }] } })
    const res = await sendBatch(msgs, { env: ctx.env, fetch: ctx.fetch, log: ctx.log, idempotencyKey: `campaign/${campaignId}/${sha(items.map((i) => i.id).join(','))}` })
    for (let i = 0; i < items.length; i++) {
      const r = res.results[i] || { ok: false, error: 'no result', retryable: true }
      await svc('email_send_finish', { p_id: items[i].id, p_ok: !!r.ok, p_provider_id: r.id || null, p_error: r.ok ? null : (r.error || r.skipped || 'failed'), p_retry: !!r.retryable })
      if (r.ok) out.sent++; else if (r.retryable) out.retry++; else out.failed++
    }
    out.remaining = Math.max(0, out.remaining - out.sent - out.failed)
    if (out.remaining === 0) out.status = 'sent'
    return out
  }

  // The day-before reminders: only when an admin switched them on. Returns counts only.
  async function runReminders(ctx, { deadline }) {
    const cfg = emailEnv(ctx.env)
    const svc = needSvc(ctx)
    const conf = await svc('email_config_get', {})
    if (!conf?.reminders_enabled) return { enabled: false }
    if (!cfg.configured) return { enabled: true, skipped: 'no_resend_key' }
    let sent = 0, failed = 0, retry = 0
    for (let round = 0; round < 25 && ctx.now() < deadline; round++) {
      const c = await svc('email_reminder_claim', { p_limit: 40 })
      const items = c?.items || []
      if (!items.length) break
      const o = site(ctx)
      const msgs = items.map((it) => { const m = buildReminderEmail({ ev: it.event, guest: it, siteOrigin: o, address: conf.mailing_address, now: new Date(ctx.now()) }); return { to: it.email, subject: m.subject, html: m.html, text: m.text, tags: [{ name: 'type', value: 'reminder' }] } })
      const res = await sendBatch(msgs, { env: ctx.env, fetch: ctx.fetch, log: ctx.log, idempotencyKey: `reminder/${sha(items.map((i) => i.id).join(','))}` })
      let again = false
      for (let i = 0; i < items.length; i++) {
        const r = res.results[i] || { ok: false, error: 'no result', retryable: true }
        await svc('email_send_finish', { p_id: items[i].id, p_ok: !!r.ok, p_provider_id: r.id || null, p_error: r.ok ? null : (r.error || 'failed'), p_retry: !!r.retryable })
        if (r.ok) sent++; else if (r.retryable) { retry++; again = true } else failed++
      }
      if (again) break   // Resend is rate limiting or down: the next daily run (or a later one) picks the rest up
    }
    return { enabled: true, sent, failed, retry }
  }

  const actions = {
    // ── guests ──
    async 'email-consent'(req, ctx) {
      post(req)
      const user = await requireSignedIn(req, ctx)
      const b = await body(req)
      const acct = await accountInfo(user.token, ctx)
      const email = parseEmails(b.email)[0] || acct.own[0]
      if (!email) throw new ApiError(400, 'validation', 'Add an email address first')
      const source = SOURCES.includes(b.source) ? b.source : 'other'
      try {
        const out = await needSvc(ctx)('email_consent_set', { p_user_id: user.id, p_email: email, p_opt_in: b.opt_in === true, p_source: source, p_own: acct.own.includes(email) })
        return { ok: out?.ok !== false, marketing_opt_in: out?.marketing_opt_in === true, ...(out?.blocked ? { blocked: out.blocked } : {}) }
      } catch (e) {
        if (e instanceof ApiError && e.code === 'db_error') return { ok: false, not_ready: true, marketing_opt_in: false }   // never breaks the booking that called it
        throw e
      }
    },

    async 'email-consent-mine'(req, ctx) {
      get(req)
      const user = await requireSignedIn(req, ctx)
      const acct = await accountInfo(user.token, ctx)
      try { return { ...(await needSvc(ctx)('email_consent_mine', { p_user_id: user.id, p_emails: acct.own })), email: acct.own[0] || null } } catch (e) {
        if (e instanceof ApiError && e.code === 'db_error') return { not_ready: true, opt_in: false, unsubscribed: false, suppressed: false, email: acct.own[0] || null }
        throw e
      }
    },

    async 'email-unsub'(req, ctx) {
      const t = q(req).get('t') || ''
      if (req.method === 'GET') return { __redirect: `${site(ctx)}/email/unsubscribe${UUID.test(t) ? `?t=${t}` : ''}` }
      if (req.method !== 'POST') throw new ApiError(405, 'method', 'GET or POST only')
      if (!UUID.test(t)) throw new ApiError(400, 'validation', 'This link is not valid')
      const ok = await db(needSvc(ctx)('email_unsubscribe', { p_token: t }))
      if (ok !== true) throw new ApiError(404, 'not_found', 'This link is not valid anymore')
      return { ok: true }
    },

    async 'email-ics'(req, ctx) {
      get(req)
      const ev = await eventFor(ctx, q(req).get('event_id'))
      return { __text: { type: 'text/calendar; charset=utf-8', body: icsFor(ev, new Date(ctx.now())), name: 'high-energy-event.ics' } }
    },

    async 'email-webhook'(req, ctx) {
      post(req)
      const secret = ctx.env.RESEND_WEBHOOK_SECRET
      if (!secret) throw new ApiError(503, 'not_configured', 'RESEND_WEBHOOK_SECRET is not set')
      const raw = (await readRaw(req)).toString('utf8')
      const hd = (k) => req.headers?.[k] || ''
      if (!verifySvix({ id: hd('svix-id'), timestamp: hd('svix-timestamp'), signature: hd('svix-signature'), secret, raw, now: ctx.now() })) throw new ApiError(401, 'unauthorized', 'bad signature')
      let ev = null; try { ev = JSON.parse(raw) } catch { throw new ApiError(400, 'validation', 'bad json') }
      const type = String(ev?.type || ''), d = ev?.data || {}
      const status = type === 'email.delivered' ? 'delivered' : type === 'email.bounced' && d?.bounce?.type !== 'Transient' ? 'bounced' : type === 'email.complained' ? 'complained' : null
      if (type === 'email.received') {
        const out = await forwardInboundEmail(ev, { env: ctx.env, fetch: ctx.fetch, log: ctx.log, deliveryId: hd('svix-id') })
        // 5xx makes Resend retry the delivery later; the forward is idempotent per received email id
        if (!out.ok && out.retryable) throw new ApiError(502, 'forward_failed', String(out.error || 'forward failed').slice(0, 120))
        return out
      }
      if (!status) return { ok: true, ignored: type.slice(0, 40) }
      const svc = needSvc(ctx)
      const hit = await db(svc('email_provider_event', { p_provider_id: String(d.email_id || ''), p_status: status }))
      return { ok: true, matched: hit === true }
    },

    // ── cron: GET /api/rsvp/email-reminders ──
    async 'email-reminders'(req, ctx) {
      const secret = ctx.env.CRON_SECRET
      if (!secret || !safeEqual(req.headers?.authorization || '', `Bearer ${secret}`)) throw new ApiError(401, 'unauthorized', 'unauthorized')
      const svc = needSvc(ctx)
      const deadline = ctx.now() + 22000
      const reminders = await db(runReminders(ctx, { deadline }))
      // a campaign an admin pressed Send on but whose page was closed before the last batch
      const open = []
      try {
        for (const c of (await svc('email_campaigns_list', { p_limit: 10 })) || []) {
          if (c.status === 'sending' && ctx.now() < deadline - 5000) open.push(await drainCampaign(ctx, c.id).catch((e) => ({ campaign_id: c.id, error: String(e?.code || e?.message || e).slice(0, 60) })))
        }
      } catch { /* campaigns are a bonus here */ }
      return { reminders, campaigns: open.map((c) => ({ id: c.campaign_id, sent: c.sent, failed: c.failed, remaining: c.remaining, ...(c.error ? { error: c.error } : {}) })) }
    },

    // ── admin ──
    async 'email-settings'(req, ctx) {
      const admin = await requireAdmin(req, ctx)
      const svc = needSvc(ctx)
      if (req.method === 'POST') {
        const b = await body(req)
        const cfg = emailEnv(ctx.env)
        if (b.reminders_enabled === true && (!cfg.configured || !ctx.env.CRON_SECRET)) throw new ApiError(409, 'not_configured', 'Reminders need RESEND_API_KEY and CRON_SECRET set in Vercel first')
        const lead = b.reminder_lead_hours == null ? null : Number(b.reminder_lead_hours)
        if (lead != null && (!Number.isInteger(lead) || lead < 12 || lead > 48)) throw new ApiError(400, 'validation', 'Lead time is 12 to 48 hours')
        await db(svc('email_config_set', { p_user_id: admin.id, p_reminders: typeof b.reminders_enabled === 'boolean' ? b.reminders_enabled : null, p_lead: lead,
          p_address: typeof b.mailing_address === 'string' ? text(b.mailing_address, 300) : null }))
      } else get(req)
      const env = emailEnv(ctx.env)
      const [config, counts, stats] = await Promise.all([db(svc('email_config_get', {})), db(svc('email_audience_count', { p_event_id: null, p_filter: { mode: 'everyone' } })), db(svc('email_reminder_stats', {}))])
      return { config, counts, reminder_stats: stats, env: { resend: env.configured, cron: !!ctx.env.CRON_SECRET, webhook: !!ctx.env.RESEND_WEBHOOK_SECRET, from: env.from, reply_to: env.replyTo } }
    },

    async 'email-options'(req, ctx) {
      get(req); await requireAdmin(req, ctx)
      return db(needSvc(ctx)('email_audience_options', {}))
    },

    async 'email-audience'(req, ctx) {
      post(req); await requireAdmin(req, ctx)
      const b = await body(req)
      return db(needSvc(ctx)('email_audience_count', { p_event_id: UUID.test(String(b.event_id || '')) ? b.event_id : null, p_filter: cleanFilter(b.filter) }))
    },

    async 'email-preview'(req, ctx) {
      post(req); await requireAdmin(req, ctx)
      const svc = needSvc(ctx)
      const b = await body(req)
      const ev = await eventFor(ctx, b.event_id)
      const conf = await db(svc('email_config_get', {}))
      const kind = b.kind === 'reminder' ? 'reminder' : 'campaign'
      const m = kind === 'reminder'
        ? buildReminderEmail({ ev, guest: { name: 'Alex Guest', ticket_path: '/ticket/preview' }, siteOrigin: site(ctx), address: conf.mailing_address, now: new Date(ctx.now()) })
        : campaignMail(ctx, ev, { subject: text(b.subject, 190), message: text(b.message, 2000), name: ev.title }, { address: conf.mailing_address, token: '' })
      const count = kind === 'campaign' ? await db(svc('email_audience_count', { p_event_id: ev.id, p_filter: cleanFilter(b.filter) })) : null
      return { subject: m.subject, html: m.html, text: m.text, count: count?.count ?? null, has_address: !!String(conf.mailing_address || '').trim() }
    },

    // A test goes ONLY to the signed-in admin's own account address (never to a typed-in address, never to guests).
    async 'email-test'(req, ctx) {
      post(req)
      const admin = await requireAdmin(req, ctx)
      const svc = needSvc(ctx)
      const b = await body(req)
      const ev = await eventFor(ctx, b.event_id)
      const acct = await accountInfo(admin.token, ctx)
      const to = acct.email || acct.contact
      if (!to) throw new ApiError(409, 'no_email', 'Your account has no email address to send a test to')
      const conf = await db(svc('email_config_get', {}))
      const kind = b.kind === 'reminder' ? 'reminder' : 'campaign'
      const m = kind === 'reminder'
        ? buildReminderEmail({ ev, guest: { name: 'Test', ticket_path: '/tickets' }, siteOrigin: site(ctx), address: conf.mailing_address, now: new Date(ctx.now()) })
        : campaignMail(ctx, ev, { subject: text(b.subject, 190), message: text(b.message, 2000), name: ev.title }, { address: conf.mailing_address, token: '', test: true })
      if (!emailEnv(ctx.env).configured) throw new ApiError(503, 'not_configured', 'Add RESEND_API_KEY to send e-mail')
      const r = await sendEmail({ to, subject: kind === 'reminder' ? `[TEST] ${m.subject}` : m.subject, html: m.html, text: m.text, tags: [{ name: 'type', value: 'test' }] }, { env: ctx.env, fetch: ctx.fetch, log: ctx.log })
      await svc('email_log_test', { p_user_id: admin.id, p_event_id: ev.id, p_email: to, p_ok: !!r.ok, p_provider_id: r.id || null, p_error: r.ok ? null : (r.error || r.skipped || 'failed') }).catch(() => {})
      if (!r.ok) throw new ApiError(502, 'send_failed', 'Resend did not accept the test: ' + (r.error || r.skipped || 'unknown'))
      return { ok: true, sent_to: to }
    },

    async 'email-send'(req, ctx) {
      post(req)
      const admin = await requireAdmin(req, ctx)
      const svc = needSvc(ctx)
      const b = await body(req)
      const ev = await eventFor(ctx, b.event_id)
      if (!emailEnv(ctx.env).configured) throw new ApiError(503, 'not_configured', 'Add RESEND_API_KEY to send e-mail')
      const subject = text(b.subject, 190)
      if (!subject) throw new ApiError(400, 'validation', 'A subject is needed')
      const filter = cleanFilter(b.filter)
      const now = await db(svc('email_audience_count', { p_event_id: ev.id, p_filter: filter }))
      // the page showed a count; if the audience changed since, show the new number instead of sending to a different crowd
      if (!Number.isInteger(b.expected_count) || b.expected_count !== now.count) throw Object.assign(new ApiError(409, 'count_changed', `The audience is now ${now.count} people. Check it and press Send again.`), { extra: { count: now.count } })
      const started = await db(svc('email_campaign_start', { p_user_id: admin.id, p_event_id: ev.id, p_name: text(b.name, 120) || subject, p_subject: subject, p_message: text(b.message, 2000), p_filter: filter }))
      const first = await drainCampaign(ctx, started.campaign_id)
      return { ok: true, campaign_id: started.campaign_id, queued: started.queued, ...first }
    },

    async 'email-drain'(req, ctx) {
      post(req); await requireAdmin(req, ctx)
      const b = await body(req)
      if (!UUID.test(String(b.campaign_id || ''))) throw new ApiError(400, 'validation', 'Unknown campaign')
      return drainCampaign(ctx, b.campaign_id)
    },

    async 'email-campaigns'(req, ctx) {
      get(req); await requireAdmin(req, ctx)
      const id = q(req).get('id')
      const svc = needSvc(ctx)
      if (id) { if (!UUID.test(id)) throw new ApiError(400, 'validation', 'Unknown campaign'); const d = await db(svc('email_campaign_detail', { p_campaign_id: id })); if (!d) throw new ApiError(404, 'not_found', 'Campaign not found'); return d }
      return { campaigns: await db(svc('email_campaigns_list', { p_limit: 30 })) }
    },
  }
  return { ...actions, _internal: { drainCampaign, runReminders, accountInfo } }
}
