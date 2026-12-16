// The link-preview card for a promoter pass link (/p/<name> or highenergy.app/<name>) shared into a chat (iMessage, WhatsApp, Slack...). Crawlers only:
// people open the app. info = pass_link_preview(slug) (anon; label, price, event; open links only. A full or closed link never gets here: middleware sends it to the event page).
// A pass link reads as a CLAIM, so it can't be mistaken for a regular event share (/e/<id>: plain event name, "Sat, Dec 19 at 9 PM · ..."):
//   free   title "🎟 Claim your free spot · Afro Plus Dancehall"
//          desc  "Thinman sent you a free ticket · Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit"
//   priced title "🎟 Claim your ticket · Afro Plus Dancehall"
//          desc  "Thinman sent you a ticket · $16 entry (20% off) · Thu Jan 7 · 9PM · The Office Ultra Lounge, Detroit"
//   not open (full / expired / closed / paused): "Afro Plus Dancehall · This link is full", no claim language.
// The title stays under ~62 characters (iMessage / WhatsApp cut around 60-70) by shortening the event name, never the claim words; the date is in the
// description. Never a spot / remaining / claimed count.
import { eventTitle } from './text.js'
import { firstDay, lastDay, formatTimeShort } from './eventTime.js'

const dollars = (c) => { const n = Number(c) || 0; return '$' + (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2)) }
const isFree = (info) => !(Number(info?.due_cents) > 0)
export const dealText = (info) => {
  const due = Number(info?.due_cents) || 0; const pct = Number(info?.pct_off) || 0
  return due === 0 ? 'Free entry' : pct > 0 ? dollars(due) + ' entry (' + pct + '% off)' : dollars(due) + ' entry'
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
export function shortWhen(ev, now = new Date()) {
  const f = firstDay(ev), l = lastDay(ev)
  if (!f) return ''
  return l && l > f ? shortDay(f, now) + ' – ' + shortDay(l, now) : shortDay(f, now)
}

export const TITLE_MAX = 62
// code points, so the emoji counts as one character and is never split
const len = (s) => [...s].length
export function fitTitle(prefix, name, max = TITLE_MAX) {
  const room = max - len(prefix)
  const n = [...String(name || '').trim()]
  if (!n.length) return prefix.replace(/ · $/, '')
  return prefix + (n.length <= room ? n.join('') : n.slice(0, Math.max(8, room - 1)).join('').trimEnd() + '…')
}
export const CLAIM_EMOJI = '🎟 '
const CLOSED_TEXT = { sold_out: 'This link is full', full: 'This link is full', expired: 'This link has expired', closed: 'This link is closed', paused: 'This link is paused', claimed: 'This link was already used', revoked: 'This link is closed' }

// -> { ev, override } for renderPreviewHtml, or null when the link is not previewable
export function passPreview(info, ev, slug, now = new Date(), { emoji = true } = {}) {
  if (!info?.event_id || !ev?.id || !/^[A-Za-z0-9-]{2,32}$/.test(String(slug || ''))) return null
  const name = eventTitle(ev)
  const who = firstWord(info.label)
  const when = [shortWhen(ev, now), formatTimeShort(ev.start_time)].filter(Boolean)
  const where = [ev.venue, ev.venue_info?.city].filter(Boolean).join(', ')
  const state = info.state ? String(info.state) : 'open'   // older pass_link_preview only answers for open links
  let title, description
  if (state !== 'open') {
    const shut = CLOSED_TEXT[state] || 'This link is closed'
    title = fitTitle('', name, TITLE_MAX - len(' · ' + shut)) + ' · ' + shut
    description = [...when, where, 'See the event on High Energy'].filter(Boolean).join(' · ')
  } else {
    const free = isFree(info)
    title = fitTitle((emoji ? CLAIM_EMOJI : '') + (free ? 'Claim your free spot' : 'Claim your ticket') + ' · ', name)
    const sent = (who || 'Someone') + (free ? ' sent you a free ticket' : ' sent you a ticket')
    description = [sent, free ? '' : dealText(info), ...when, where].filter(Boolean).join(' · ')
  }
  return { ev, override: { title, description, path: '/p/' + slug, open: '/p/' + slug + '?app=1' } }
}
