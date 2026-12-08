// "Share to WhatsApp" text (client-only: no backend, no Meta). Pure: no React, no network.
//
// Block per picked event, picked order:
//   has a description:   *title* · date \n <description verbatim> \n <link>
//   empty description:   the original admin shareEventOnWhatsApp emoji lines (orig-src admin-event-groups.tsx:326-357):
//                        *title* / 📅 date / 📍 venue / ⏰ 12h start time / 💵 pricing / 🎵 performers, skipping empty ones,
//                        then the link on its own line
// Blocks are separated by a blank line, then a blank line and the CTA:
//   "Don't miss this one — secure your spot 🎟", or when EVERY picked event is past "Were you there? Drop your footage 📸🎥".
// Links are https://highenergy.app/e/<id> (DEFAULT_SITE_ORIGIN), each on its own line; the first picked event's link comes
// first, because WhatsApp previews only the first link.
// Length: the encoded wa.me URL stays under WA_URL_MAX. If longer, descriptions are trimmed evenly and each cut one ends in
// "…"; blocks that fit their even share stay whole. Title lines, links and the CTA are never dropped.
import { DEFAULT_SITE_ORIGIN, ticketLine, lineupLine } from './socialCaption.js'
import { eventTitle } from './text.js'
import { formatDateRange, formatTime, eventStatus } from './eventTime.js'

export const WA_URL_MAX = 2000
// wa.me's redirect to api.whatsapp.com replaces every emoji with U+FFFD (checked 2026-12-08), so go straight to
// api.whatsapp.com/send, which keeps them. Same link WhatsApp's own wa.me sends people to.
export const WA_BASE = 'https://api.whatsapp.com/send?text='
export const WA_CTA = "Don't miss this one — secure your spot 🎟"
export const WA_CTA_PAST = 'Were you there? Drop your footage 📸🎥'

const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
const verbatim = (s) => String(s ?? '').replace(/\r\n?/g, '\n').trim()
export const whatsappUrl = (text) => `${WA_BASE}${encodeURIComponent(text)}`
const urlLen = (text) => whatsappUrl(text).length
export const eventLink = (ev, origin = DEFAULT_SITE_ORIGIN) => (ev?.id ? `${String(origin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '')}/e/${encodeURIComponent(ev.id)}` : '')

const waTitle = (t) => { const s = oneLine(t).replace(/\*/g, ''); return s ? `*${s}*` : '' }
// the lineup as printed names, without socialCaption's "With " prefix (the 🎵 stands in for it)
function performers(ev) {
  const l = lineupLine(ev).replace(/^With /, '')
  if (l) return l
  return oneLine(ev?.performers)
}

function blockLines(ev, desc, { origin, now, hadDesc }) {
  const title = waTitle(eventTitle(ev))
  const date = formatDateRange(ev, now)
  const link = eventLink(ev, origin)
  if (hadDesc) return [[title, date].filter(Boolean).join(' · '), desc, link].filter(Boolean)
  const where = [oneLine(ev?.venue), oneLine(ev?.city)].filter(Boolean)
  if (where.length === 2 && where[0].toLowerCase().endsWith(where[1].toLowerCase())) where.pop()
  const price = ticketLine(ev)
  const perf = performers(ev)
  const time = formatTime(ev?.start_time)
  return [
    title,
    date && `📅 ${date}`,
    where.length && `📍 ${where.join(', ')}`,
    time && `⏰ ${time}`,
    price && `💵 ${price}`,
    perf && `🎵 ${perf}`,
    link,
  ].filter(Boolean)
}

export const whatsappCta = (events, now = new Date()) => ((events || []).length && events.every(e => eventStatus(e, now) === 'past') ? WA_CTA_PAST : WA_CTA)

function compose(events, descs, opts) {
  const blocks = events.map((e, i) => blockLines(e, descs[i], { ...opts, hadDesc: !!verbatim(e.description) }).join('\n'))
  return [...blocks.filter(Boolean), whatsappCta(events, opts.now)].join('\n\n')
}

const ELL = '…'
// longest prefix of `s` (by code points) that fits `budget` characters including the "…"
function cut(s, budget) {
  const cps = Array.from(s)
  if (budget <= 0) return ''
  if (cps.length <= budget) return s
  let out = cps.slice(0, Math.max(0, budget - 1)).join('').replace(/\s+$/, '')
  return out ? out + ELL : ''
}

/** -> { text, url, trimmed, tooLong } for the picked events, in picked order. */
export function buildWhatsAppShare(events, { origin = DEFAULT_SITE_ORIGIN, now = new Date(), maxUrl = WA_URL_MAX } = {}) {
  const evs = (events || []).filter(e => e && e.id)
  const opts = { origin, now }
  const full = evs.map(e => verbatim(e.description))
  let descs = full
  let text = compose(evs, descs, opts)
  let trimmed = false
  if (urlLen(text) > maxUrl) {
    // even share of the description budget (in characters of the final text; encoding only makes it longer, so iterate)
    const withDesc = full.map((d, i) => (d ? i : -1)).filter(i => i >= 0)
    if (withDesc.length) {
      trimmed = true
      // budget in plain characters: start from maxUrl minus the encoded length of everything but the descriptions
      let lo = 0, hi = Math.max(...withDesc.map(i => Array.from(full[i]).length))
      const fits = (share) => urlLen(compose(evs, full.map((d, i) => (withDesc.includes(i) ? cut(d, share) : d)), opts)) <= maxUrl
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (fits(mid)) lo = mid; else hi = mid - 1 }
      descs = full.map((d, i) => (withDesc.includes(i) ? cut(d, lo) : d))
      text = compose(evs, descs, opts)
    }
  }
  const url = whatsappUrl(text)
  return { text, url, trimmed, tooLong: url.length > maxUrl }
}

/** Open WhatsApp with the text ready. Must be called from a tap (popup blockers): open a blank tab synchronously,
 *  then point it at the WhatsApp link once the event rows are loaded. -> 'opened' | 'blocked' */
export function openWhatsApp(url, win) {
  if (win && !win.closed) { try { win.opener = null } catch { /* ignore */ } win.location.href = url; return 'opened' }
  const w = typeof window !== 'undefined' ? window.open(url, '_blank', 'noopener') : null
  return w ? 'opened' : 'blocked'
}
export function reserveWhatsAppTab() {
  try { return typeof window !== 'undefined' ? window.open('', '_blank') : null } catch { return null }
}
