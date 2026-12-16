// The "open this app's own share screen" links for the share buttons. Pure: no React, no network.
//   Facebook: its share dialog with the link (Facebook builds the card from the page's Open Graph tags, middleware.js)
//   X:        the free intent link  https://x.com/intent/post?text=...&url=...  (no X API, no cost)
//   SMS:      sms:?&body=...   (the "?&" form opens the text composer on both iOS and Android)
import { eventTitle } from './text.js'
import { formatDateRange, formatTime } from './eventTime.js'

export const facebookShareUrl = (url) => 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url)

// X shows a link as 23 characters whatever its length, so the text gets 280 - 23 - 1.
export const X_TEXT_MAX = 250
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const clip = (s, n) => { const a = Array.from(s); return a.length <= n ? s : a.slice(0, n - 1).join('').trimEnd() + '…' }

// "Best of the Best · Sat, Dec 12 at 9 PM · Club Caribbean, Detroit"
export function shareLine(ev, now = new Date()) {
  const date = formatDateRange(ev, now)
  const time = formatTime(ev?.start_time)
  const when = [date, time].filter(Boolean).join(' at ')
  const venue = [oneLine(ev?.venue), oneLine(ev?.city)].filter(Boolean)
  if (venue.length === 2 && venue[0].toLowerCase().endsWith(venue[1].toLowerCase())) venue.pop()
  return [oneLine(eventTitle(ev)), when, venue.join(', ')].filter(Boolean).join(' · ')
}

export function xIntentUrl({ text, url }) {
  return 'https://x.com/intent/post?text=' + encodeURIComponent(clip(oneLine(text), X_TEXT_MAX)) + '&url=' + encodeURIComponent(url)
}

export const smsHref = (body) => 'sms:?&body=' + encodeURIComponent(body)

// Is this a phone / tablet that can open an sms: link? (Desktop browsers have no texting app: the button copies the message instead.)
export function canOpenSms(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false
  const ua = nav.userAgent || ''
  return /iPhone|iPad|iPod|Android/i.test(ua) || (/Macintosh/i.test(ua) && (nav.maxTouchPoints || 0) > 1)
}

// Open a link in a new tab from a tap. -> true when it opened. No 'noopener' feature: with it, browsers return null even
// when the tab DID open (so a working share read as "blocked"); the opener is cut by hand instead.
export function openTab(href, openImpl = typeof window !== 'undefined' ? (...a) => window.open(...a) : null) {
  let w = null
  try { w = openImpl ? openImpl(href, '_blank') : null } catch { w = null }
  if (!w) return false
  try { w.opener = null } catch { /* ignore */ }
  return true
}
