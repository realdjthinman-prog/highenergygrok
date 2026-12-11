// Transactional e-mail through the Resend REST API (https://resend.com/docs/api-reference/emails/send-email). Server only.
// Env (Vercel):
//   RESEND_API_KEY        required to send; unset = every send is a logged no-op (nothing throws, nothing is sent)
//   RESEND_FROM           optional, default "High Energy Events <notify@highenergy.app>" (the domain must be verified in Resend)
//   RESEND_REPLY_TO       optional reply-to address
//   ADMIN_NOTIFY_EMAILS   optional comma list of admin alert recipients; unset = the admins' own account e-mails (app_admins)
// sendEmail never throws: callers get { ok, skipped?, status?, id?, error? } and can decide whether to retry. The key and
// recipient addresses are never logged.
export const DEFAULT_FROM = 'High Energy Events <notify@highenergy.app>'
const RESEND_URL = 'https://api.resend.com/emails'
const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

// "a@x.com, B@y.com;a@x.com" -> ['a@x.com', 'b@y.com'] (lower-cased, de-duplicated, invalid entries dropped)
export function parseEmails(list) {
  const out = []
  for (const raw of String(list ?? '').split(/[,;\n]/)) {
    const e = raw.trim().toLowerCase()
    if (e && EMAIL_RE.test(e) && !out.includes(e)) out.push(e)
  }
  return out
}

export function emailEnv(env = process.env) {
  const key = String(env.RESEND_API_KEY || '').trim()
  return {
    configured: !!key, key,
    from: String(env.RESEND_FROM || '').trim() || DEFAULT_FROM,
    replyTo: String(env.RESEND_REPLY_TO || '').trim() || null,
    adminEmails: parseEmails(env.ADMIN_NOTIFY_EMAILS),
  }
}

// Who gets an admin alert: ADMIN_NOTIFY_EMAILS when set, else the admin accounts' e-mails the database handed us.
export function adminRecipients(env, fallback = []) {
  const set = emailEnv(env).adminEmails
  return set.length ? set : parseEmails(Array.isArray(fallback) ? fallback.join(',') : '')
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// msg: { to: string | string[], subject, html?, text?, idempotencyKey?, tags? }
export async function sendEmail(msg, { env = process.env, fetch: fetchImpl = globalThis.fetch, log = (o) => console.log(JSON.stringify({ email: true, ...o })), timeoutMs = 8000 } = {}) {
  try {
    const cfg = emailEnv(env)
    const to = parseEmails(Array.isArray(msg?.to) ? msg.to.join(',') : msg?.to)
    if (!cfg.configured) { log({ skipped: 'no_resend_key', subject: String(msg?.subject || '').slice(0, 80) }); return { ok: false, skipped: 'no_resend_key' } }
    if (!to.length) { log({ skipped: 'no_recipients' }); return { ok: false, skipped: 'no_recipients' } }
    if (!msg?.subject || (!msg.html && !msg.text)) { log({ skipped: 'empty_message' }); return { ok: false, skipped: 'empty_message' } }
    const body = { from: cfg.from, to, subject: String(msg.subject).slice(0, 200), ...(msg.html ? { html: msg.html } : {}), ...(msg.text ? { text: msg.text } : {}),
                   ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}), ...(Array.isArray(msg.tags) && msg.tags.length ? { tags: msg.tags } : {}) }
    const headers = { Authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json', ...(msg.idempotencyKey ? { 'Idempotency-Key': String(msg.idempotencyKey).slice(0, 256) } : {}) }
    const r = await fetchImpl(RESEND_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined })
    const text = await r.text().catch(() => '')
    let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
    if (r.ok) { log({ sent: true, status: r.status, id: json?.id ?? null, recipients: to.length }); return { ok: true, status: r.status, id: json?.id ?? null } }
    const error = `resend ${r.status}: ${String(json?.message || json?.name || text || 'error').replace(/re_[A-Za-z0-9_]+/g, '[key]').slice(0, 200)}`
    log({ sent: false, status: r.status, error })
    // 429 / 5xx are worth retrying later; other 4xx (bad domain, bad address, bad key) will not fix themselves
    return { ok: false, status: r.status, error, retryable: r.status === 429 || r.status >= 500 }
  } catch (e) {
    const error = `resend: ${String(e?.message || e).replace(/re_[A-Za-z0-9_]+/g, '[key]').slice(0, 200)}`
    try { log({ sent: false, error }) } catch { /* logging must not throw either */ }
    return { ok: false, error, retryable: true }
  }
}
