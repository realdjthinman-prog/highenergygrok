// Daily health check for the external event sweep. Alert state lives in the existing admin-only audit log.
import { createHash, timingSafeEqual } from 'node:crypto'
import { SUPABASE_URL, sendJson } from './supabaseAdmin.js'
import { discoverySecretMatches, scrubDiscovery } from './instagramDiscovery.js'
import { emailEnv, esc, parseEmails, sendEmail } from './email.js'
import { grokKey } from './grok.js'

export const OWNER_ID = '1b9fe066-15b8-4239-b19c-ec5830b97ba6'
export const ADMIN_DISCOVERY_URL = 'https://highenergy.app/admin/discovery'
export const ADMIN_SOCIAL_URL = 'https://highenergy.app/admin/social'
const HOUR = 3600000
const DAY = 24 * HOUR
const STATE_ACTION = 'sweep_health_state'
const TEST_ACTION = 'sweep_health_test_email'
const START = Date.parse('2026-12-30T08:00:00-05:00')

export const detroitDay = (ms) => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(ms))

const iso = (ms) => new Date(ms).toISOString()
const matches = (given, secret) => {
  if (typeof secret !== 'string' || !secret || typeof given !== 'string') return false
  return timingSafeEqual(createHash('sha256').update(given).digest(), createHash('sha256').update('Bearer ' + secret).digest())
}
const ok = (detail = '') => ({ status: 'ok', detail })
const fail = (problem, detail) => ({ status: 'fail', problem, detail })

export function instagramCheck(out) {
  if (out?.status === 200 && out.body?.ok === true) return ok('Instagram lookup succeeded')
  const b = out?.body || {}
  const code = Number(b.meta?.code)
  const message = [b.message, b.meta?.message].filter(Boolean).join(' ')
  const permission = code === 3 || code === 10 || (code >= 200 && code <= 299) || /permission|reconnect/i.test(message)
  const expired = code === 190 || code === 102 || /expired|revoked/i.test(message)
  const connection = permission || expired || ['reconnect', 'reconnect_for_discovery', 'meta_not_configured'].includes(b.error)
  const reconnect = 'Open ' + ADMIN_SOCIAL_URL + ' and click "Reconnect Facebook for posting", allowing all requested permissions. Do not disconnect first.'
  if (connection) {
    const problem = permission && !expired ? 'Instagram permission is missing' : 'Instagram connection needs reconnecting'
    const plain = permission && !expired
      ? 'The Instagram test lookup failed because a required permission is missing.'
      : 'The Instagram test lookup failed. The Facebook/Instagram connection may have expired, been revoked, or been disconnected.'
    return fail(problem, plain + ' ' + reconnect)
  }
  const problem = out?.status === 429 ? 'Instagram is limiting requests' : 'Instagram lookup failed'
  const detail = out?.status === 429
    ? 'Instagram temporarily limited the test lookup. The next daily check will try again.'
    : 'The daily Instagram test lookup failed.'
  return fail(problem, detail + (message ? ' Details: ' + message.slice(0, 400) : '') +
    ' If it continues, open ' + ADMIN_SOCIAL_URL + ' and click "Reconnect Facebook for posting".')
}

export async function checkXai(env, fetchImpl) {
  const key = grokKey(env)
  const fix = ' Check the xAI account and the XAI_API_KEY setting in Vercel so the site can read flyers.'
  if (!key) return fail('flyer reading is not configured', 'The xAI key for reading flyers is missing.' + fix)
  try {
    const r = await fetchImpl('https://api.x.ai/v1/api-key', {
      method: 'GET', headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(10000),
    })
    if (r.status === 404) {
      const m = await fetchImpl('https://api.x.ai/v1/models', {
        method: 'GET', headers: { Authorization: 'Bearer ' + key }, redirect: 'error', signal: AbortSignal.timeout(10000),
      })
      return m.ok ? ok('xAI key check succeeded') : fail('flyer reading is failing', 'xAI returned HTTP ' + m.status + '.' + fix)
    }
    if (!r.ok) return fail('flyer reading is failing', 'The xAI key check failed (HTTP ' + r.status + ').' + fix)
    const b = await r.json()
    if (b?.team_blocked || b?.api_key_blocked || b?.api_key_disabled) {
      return fail('flyer reading is failing', 'The xAI key or account is blocked or disabled.' + fix)
    }
    return ok('xAI key check succeeded')
  } catch {
    return fail('flyer reading is failing', 'The daily check could not verify the xAI flyer-reading service.' + fix)
  }
}

