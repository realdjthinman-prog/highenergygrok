// Admin e-mail alert for a newly scheduled social post (and for the Tuesday roundup draft that waits for approval).
// The database queues the alert (he_private.social_notify_outbox, trigger on social_sets; supabase/deploy/resend-admin-notify/);
// this module renders it and sends it through Resend. Pure rendering + a drain loop; the HTTP side is api/social/[action].js
// (action "notify", also run from the daily tick as a backstop). Nothing here can fail a schedule: it runs after the fact.
import { captionForSet, DEFAULT_SITE_ORIGIN } from '../../src/lib/socialCaption.js'
import { emailEnv, adminRecipients, sendEmail, esc } from './email.js'

const TZ = 'America/Detroit'
const PLATFORM_LABEL = { facebook: 'Facebook', instagram: 'Instagram' }

// "Fri, Dec 11, 9:00 PM EST" in Detroit time
export function detroitTime(iso) {
  const d = new Date(iso)
  if (!iso || Number.isNaN(d.getTime())) return null
  return new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d)
}

// event_date is a calendar date (YYYY-MM-DD, or midnight-UTC ISO on older rows): read the day part, never shift it by zone.
function dayLabel(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''))
  if (!m) return ''
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])))
}

const snippet = (s, n = 280) => { const t = String(s || '').replace(/\s+\n/g, '\n').trim(); return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t }

