// The link-preview card for a promoter pass link (/p/<name>) shared into a chat (iMessage, WhatsApp, Slack...). Crawlers only: people open the app.
// info = pass_link_preview(slug) (anon; only an OPEN link with a name -> label, price, event). Nothing private is in it: no names, no counts, no token.
import { eventTitle } from './text.js'
import { formatDateRange, formatTimeRange } from './eventTime.js'

const dollars = (c) => { const n = Number(c) || 0; return '$' + (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2)) }
export const dealText = (info) => {
  const due = Number(info?.due_cents) || 0; const pct = Number(info?.pct_off) || 0
  return due === 0 ? 'Free pass' : pct > 0 ? pct + '% off · ' + dollars(due) : dollars(due)
}
const firstWord = (s) => String(s || '').trim().split(/\s+/)[0].slice(0, 30)

// -> { ev, override } for renderPreviewHtml, or null when the link is not previewable
export function passPreview(info, ev, slug, now = new Date()) {
  if (!info?.event_id || !ev?.id || !/^[A-Za-z0-9-]{2,32}$/.test(String(slug || ''))) return null
  const who = firstWord(info.label)
  const title = (who ? who + '’s link' : 'A pass') + ' · ' + eventTitle(ev)
  const when = [formatDateRange(ev, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' at ')
  const description = [dealText(info), when, [ev.venue, ev.venue_info?.city].filter(Boolean).join(', '), 'claim yours'].filter(Boolean).join(' · ')
  return { ev, override: { title, description, path: '/p/' + slug, open: '/p/' + slug + '?app=1' } }
}