export function evaluateSources({ now, lastChecked, recentEvents, recentReviews }) {
  const checked = lastChecked ? Date.parse(lastChecked) : NaN
  const hasChecked = Number.isFinite(checked)
  const recent = hasChecked && now - checked <= 36 * HOUR
  let sweep
  if (recent) sweep = ok('Sources were checked within the last 36 hours')
  else if (!hasChecked && detroitDay(now) <= '2026-12-31') sweep = ok('Waiting for the first daily sweep')
  else sweep = fail('daily sweep has not run', hasChecked
    ? 'No event sources have been checked in the last 36 hours. The 8 AM ET daily sweep may have stopped. Check that the daily sweep is still running.'
    : 'No event sources have ever been marked as checked. The 8 AM ET daily sweep may not be running. Check the daily sweep.')

  let events
  if (recentEvents > 0 || recentReviews > 0) events = ok('New events were found within the last 4 days')
  else if (now - START < 4 * DAY) events = ok('The daily sweep has not yet had 4 days to collect events')
  else if (!recent) events = { status: 'unknown', detail: 'Not evaluated because sources have not been checked recently' }
  else events = fail('no new events in 4 days', 'Sources are being checked, but the sweep has not published any new events or added any to the review list in 4 days. Check the sources and the discovery page.')
  return { sweep, events }
}

export function makeMessage(title, detail) {
  const text = detail + '\n\nEvent discovery: ' + ADMIN_DISCOVERY_URL
  return {
    subject: 'High Energy event sweep: ' + title,
    text,
    html: '<p>' + esc(detail) + '</p><p><a href="' + ADMIN_DISCOVERY_URL + '">Open event discovery</a></p>',
  }
}

const RECOVERED = {
  instagram: 'The Instagram test lookup is working again.',
  sweep: 'The daily event sweep is checking sources again.',
  events: 'The event sweep is finding new events again.',
  xai: 'The xAI flyer-reading check is working again.',
  database: 'The health check can read the event discovery data again.',
}

export function planNotifications(checks, previous, now) {
  const state = structuredClone(previous || {})
  const notifications = []
  const suppressed = []
  const day = detroitDay(now)
  for (const [key, check] of Object.entries(checks)) {
    const prev = state[key] || { active: false, last_alert_day: null }
    if (check.status === 'fail') {
      if (prev.last_alert_day === day) {
        suppressed.push(key)
      } else {
        notifications.push({
          key, kind: 'alert', ...makeMessage(check.problem, check.detail),
          next: { active: true, last_alert_day: day, problem: check.problem, alerted_at: iso(now) },
        })
      }
    } else if (check.status === 'ok' && prev.active) {
      notifications.push({
        key, kind: 'recovered',
        ...makeMessage('recovered - ' + prev.problem, 'Recovered: ' + (RECOVERED[key] || 'This problem is fixed.')),
        next: { ...prev, active: false, recovered_at: iso(now) },
      })
    }
  }
  return { notifications, suppressed }
}

function store(ctx) {
  const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
  const headers = { apikey: key, Authorization: 'Bearer ' + key, 'content-type': 'application/json' }
  async function request(path, init = {}) {
    if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
    const r = await ctx.fetch(SUPABASE_URL + path, { ...init, headers: { ...headers, ...(init.headers || {}) }, signal: AbortSignal.timeout(10000) })
    if (!r.ok) throw new Error('Database request failed (' + path.split('?')[0].split('/')[3] + ', HTTP ' + r.status + ')')
    const text = await r.text()
    return text ? JSON.parse(text) : null
  }
  async function select(table, params) {
    const rows = await request('/rest/v1/' + table + '?' + new URLSearchParams(params).toString())
    if (!Array.isArray(rows)) throw new Error('Unexpected database response')
    return rows
  }
  return {
    select,
    async load(action = STATE_ACTION) {
      const rows = await select('admin_audit_log', { select: 'id,after', action: 'eq.' + action, order: 'id.desc', limit: '1' })
      if (!rows.length) return null
      if (!rows[0].after || typeof rows[0].after !== 'object' || Array.isArray(rows[0].after)) throw new Error('Saved alert state is invalid')
      return rows[0].after
    },
    async save(action, state) {
      await request('/rest/v1/admin_audit_log', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ actor_kind: 'system', action, after: state }),
      })
    },
    async owner() {
      const u = await request('/auth/v1/admin/users/' + OWNER_ID)
      return u?.id === OWNER_ID ? (parseEmails(u.email)[0] || '') : ''
    },
  }
}

