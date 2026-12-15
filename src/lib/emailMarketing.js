// The browser side of the e-mail features (api/_lib/emailMarketing.js): the marketing opt-in a guest ticks, the unsubscribe page, the admin campaign tool.
// Consent is NEVER on by default: nothing here opts anyone in unless the person ticked the box (or switched it on in their profile).
export const OPT_IN_LABEL = 'Email me about upcoming High Energy events'
export const OPT_IN_HINT = 'Optional. Unsubscribe any time. Reminders for events you book are separate.'

// What the checkbox should do for this account, from the server's answer: shown only when the e-mail tools are live (the database update is applied),
// the account is not already opted in, and the address has not bounced / complained.
export function optInView(state) {
  if (!state || state.not_ready) return { show: false }
  if (state.opt_in || state.suppressed) return { show: false }
  return { show: true }
}

// The audience the admin picked, in the shape the API takes.
export function audienceFilter({ mode, eventIds = [], seriesIds = [], excludeRsvped = true } = {}) {
  return { mode: mode === 'everyone' ? 'everyone' : 'past', event_ids: eventIds, series_ids: seriesIds, exclude_rsvped: excludeRsvped !== false }
}
// "Title · Thu, Jan 7" (the subject the page starts with; the admin can change it)
export function defaultSubject(ev, formatDay) {
  const t = String(ev?.title || '').trim()
  const d = ev?.event_date && formatDay ? formatDay(ev.event_date) : ''
  return [t, d].filter(Boolean).join(' · ')
}
// Why the Send button is off (null = it can send). Order matters: the most useful fix first.
export function sendBlocker({ eventId, subject, count, hasAddress, resend, busy, pastEmpty }) {
  if (busy) return 'Working…'
  if (!resend) return 'Resend is not connected (RESEND_API_KEY is not set in Vercel).'
  if (!hasAddress) return 'Add your mailing address first. Marketing e-mail must carry it.'
  if (!eventId) return 'Pick the event to promote.'
  if (pastEmpty) return 'Pick at least one past event or series.'
  if (!String(subject || '').trim()) return 'Add a subject.'
  if (!Number.isInteger(count)) return 'Counting the audience…'
  if (count < 1) return 'Nobody is in this audience yet.'
  return null
}
export const sendLabel = (n) => `Send to ${n} ${n === 1 ? 'person' : 'people'}`
export const STATUS_TEXT = { queued: 'Waiting', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', bounced: 'Bounced', complained: 'Marked as spam', failed: 'Failed', skipped: 'Skipped' }
export const statusTone = (s) => (s === 'delivered' || s === 'sent' ? 'text-primary' : s === 'bounced' || s === 'complained' || s === 'failed' ? 'text-red-400' : 'text-gray-400')
// First 2 letters of the local part + dots, so the screen shows who it was without being a mailing list on display
export const maskEmail = (e) => { const [u, d] = String(e || '').split('@'); return d ? `${u.slice(0, 2)}${u.length > 2 ? '…' : ''}@${d}` : String(e || '') }

// Sends the campaign batch by batch (the API answers with what is left). onProgress({sent, failed, remaining}). Stops when nothing is left, when a batch
// makes no progress (rate limited: the daily run finishes it), or after 60 batches.
export async function drainAll(campaignId, first, { drain, onProgress = () => {} } = {}) {
  let sent = first?.sent || 0, failed = first?.failed || 0, remaining = first?.remaining ?? 0, stalled = false
  onProgress({ sent, failed, remaining })
  for (let i = 0; i < 60 && remaining > 0; i++) {
    const r = await drain(campaignId)
    sent += r.sent || 0; failed += r.failed || 0; remaining = r.remaining ?? 0
    onProgress({ sent, failed, remaining })
    if (!r.claimed || (!r.sent && !r.failed)) { stalled = remaining > 0; break }
  }
  return { sent, failed, remaining, stalled }
}
