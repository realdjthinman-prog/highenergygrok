// Forward mail that arrives at any @highenergy.app address (support@, reports@, digest@, alerts@, admin@, ...) to the admin
// recipients (ADMIN_NOTIFY_EMAILS). Resend receives the mail (root MX) and calls POST /api/rsvp/email-webhook with
// "email.received"; that handler verifies the Svix signature and then calls forwardInboundEmail().
//   - subject "[support@] <original subject>", original sender / recipient shown at the top
//   - Reply-To = the original sender, so replying from Gmail goes to the customer
//   - attachments are copied when they fit (Resend caps a message at 40 MB; we stop at ~20 MB of attachments)
//   - loop protection: our own forwards carry X-HE-Forwarded; a received mail with that header is not forwarded again.
//     Mail from notify@ is otherwise forwarded (our own alerts that bounce back to an @highenergy.app address are useful to see).
//   - bounces / auto-replies from mailer-daemon, postmaster are skipped
//   - idempotent per received email id (Resend Idempotency-Key, 24 h) and per webhook delivery (svix-id)
import { adminRecipients, emailEnv, esc, parseEmails, sendEmail } from './email.js'

const RESEND = 'https://api.resend.com'
export const FORWARD_HEADER = 'X-HE-Forwarded'
const MAX_ATTACH_BYTES = 20 * 1024 * 1024

const addrOf = (s) => {
  const m = String(s ?? '').match(/<([^>]+)>/)
  return String(m ? m[1] : s ?? '').trim().toLowerCase()
}
const listOf = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => (typeof x === 'object' && x ? (x.email || x.address || '') : x)).filter(Boolean)

export function headerValue(headers, name) {
  if (!headers) return ''
  const want = name.toLowerCase()
  if (Array.isArray(headers)) {
    const h = headers.find((x) => String(x?.name || '').toLowerCase() === want)
    return h ? String(h.value ?? '') : ''
  }
  if (typeof headers === 'object') {
    for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want) return Array.isArray(v) ? v.join(', ') : String(v ?? '')
  }
  return ''
}

export function skipReason(email) {
  const from = addrOf(email?.from)
  const subject = String(email?.subject || '')
  if (headerValue(email?.headers, FORWARD_HEADER)) return 'own_forward'
  if (/^(mailer-daemon|postmaster)@/.test(from) || /^(mailer-daemon|postmaster)$/.test(from)) return 'bounce'
  if (/^(undeliverable|undelivered mail|delivery status notification|mail delivery failed|returned mail|failure notice)/i.test(subject.trim())) return 'bounce'
  if (/^auto(matic)?[- ]?(reply|response)/i.test(headerValue(email?.headers, 'Auto-Submitted')) ) return 'auto_reply'
  return null
}

export function mailboxLabel(email) {
  const all = [...listOf(email?.to), ...listOf(email?.cc), ...listOf(email?.received_for), ...listOf(email?.bcc)].map(addrOf)
  const ours = all.find((a) => a.endsWith('@highenergy.app'))
  return (ours || all[0] || 'highenergy.app').split('@')[0] + '@'
}

async function resendGet(path, key, fetchImpl) {
  const r = await fetchImpl(RESEND + path, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(10000) })
  const text = await r.text()
  let json = null; try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  if (!r.ok) { const e = new Error('resend ' + r.status + ' ' + path.split('?')[0]); e.status = r.status; throw e }
  return json?.data && !Array.isArray(json.data) && typeof json.data === 'object' && !json.id ? json.data : json
}

