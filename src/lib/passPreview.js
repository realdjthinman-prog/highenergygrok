// The link-preview card for a promoter pass link (/p/<name> or highenergy.app/<name>) shared into a chat (iMessage, WhatsApp, Slack...). Crawlers only:
// people open the app. info = pass_link_preview(slug) (anon; only an OPEN link with a name -> label, price, event). Nothing private is in it: no names
// beyond the sender's first word, no counts, no token. The card says what the link is FOR: the night, the day, the time, where, the offer and who sent it.
//   title        "Afro Plus Dancehall · Thu Jan 7 · 9PM"
//   description  "The Office Ultra Lounge, Detroit · Free entry with RSVP · Thinman invited you"
// Never a spot / remaining / claimed count (a recipient must not see how many are on the link).
import { eventTitle } from './text.js'
import { firstDay, lastDay, formatTimeShort } from './eventTime.js'

const dollars = (c) => { const n = Number(c) || 0; return '$' + (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2)) }
export const dealText = (info) => {
  const due = Number(info?.due_cents) || 0; const pct = Number(info?.pct_off) || 0
  return due === 0 ? 'Free entry with RSVP' : pct > 0 ? dollars(due) + ' entry (' + pct + '% off)' : dollars(due) + ' entry'
}
const firstWord = (s) => String(s || '').trim().split(/\s+/)[0].replace(/[’']s$/i, '').slice(0, 30)

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// 'Thu Jan 7' from a calendar day (YYYY-MM-DD, read off the string: no time zone shift). The year only when the night is not within the next ~10 months.
export function shortDay(key, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''))
  if (!m) return ''
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  const s = DOW[dt.getUTCDay()] + ' ' + MON[dt.getUTCMonth()] + ' ' + dt.getUTCDate()
  const far = Math.abs(dt.getTime() - now.getTime()) > 300 * 864e5
  return far ? s + ', ' + m[1] : s
}
// 'Thu Jan 7' or 'Fri Jan 8 – Sun Jan 10' (the event's own calendar days; times are the event's local time, as entered)
export function shortWhen(ev, now = new Date()) {
  const f = firstDay(ev), l = lastDay(ev)
  if (!f) return ''
  return l && l > f ? shortDay(f, now) + ' – ' + shortDay(l, now) : shortDay(f, now)
}

// -> { ev, override } for renderPreviewHtml, or null when the link is not previewable
export function passPreview(info, ev, slug, now = new Date()) {
  if (!info?.event_id || !ev?.id || !/^[A-Za-z0-9-]{2,32}$/.test(String(slug || ''))) return null
  const who = firstWord(info.label)
  const title = [eventTitle(ev), shortWhen(ev, now), formatTimeShort(ev.start_time)].filter(Boolean).join(' · ')
  const where = [ev.venue, ev.venue_info?.city].filter(Boolean).join(', ')
  const description = [where, dealText(info), who ? who + ' invited you' : 'You’re invited'].filter(Boolean).join(' · ')
  return { ev, override: { title, description, path: '/p/' + slug, open: '/p/' + slug + '?app=1' } }
}