// ADMIN_NOTIFY_EMAILS (Vercel) wins when set, so alerts reach a real inbox; else the owner account's login e-mail.
export async function alertRecipient(ctx, db) {
  const list = emailEnv(ctx?.env || {}).adminEmails
  return list.length ? list.join(',') : await db.owner()
}

export async function recordSweepCheck(ctx, username) {
  try {
    const key = ctx.env.SUPABASE_SERVICE_ROLE_KEY
    if (!key) return
    const now = iso(ctx.now())
    const params = new URLSearchParams({ platform: 'eq.instagram', handle: 'eq.' + String(username).toLowerCase() })
    const r = await ctx.fetch(SUPABASE_URL + '/rest/v1/discovery_sources?' + params.toString(), {
      method: 'PATCH',
      headers: { apikey: key, Authorization: 'Bearer ' + key, 'content-type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ last_checked_at: now, updated_at: now }),
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) ctx.log({ action: 'instagram-discovery', warning: 'Could not record source check', status: r.status })
  } catch {
    ctx.log({ action: 'instagram-discovery', warning: 'Could not record source check' })
  }
}

export async function handleSweepHealth(req, ctx, res, lookup) {
  const url = new URL(req.url || '/', 'http://local')
  const p = url.searchParams
  // Vercel may include the dynamic route's action in the query.
  const allowed = new Set(['dry_run', 'test_email', 'action'])
  let invalid = false
  for (const k of p.keys()) if (!allowed.has(k) || p.getAll(k).length > 1) invalid = true
  if (p.has('dry_run') && p.get('dry_run') !== '1') invalid = true
  if (p.has('test_email') && p.get('test_email') !== '1') invalid = true
  if (p.has('dry_run') && p.has('test_email')) invalid = true
  const mode = p.has('test_email') ? 'test' : p.has('dry_run') ? 'dry_run' : 'live'

  const cron = matches(req.headers?.authorization, ctx.env.CRON_SECRET)
  // The sweep credential may only preview results or send a test to the fixed owner account.
  const diagnostic = (mode === 'dry_run' || mode === 'test') && discoverySecretMatches(req, ctx.env)
  if (!cron && !diagnostic) return sendJson(res, 401, { error: 'unauthorized' })
  if (invalid) return sendJson(res, 400, { error: 'invalid_options' })
  if (mode === 'test' ? req.method !== 'POST' : req.method !== 'GET') return sendJson(res, 405, { error: 'method_not_allowed' })

  const now = ctx.now()
  const db = store(ctx)
  const configuration = {
    RESEND_API_KEY: emailEnv(ctx.env).configured,
    SUPABASE_SERVICE_ROLE_KEY: !!ctx.env.SUPABASE_SERVICE_ROLE_KEY,
    CRON_SECRET: !!ctx.env.CRON_SECRET,
    XAI_API_KEY: !!grokKey(ctx.env),
  }
  const missing = Object.entries(configuration).filter(([, present]) => !present).map(([name]) => name)
  const secrets = [ctx.env.CRON_SECRET, ctx.env.IG_DISCOVERY_SECRET, ctx.env.SUPABASE_SERVICE_ROLE_KEY,
    ctx.env.RESEND_API_KEY, grokKey(ctx.env), ctx.env.META_IMPORT_TOKEN_KEY, ctx.meta?.token]

  const reply = (status, body) => sendJson(res, status, scrubDiscovery(body, secrets))

  if (mode === 'test') {
    try {
      const previous = await db.load(TEST_ACTION)
      const day = detroitDay(now)
      if (previous?.day === day) return reply(200, { ok: true, mode, sent: false, skipped: 'already_sent_today' })
      const to = await alertRecipient(ctx, db)
      if (!to) return reply(503, { error: 'owner_email_unavailable' })
      const msg = makeMessage('TEST - email alerts', 'TEST: This is a test email. High Energy event discovery will email you if the daily sweep has a problem, and again when it recovers. No action is needed.')
      const sent = await sendEmail({ ...msg, to, idempotencyKey: 'sweep-health-test-' + day }, { env: ctx.env, fetch: ctx.fetch })
      if (!sent.ok) return reply(502, { error: 'email_failed', detail: sent.error || sent.skipped })
      await db.save(TEST_ACTION, { day, sent_at: iso(now) })
      return reply(200, { ok: true, mode, sent: true, subject: msg.subject, recipient: 'owner', id: sent.id || null })
    } catch (e) {
      return reply(500, { error: 'test_failed', message: String(e?.message || e) })
    }
  }

  const checks = {}
  const since = iso(now - 4 * DAY)
  const [instagram, xai, data, saved, owner] = await Promise.all([
    Promise.resolve().then(() => lookup()).then(instagramCheck).catch(() => instagramCheck({ status: 500, body: { message: 'The Instagram lookup could not run.' } })),
    checkXai(ctx.env, ctx.fetch),
    Promise.all([
      db.select('discovery_sources', { select: 'last_checked_at', last_checked_at: 'not.is.null', order: 'last_checked_at.desc', limit: '1' }),
      db.select('events', { select: 'id,created_at', source: 'eq.sweep', or: '(inserted_via.is.null,inserted_via.neq.sweep_backfill)', created_at: 'gte.' + since, order: 'created_at.desc', limit: '1' }),
      db.select('event_review_queue', { select: 'id,created_at', created_at: 'gte.' + since, order: 'created_at.desc', limit: '1' }),
    ]).then(v => ({ value: v })).catch(() => ({ error: true })),
    db.load().then(v => ({ value: v || {} })).catch(e => ({ error: String(e?.message || e) })),
    alertRecipient(ctx, db).then(v => ({ value: v })).catch(() => ({ value: '' })),
  ])
  checks.instagram = instagram
  if (data.error) {
    checks.sweep = { status: 'unknown', detail: 'Could not read sweep activity' }
    checks.events = { status: 'unknown', detail: 'Could not read discovered events' }
    checks.database = fail('health check could not read event data', 'The daily health check could not read the event discovery database. Check the discovery page and the database.')
  } else {
    const [sources, events, reviews] = data.value
    Object.assign(checks, evaluateSources({ now, lastChecked: sources[0]?.last_checked_at || null, recentEvents: events.length, recentReviews: reviews.length }))
    checks.database = ok('Event discovery data is readable')
  }
  checks.xai = xai

  const state = saved.error ? {} : structuredClone(saved.value)
  const plan = planNotifications(checks, state, now)
  const strip = ({ next, ...n }) => n
  const summary = {
    ok: true,
    mode,
    checked_at: iso(now),
    last_checked_at: data.value?.[0]?.[0]?.last_checked_at || null,
    checks,
    missing_env: missing,
    recipient_available: !!owner.value,
    suppressed: plan.suppressed,
  }
  if (saved.error) summary.state_error = saved.error

  if (mode === 'dry_run' || (ctx.env.VERCEL_ENV && ctx.env.VERCEL_ENV !== 'production')) {
    return reply(saved.error ? 503 : 200, { ...summary, ok: !saved.error, mode: 'dry_run', would_send: plan.notifications.map(strip) })
  }

  // If deduplication state cannot be read, do not send untracked alerts.
  if (saved.error) {
    let warned = false
    if (owner.value) {
      const msg = makeMessage('health check could not read alert history', 'The daily health check could not read its saved alert history. Check the discovery page and the database.')
      const result = await sendEmail({ ...msg, to: owner.value, idempotencyKey: 'sweep-health-state-error-' + detroitDay(now) }, { env: ctx.env, fetch: ctx.fetch })
      warned = result.ok
    }
    return reply(503, { ...summary, ok: false, error: 'state_unavailable', warning_sent: warned })
  }
  if (plan.notifications.length && !owner.value) {
    return reply(503, { ...summary, ok: false, error: 'owner_email_unavailable' })
  }

  const sent = []
  const errors = []
  for (const n of plan.notifications) {
    const id = createHash('sha256').update(JSON.stringify([n.key, n.kind, detroitDay(now), n.subject, state[n.key] || null])).digest('hex')
    const result = await sendEmail({ to: owner.value, subject: n.subject, text: n.text, html: n.html, idempotencyKey: 'sweep-health-' + id }, { env: ctx.env, fetch: ctx.fetch })
    if (!result.ok) {
      errors.push({ key: n.key, error: result.error || result.skipped || 'email_failed' })
      continue
    }
    state[n.key] = n.next
    sent.push({ key: n.key, kind: n.kind, subject: n.subject })
    try {
      await db.save(STATE_ACTION, state)
    } catch {
      return reply(500, { ...summary, ok: false, sent, error: 'state_save_failed', errors })
    }
  }
  return reply(errors.length ? 502 : 200, { ...summary, ok: !errors.length, sent, errors })
}