// event: the verified webhook payload. Returns { ok, forwarded?, skipped?, id?, error? }.
export async function forwardInboundEmail(event, { env = process.env, fetch: fetchImpl = globalThis.fetch, log = () => {}, deliveryId = '' } = {}) {
  const cfg = emailEnv(env)
  const emailId = String(event?.data?.email_id || event?.data?.id || '')
  if (!emailId) return { ok: true, skipped: 'no_email_id' }
  if (!cfg.configured) return { ok: false, error: 'no_resend_key', retryable: true }
  const to = adminRecipients(env)
  if (!to.length) return { ok: false, error: 'no_admin_recipients', retryable: false }

  let email
  try { email = await resendGet('/emails/receiving/' + encodeURIComponent(emailId), cfg.key, fetchImpl) }
  catch (e) {
    // fall back to the webhook metadata (no body) only if the received email is gone
    if (e.status === 404) email = { ...(event.data || {}), text: '(The message body could not be loaded from Resend.)' }
    else return { ok: false, error: String(e.message), retryable: true }
  }
  const skip = skipReason(email)
  if (skip) { log({ inbound: emailId, skipped: skip }); return { ok: true, skipped: skip } }

  const sender = String(email.from || event?.data?.from || '').trim()
  const senderAddr = addrOf(sender)
  const label = mailboxLabel({ ...event?.data, ...email })
  const subject = '[' + label + '] ' + (String(email.subject || event?.data?.subject || '').trim() || '(no subject)')
  const rcpts = [...listOf(email.to), ...listOf(event?.data?.to)].filter((v, i, a) => a.indexOf(v) === i).join(', ')
  const when = String(email.created_at || event?.created_at || '')

  // attachments
  const attachments = []
  let attachNote = ''
  try {
    const meta = Array.isArray(email.attachments) ? email.attachments : []
    if (meta.length) {
      const listed = await resendGet('/emails/receiving/' + encodeURIComponent(emailId) + '/attachments', cfg.key, fetchImpl).catch(() => null)
      const rows = Array.isArray(listed?.data) ? listed.data : Array.isArray(listed) ? listed : meta
      let total = 0
      for (const a of rows) {
        if (!a?.download_url) continue
        const resp = await fetchImpl(a.download_url, { signal: AbortSignal.timeout(15000) })
        if (!resp.ok) { attachNote = 'Some attachments could not be downloaded.'; continue }
        const buf = Buffer.from(await resp.arrayBuffer())
        if (total + buf.length > MAX_ATTACH_BYTES) { attachNote = 'Some attachments were too large to forward; open the email in Resend to get them.'; continue }
        total += buf.length
        attachments.push({ filename: String(a.filename || 'attachment'), content: buf.toString('base64'), ...(a.content_type ? { content_type: a.content_type } : {}) })
      }
    }
  } catch { attachNote = 'Attachments could not be loaded; open the email in Resend to get them.' }

  const headText = ['From: ' + sender, 'To: ' + rcpts, when ? 'Received: ' + when : '', attachNote].filter(Boolean).join('\n')
  const text = headText + '\n\n' + String(email.text || (email.html ? String(email.html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '') || '')
  const headHtml = '<div style="font:13px/1.5 Arial,sans-serif;color:#444;border-left:3px solid #f97316;padding:6px 10px;margin:0 0 14px">'
    + '<div><b>From:</b> ' + esc(sender) + '</div><div><b>To:</b> ' + esc(rcpts) + '</div>'
    + (when ? '<div><b>Received:</b> ' + esc(when) + '</div>' : '')
    + (attachNote ? '<div>' + esc(attachNote) + '</div>' : '') + '</div>'
  const bodyHtml = email.html ? String(email.html) : '<pre style="white-space:pre-wrap;font:14px/1.5 Arial,sans-serif">' + esc(email.text || '') + '</pre>'

  const replyTo = parseEmails(senderAddr)[0] || null
  const sent = await sendEmail({
    to, subject, text, html: headHtml + bodyHtml,
    ...(replyTo ? { replyTo } : {}),
    ...(attachments.length ? { attachments } : {}),
    headers: { [FORWARD_HEADER]: emailId },
    idempotencyKey: 'inbound-forward-' + emailId,
    tags: [{ name: 'kind', value: 'inbound_forward' }],
  }, { env, fetch: fetchImpl, log, timeoutMs: 20000 })
  if (!sent.ok) {
    // same key + different payload within 24 h is refused by Resend; a retry of the identical payload returns the first result
    log({ inbound: emailId, forwarded: false, error: sent.error || sent.skipped })
    return { ok: false, error: sent.error || sent.skipped, retryable: sent.retryable !== false }
  }
  log({ inbound: emailId, forwarded: true, id: sent.id, attachments: attachments.length, delivery: deliveryId ? 'webhook' : '' })
  return { ok: true, forwarded: true, id: sent.id, attachments: attachments.length }
}