// item: one social_notify_claim row { id, kind, set, events, created_by_email, targets, admin_emails }
export function buildNotifyEmail(item, { origin = DEFAULT_SITE_ORIGIN, now = Date.now() } = {}) {
  const set = item?.set || {}
  const events = Array.isArray(item?.events) ? item.events : []
  const link = `${String(origin).replace(/\/+$/, '')}/admin/social`
  const name = String(set.name || 'Untitled set')
  const draft = item?.kind === 'roundup_draft'
  const platforms = (Array.isArray(set.platforms) ? set.platforms : []).map(p => PLATFORM_LABEL[p] || p)
  const targets = Array.isArray(item?.targets) ? item.targets.map(String) : []
  const when = detroitTime(set.scheduled_for)
  const postsNow = !!set.scheduled_for && Math.abs(Date.parse(set.scheduled_for) - now) < 5 * 60 * 1000 && Date.parse(set.scheduled_for) <= now + 60 * 1000
  let caption = ''
  try { caption = snippet(captionForSet(set, events, { origin })) } catch { caption = snippet(set.caption) }

  const rows = draft
    ? [['Weekend', set.weekend_start ? `${dayLabel(set.weekend_start)} – ${dayLabel(new Date(Date.parse(`${set.weekend_start}T00:00:00Z`) + 3 * 86400000).toISOString())}` : null], ['Created by', 'The Tuesday roundup (automatic)'], ['Status', 'Draft: nothing posts until you approve it']]
    : [['Scheduled for', when ? `${when}${postsNow ? ' (posts on the next run)' : ''}` : 'Not set'], ['Platforms', platforms.join(', ') || 'None picked'],
       ['Accounts', targets.length ? targets.join(', ') : 'The default Page / Instagram account'], ['Scheduled by', item?.created_by_email || 'An admin']]
  const rowList = rows.filter(r => r[1])
  const evLines = events.slice(0, 10).map(e => `${dayLabel(e.event_date)}${dayLabel(e.event_date) ? ' · ' : ''}${e.title || 'Untitled'}${e.venue ? ` @ ${e.venue}` : ''}`)
  const more = events.length > 10 ? `…and ${events.length - 10} more` : ''

  const subject = draft ? `Weekend roundup ready to approve: ${name}` : `Post scheduled${when ? ` for ${when}` : ''}: ${name}`
  const heading = draft ? 'Weekend roundup is ready to review' : 'New scheduled post'
  const intro = draft ? 'The weekly roundup draft was built. Review it and approve it before it can post.' : 'A post was just scheduled from the admin social tool.'
  const cta = draft ? 'Review and approve' : 'Open the social admin'

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f5;">
<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111;">
  <h2 style="margin:0 0 4px;color:#7c3aed;">${esc(heading)}</h2>
  <p style="margin:0 0 16px;color:#555;font-size:14px;">${esc(intro)}</p>
  <div style="background:#fff;border:1px solid #e4e4e7;border-radius:8px;padding:16px;">
    <p style="margin:0 0 10px;font-size:17px;font-weight:bold;">${esc(name)}</p>
    <table style="border-collapse:collapse;font-size:14px;width:100%;">${rowList.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#777;white-space:nowrap;vertical-align:top;">${esc(k)}</td><td style="padding:3px 0;">${esc(v)}</td></tr>`).join('')}</table>
    ${evLines.length ? `<p style="margin:14px 0 4px;font-size:13px;color:#777;">${events.length} event${events.length === 1 ? '' : 's'} in this post</p><ul style="margin:0;padding-left:18px;font-size:14px;">${evLines.map(l => `<li>${esc(l)}</li>`).join('')}${more ? `<li style="color:#777;">${esc(more)}</li>` : ''}</ul>` : ''}
    ${caption ? `<p style="margin:14px 0 4px;font-size:13px;color:#777;">Caption</p><div style="background:#f4f4f5;border-radius:6px;padding:10px;font-size:13px;white-space:pre-wrap;">${esc(caption)}</div>` : ''}
  </div>
  <p style="margin:20px 0;text-align:center;"><a href="${esc(link)}" style="display:inline-block;background:#7c3aed;color:#fff;padding:11px 26px;border-radius:6px;text-decoration:none;font-weight:bold;font-size:15px;">${esc(cta)}</a></p>
  <p style="margin:0;color:#999;font-size:11px;">You get this because you are a High Energy admin. Times are Detroit time.</p>
</div></body></html>`

  const text = [heading, '', name, ...rowList.map(([k, v]) => `${k}: ${v}`), '', ...(evLines.length ? [`${events.length} event${events.length === 1 ? '' : 's'}:`, ...evLines.map(l => `- ${l}`), ...(more ? [more] : []), ''] : []),
    ...(caption ? ['Caption:', caption, ''] : []), `${cta}: ${link}`].join('\n')
  return { subject, html, text }
}

// Send every waiting alert. svc = service-role RPC caller (makeRpc). Returns a summary; never throws (a failure is recorded on the
// row and retried by the next poke / tick, up to 5 attempts in the database).
export async function drainSocialNotify({ svc, env, fetch: fetchImpl, origin, log, limit = 5 }) {
  const cfg = emailEnv(env)
  // No key: leave the rows queued (the database drops them after 2 days) so turning Resend on later still sends fresh ones.
  if (!cfg.configured) return { skipped: 'no_resend_key', claimed: 0, sent: 0, failed: 0 }
  if (!svc) return { skipped: 'no_service_key', claimed: 0, sent: 0, failed: 0 }
  let items
  try { items = await svc('social_notify_claim', { p_limit: limit }) } catch (e) { return { skipped: 'rpc_unavailable', error: String(e?.message || e).slice(0, 160), claimed: 0, sent: 0, failed: 0 } }
  if (!Array.isArray(items)) items = []
  let sent = 0, failed = 0, nobody = 0
  for (const it of items) {
    const to = adminRecipients(env, it.admin_emails)
    let res
    if (!to.length) res = { ok: false, error: 'no admin e-mail address (set ADMIN_NOTIFY_EMAILS or give an admin account an e-mail)', retryable: false }
    else {
      let mail
      try { mail = buildNotifyEmail(it, { origin }) } catch (e) { mail = null; res = { ok: false, error: `render: ${String(e?.message || e).slice(0, 120)}`, retryable: false } }
      if (mail) res = await sendEmail({ to, ...mail, idempotencyKey: `social-notify/${it.id}/${it.attempt || 1}`, tags: [{ name: 'type', value: 'social_notify' }] }, { env, fetch: fetchImpl, log })
    }
    if (res.ok) sent++
    else { failed++; if (!to.length) nobody++ }
    // A permanent failure (bad domain / address / key) still counts as an attempt and is retried at most 5 times, then dropped.
    try { await svc('social_notify_finish', { p_id: it.id, p_ok: !!res.ok, p_error: res.ok ? null : res.error }) } catch (e) { log?.({ social_notify: 'finish_failed', id: it.id, error: String(e?.message || e).slice(0, 120) }) }
  }
  return { claimed: items.length, sent, failed, ...(nobody ? { no_recipients: nobody } : {}) }
}
