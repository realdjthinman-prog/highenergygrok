// "Share to WhatsApp" message (client-only: no backend, no Meta). The builder is pure: no React, no network.
//
// Per picked event, picked order (user, 2026-12-08: "the picture as a thumbnail, name of the event, date, venue; tapping takes
// you to the event card"):
//     *Event name*
//     📅 Sat, Dec 12 at 9 PM        weekday, month and day, plus the 12-hour start time when the flyer printed one
//     📍 Club Caribbean             the venue as printed
//     https://highenergy.app/e/<id>   the link on its own line
// Fields that are empty are skipped. Nothing is invented: no price, no "Free", no description, no call to action. The
// picture, name, date and venue WhatsApp shows in the link card come from the link itself (middleware.js og:image /
// og:title / og:description); the message only needs the link, and the lines above keep it readable when the card is slow.
// WhatsApp previews only the FIRST link, so the first picked event's block (and link) comes first.
// Length: the encoded URL stays under WA_URL_MAX. If longer (many events), detail is dropped in steps, never a link:
//   1 emoji prefixes, 2 times, 3 venues, 4 long titles cut with "…".
import { eventTitle } from './text.js'
import { formatDateRange, formatTime } from './eventTime.js'
import { SHARE_SOURCES } from './shareSource.js'
import { attributedEventUrl, isAttribution } from './shareAttribution.js'

// Links always use the public site (never a *.vercel.app address), the same origin the backend's share captions use.
export const WA_SITE_ORIGIN = 'https://highenergy.app'
export const WA_URL_MAX = 2000
// wa.me's redirect to api.whatsapp.com replaces every emoji with U+FFFD (checked 2026-12-08), so go straight to
// api.whatsapp.com/send, which keeps them. It is the page wa.me sends people to anyway.
export const WA_BASE = 'https://api.whatsapp.com/send?text='

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
export const whatsappUrl = (text) => `${WA_BASE}${encodeURIComponent(text)}`
// src: optional ?src= channel tag (see shareSource.js); '' (the default, and the admin multi-event share) leaves the link bare.
export const eventLink = (ev, origin = WA_SITE_ORIGIN, src = '') => (ev?.id && isAttribution(src) ? attributedEventUrl(ev.id, src, String(origin || WA_SITE_ORIGIN)) : ev?.id ? `${String(origin || WA_SITE_ORIGIN).replace(/\/+$/, '')}/e/${encodeURIComponent(ev.id)}${SHARE_SOURCES.includes(src) ? `?src=${encodeURIComponent(src)}` : ''}` : '')
const waTitle = (t) => { const s = oneLine(t).replace(/\*/g, ''); return s ? `*${s}*` : '' }

function venueOf(ev) {
  const where = [oneLine(ev?.venue), oneLine(ev?.city)].filter(Boolean)
  if (where.length === 2 && where[0].toLowerCase().endsWith(where[1].toLowerCase())) where.pop()
  return where.join(', ')
}

// detail: { emoji, time, venue, titleMax }
const FULL = { emoji: true, time: true, venue: true, titleMax: 0 }
const STEPS = [FULL, { ...FULL, emoji: false }, { ...FULL, emoji: false, time: false }, { ...FULL, emoji: false, time: false, venue: false }, { emoji: false, time: false, venue: false, titleMax: 32 }]

export function eventBlock(ev, { origin = WA_SITE_ORIGIN, now = new Date(), detail = FULL, src = '' } = {}) {
  let title = oneLine(eventTitle(ev)).replace(/\*/g, '')
  if (detail.titleMax && Array.from(title).length > detail.titleMax) title = Array.from(title).slice(0, detail.titleMax - 1).join('').trimEnd() + '…'
  const date = formatDateRange(ev, now)
  const time = detail.time ? formatTime(ev?.start_time) : ''
  const when = [date, time].filter(Boolean).join(' at ')
  const venue = detail.venue ? venueOf(ev) : ''
  return [
    title && `*${title}*`,
    when && `${detail.emoji ? '📅 ' : ''}${when}`,
    venue && `${detail.emoji ? '📍 ' : ''}${venue}`,
    eventLink(ev, origin, src),
  ].filter(Boolean).join('\n')
}

/** -> { text, url, trimmed, tooLong } for the picked events (full rows), in picked order. Rows without an id are skipped. */
export function buildWhatsAppShare(events, { origin = WA_SITE_ORIGIN, now = new Date(), maxUrl = WA_URL_MAX, src = '' } = {}) {
  const evs = (events || []).filter(e => e && e.id)
  let text = ''; let level = 0
  for (level = 0; level < STEPS.length; level++) {
    text = evs.map(e => eventBlock(e, { origin, now, detail: STEPS[level], src })).join('\n\n')
    if (whatsappUrl(text).length <= maxUrl) break
  }
  if (level === STEPS.length) level = STEPS.length - 1
  const url = whatsappUrl(text)
  return { text, url, trimmed: level > 0, tooLong: url.length > maxUrl }
}

/** Open the WhatsApp chooser with the text ready. `win` = a tab reserved during the tap (see reserveWhatsAppTab), so pop-up
 *  blockers allow it even when the event rows had to be fetched first. -> 'opened' | 'blocked' */
export function openWhatsApp(url, win) {
  if (win && !win.closed) { try { win.opener = null } catch { /* ignore */ } win.location.href = url; return 'opened' }
  const w = typeof window !== 'undefined' ? window.open(url, '_blank', 'noopener') : null
  return w ? 'opened' : 'blocked'
}
export function reserveWhatsAppTab() {
  try { return typeof window !== 'undefined' ? window.open('', '_blank') : null } catch { return null }
}

/** Build and open. `events` = full event rows. Falls back to copying the message when the browser blocks the new tab.
 *  -> 'opened' | 'copied' | 'blocked' | 'empty' */
export async function shareOnWhatsApp(events, { win = null, now = new Date(), src = '' } = {}) {
  const r = buildWhatsAppShare(events, { now, src })
  if (!r.text) { try { win?.close() } catch { /* ignore */ } return 'empty' }
  if (openWhatsApp(r.url, win) === 'opened') return 'opened'
  const ok = await navigator.clipboard?.writeText(r.text).then(() => true, () => false)
  return ok ? 'copied' : 'blocked'
}
