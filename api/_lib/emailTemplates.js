// The e-mails: the day-before reminder (transactional) and the campaign / re-invite (marketing). Pure rendering, no I/O. Plain HTML tables with
// inline styles (mail clients ignore CSS files); the colours are the site's: near-black page, gold button (hsl 43 85% 50%), white text.
// The repo has no React Email, so this stays simple HTML. Used by api/_lib/emailMarketing.js.
import { esc } from './email.js'
import { dateKey, dateLines, dayDiff, formatDateRange, formatDay, formatTimeRange, isMultiDate, mapsUrl, todayKey } from '../../src/lib/eventTime.js'
import { buildIcs } from '../../src/lib/calendar.js'
import { eventTitle } from '../../src/lib/text.js'
import { REFUND_POLICY_PATH, SUPPORT_EMAIL } from '../../src/lib/siteConfig.js'

export const SITE_ORIGIN = 'https://highenergy.app'
export const ADDRESS_PLACEHOLDER = '[Your mailing address: add it in Admin > Email]'
const GOLD = '#eca613', PAGE = '#0b0b0b', CARD = '#181818', LINE = '#2a2a2a', TEXT = '#f5f5f5', MUTED = '#a3a3a3'

const origin = (o) => String(o || SITE_ORIGIN).replace(/\/+$/, '')
const httpUrl = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '')
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)

// Adds ?utm_source=email&utm_medium=email&utm_campaign=<campaign> (kept if the URL already has a query).
export function withUtm(url, campaign) {
  const u = new URL(url)
  u.searchParams.set('utm_source', 'email'); u.searchParams.set('utm_medium', 'email')
  if (campaign) u.searchParams.set('utm_campaign', slug(campaign) || 'email')
  return u.toString()
}

// "Sat, Dec 20" / "7 PM – 2 AM" / "The Venue, 123 Main St"
export function eventFacts(ev, { now = new Date() } = {}) {
  const lines = dateLines(ev, now)
  const when = lines.length ? lines.map((l) => l.text) : [[formatDateRange(ev, now), formatTimeRange(ev.start_time, ev.end_time)].filter(Boolean).join(' · ')].filter(Boolean)
  const where = [ev.venue, ev.venue_address].filter(Boolean).join(', ')
  return { title: eventTitle(ev) || 'High Energy event', when, where, venue: ev.venue || '', address: ev.venue_address || '', flyer: httpUrl(ev.flyer_url), map: where ? mapsUrl(ev.venue, ev.venue_address) : '' }
}

// Google Calendar "add event" link (single-day events); a multi-date event gets the .ics only.
export function googleCalendarUrl(ev) {
  if (isMultiDate(ev)) return ''
  const day = dateKey(ev.event_date); const m = /^(\d{1,2}):(\d{2})/.exec(String(ev.start_time || ''))
  if (!day) return ''
  const ymd = day.replace(/-/g, ''), pad = (n) => String(n).padStart(2, '0')
  const next = (k) => { const [y, mo, d] = k.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, d + 1)).toISOString().slice(0, 10).replace(/-/g, '') }
  let dates
  if (m) {
    const sh = +m[1], sm = +m[2]; const en = /^(\d{1,2}):(\d{2})/.exec(String(ev.end_time || ''))
    const eh = en ? +en[1] : Math.min(23, sh + 4), em = en ? +en[2] : sm
    const overnight = en && eh * 60 + em <= sh * 60 + sm
    dates = `${ymd}T${pad(sh)}${pad(sm)}00/${overnight ? next(day) : ymd}T${pad(eh)}${pad(em)}00`
  } else dates = `${ymd}/${next(day)}`
  const p = new URLSearchParams({ action: 'TEMPLATE', text: eventTitle(ev) || 'High Energy event', dates, ctz: ev.event_tz || 'America/Detroit' })
  const where = [ev.venue, ev.venue_address].filter(Boolean).join(', ')
  if (where) p.set('location', where)
  p.set('details', `${SITE_ORIGIN}/e/${ev.id}`)
  return `https://calendar.google.com/calendar/render?${p.toString().replace(/(dates=[^&/]*?)%2F/, '$1/')}`
}
export const icsUrl = (o, ev) => `${origin(o)}/api/rsvp/email-ics?event_id=${encodeURIComponent(ev.id)}`
export const icsFor = (ev, now = new Date()) => buildIcs({ ...ev, id: ev.id }, now)

// "today" / "tomorrow" / "Sat, Dec 20", by the event's own zone
export function whenWord(ev, now = new Date()) {
  const key = dateKey(ev.event_date); if (!key) return ''
  const diff = dayDiff(todayKey(ev.event_tz || 'America/Detroit', now), key)
  return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : formatDay(key, now)
}

const btn = (href, label, { solid = true } = {}) => `<a href="${esc(href)}" style="display:inline-block;padding:13px 26px;border-radius:10px;font-weight:700;font-size:15px;text-decoration:none;font-family:Arial,Helvetica,sans-serif;${solid ? `background:${GOLD};color:#0d0d0d;` : `border:1px solid ${GOLD};color:${GOLD};`}">${esc(label)}</a>`

function frame({ preheader, inner, footer }) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><title>High Energy Events</title></head>
<body style="margin:0;padding:0;background:${PAGE};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${PAGE};">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE};"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:Arial,Helvetica,sans-serif;color:${TEXT};">
  <tr><td style="padding:0 4px 14px;font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:${GOLD};font-weight:700;">High Energy Events</td></tr>
  <tr><td style="background:${CARD};border:1px solid ${LINE};border-radius:16px;overflow:hidden;">${inner}</td></tr>
  <tr><td style="padding:18px 6px 0;font-size:12px;line-height:1.55;color:${MUTED};">${footer}</td></tr>
</table></td></tr></table></body></html>`
}

function eventBlock(ev, f, { flyerLink }) {
  const rows = [['When', f.when.map(esc).join('<br>')], ['Where', f.map ? `<a href="${esc(f.map)}" style="color:${TEXT};text-decoration:underline;">${esc(f.where)}</a>` : esc(f.where)]].filter((r) => r[1])
  return `${f.flyer ? `<a href="${esc(flyerLink)}"><img src="${esc(f.flyer)}" alt="${esc(f.title)} flyer" width="560" style="display:block;width:100%;height:auto;border:0;"></a>` : ''}
<div style="padding:22px 22px 6px;"><h1 style="margin:0 0 14px;font-size:24px;line-height:1.2;color:${TEXT};">${esc(f.title)}</h1>
<table role="presentation" cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.5;">${rows.map(([k, v]) => `<tr><td style="padding:3px 14px 3px 0;color:${MUTED};vertical-align:top;white-space:nowrap;">${k}</td><td style="padding:3px 0;color:${TEXT};">${v}</td></tr>`).join('')}</table></div>`
}

// ── The reminder (transactional) ──
// guest: { name, ticket_path }.  Sent about a day ahead to everyone holding a place. No unsubscribe link (it is a receipt-type message about their own booking)
// but it says why they got it, and a mailing address when one is set.
export function buildReminderEmail({ ev, guest = {}, siteOrigin = SITE_ORIGIN, address = '', now = new Date() }) {
  const o = origin(siteOrigin), f = eventFacts(ev, { now }), first = String(guest.name || '').trim().split(/\s+/)[0]
  const ticket = guest.ticket_path ? `${o}${guest.ticket_path}` : `${o}/tickets`
  const gcal = googleCalendarUrl(ev), ics = icsUrl(o, ev), page = `${o}/e/${ev.id}`
  const word = whenWord(ev, now)
  const subject = `Reminder: ${f.title}${word ? ` is ${word}` : ''}`
  const perk = ev.rsvp_perk ? String(ev.rsvp_perk).trim() : ''
  const inner = `${eventBlock(ev, f, { flyerLink: page })}
<div style="padding:4px 22px 24px;"><p style="margin:14px 0 18px;font-size:15px;line-height:1.55;color:${TEXT};">${first ? `Hi ${esc(first)}, you’re on the list.` : 'You’re on the list.'} Here are your details for ${esc(word || 'the night')}.${perk ? ` ${esc(perk)}` : ''}</p>
<p style="margin:0 0 14px;">${btn(ticket, 'Open my ticket and QR code')}</p>
<p style="margin:0;font-size:14px;line-height:1.8;"><a href="${esc(gcal || ics)}" style="color:${GOLD};">Add to Google Calendar</a> &nbsp;·&nbsp; <a href="${esc(ics)}" style="color:${GOLD};">Apple / Outlook (.ics)</a> &nbsp;·&nbsp; <a href="${esc(page)}" style="color:${GOLD};">Event page</a></p></div>`
  const footer = `You’re getting this because you RSVP’d or bought a ticket for ${esc(f.title)} on highenergy.app. It’s a one-time reminder about your booking, not a promotion.${address ? `<br>${esc(address)}` : ''}`
  const text = [`${subject}`, '', first ? `Hi ${first}, you’re on the list.` : 'You’re on the list.', '', f.title, ...f.when.map((w) => `When: ${w}`), f.where ? `Where: ${f.where}` : '', '',
    `Your ticket and QR code: ${ticket}`, `Add to calendar: ${gcal || ics}`, `.ics file: ${ics}`, `Event page: ${page}`, '',
    `You’re getting this because you RSVP’d or bought a ticket for ${f.title}. It’s a one-time reminder about your booking.`, address].filter((l) => l !== undefined && l !== null).join('\n')
  return { subject, html: frame({ preheader: `${f.title} · ${f.when[0] || ''}`, inner, footer }), text }
}

// ── The campaign / re-invite (marketing) ──
// message: the admin's own note (plain text, shown above the details). unsubUrl: the page; oneClickUrl: the List-Unsubscribe-Post endpoint.
// address: the sender's mailing address (CAN-SPAM). Missing -> the visible placeholder, and the API refuses to send.
export function buildCampaignEmail({ ev, subject, message = '', campaign = '', unsubUrl, oneClickUrl, address = '', siteOrigin = SITE_ORIGIN, now = new Date(), test = false }) {
  const o = origin(siteOrigin), f = eventFacts(ev, { now })
  const link = withUtm(`${o}/e/${ev.id}`, campaign || f.title)
  const cta = ev.sell_tickets ? 'Get tickets' : ev.rsvp_enabled ? 'RSVP now' : 'See the details'
  const note = String(message || '').trim()
  const subj = (test ? '[TEST] ' : '') + String(subject || `${f.title} · ${f.when[0] || ''}`).slice(0, 190)
  const addr = String(address || '').trim() || ADDRESS_PLACEHOLDER
  const inner = `${eventBlock(ev, f, { flyerLink: link })}
<div style="padding:4px 22px 26px;">${note ? `<p style="margin:14px 0 4px;font-size:15px;line-height:1.6;color:${TEXT};white-space:pre-line;">${esc(note)}</p>` : ''}
<p style="margin:18px 0 0;">${btn(link, cta)}</p></div>`
  const footer = `You’re getting this because you asked for emails about upcoming High Energy events on highenergy.app.<br><a href="${esc(unsubUrl || '#')}" style="color:${MUTED};text-decoration:underline;">Unsubscribe</a> in one click. You’ll still get reminders for events you RSVP to.<br>${esc(addr)}`
  const text = [subj, '', note, note ? '' : null, f.title, ...f.when, f.where, '', `${cta}: ${link}`, '', 'You’re getting this because you asked for emails about upcoming High Energy events on highenergy.app.',
    `Unsubscribe: ${unsubUrl || ''}`, addr].filter((l) => l !== null && l !== undefined).join('\n')
  const headers = oneClickUrl && !test ? { 'List-Unsubscribe': `<${oneClickUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined
  return { subject: subj, html: frame({ preheader: [f.when[0], f.where].filter(Boolean).join(' · '), inner, footer }), text, ...(headers ? { headers } : {}), link, hasAddress: !!String(address || '').trim() }
}


// ── The ticket confirmation (transactional) ──
// Sent once per booking right after it is confirmed: an RSVP / reservation, a claimed pass, a ticket someone sent you, or a paid ticket once the
// payment went through. seats: the seat rows (tkt_seat_json) of that booking, all for one event. Only facts printed on the event are used; the
// word "Free" appears only when the pass itself is a free pass (the promoter made it so). The QR itself is NOT in the e-mail on purpose: it lives on
// the ticket page, signed in, and changes every 30 seconds, so a forwarded or copied e-mail can't get anyone in.
export function ticketDealLine(seat) {
  const s = seat || {}
  const tier = s.tier?.name ? String(s.tier.name).trim() : ''
  const cents = (n) => { const v = Number(n) || 0; return '$' + (v % 100 === 0 ? String(v / 100) : (v / 100).toFixed(2)) }
  let deal = ''
  if (s.pass && Number(s.pass.due_cents) === 0) deal = 'Free pass'
  else if (s.status === 'paid' && Number(s.paid_cents) > 0) deal = 'Paid ' + cents(s.paid_cents)
  else if ((s.status === 'reserved' || s.reserved) && Number(s.owes_cents) > 0) deal = 'Reserved · ' + cents(s.owes_cents) + ' to pay'
  return [tier, deal].filter(Boolean).join(' · ')
}

export function buildTicketEmail({ ev, seats = [], name = '', siteOrigin = SITE_ORIGIN, now = new Date(), groupToken = '' }) {
  const o = origin(siteOrigin), f = eventFacts(ev, { now }), first = String(name || '').trim().split(/\s+/)[0]
  const list = (Array.isArray(seats) ? seats : []).filter(Boolean)
  const n = Math.max(1, list.length)
  const hasGroup = /^g_[A-Za-z0-9_-]{20,40}$/.test(String(groupToken || '').trim())
  const view = hasGroup ? '/t/' + String(groupToken).trim() : (list[0]?.view_path && /^\/t\/[0-9A-Za-z_-]{4,64}$/.test(list[0].view_path) ? list[0].view_path : '')
  const ticket = view ? o + view : o + '/tickets'
  const mine = o + '/tickets'
  const gcal = googleCalendarUrl(ev), ics = icsUrl(o, ev), page = o + '/e/' + ev.id, refunds = o + REFUND_POLICY_PATH
  const subject = (n > 1 ? 'Your ' + n + ' tickets: ' : 'Your ticket: ') + f.title
  const deals = [...new Set(list.map(ticketDealLine).filter(Boolean))]
  const perk = ev.rsvp_perk ? String(ev.rsvp_perk).trim() : ''
  const dealHtml = deals.length ? '<p style="margin:0 0 6px;font-size:15px;line-height:1.5;color:' + GOLD + ';font-weight:700;">' + deals.map(esc).join('<br>') + (n > 1 ? ' &nbsp;×' + n : '') + '</p>' : ''
  const inner = eventBlock(ev, f, { flyerLink: page }) + `
<div style="padding:4px 22px 24px;"><p style="margin:14px 0 12px;font-size:15px;line-height:1.55;color:${TEXT};">${first ? 'Hi ' + esc(first) + ', you’re in.' : 'You’re in.'} ${hasGroup ? 'This link holds all ' + n + ' of your tickets — keep it or share it with your guests so each person can scan in at the door.' : (n > 1 ? 'Your ' + n + ' tickets are' : 'Your ticket is') + ' saved in My Tickets.'}${perk ? ' <strong style="color:' + GOLD + ';">' + esc(perk) + '</strong>' : ''}</p>
${dealHtml}
<p style="margin:14px 0 14px;">${btn(ticket, hasGroup ? 'Open all ' + n + ' tickets + QR' : 'Open my ticket + QR')}</p>
<p style="margin:0 0 16px;">${btn(mine, 'My Tickets', { solid: false })}</p>
<p style="margin:0;font-size:14px;line-height:1.8;"><a href="${esc(gcal || ics)}" style="color:${GOLD};">Add to Google Calendar</a> &nbsp;·&nbsp; <a href="${esc(ics)}" style="color:${GOLD};">Apple / Outlook (.ics)</a> &nbsp;·&nbsp; <a href="${esc(page)}" style="color:${GOLD};">Event page</a></p>
<p style="margin:18px 0 0;padding:12px 14px;border:1px solid ${LINE};border-radius:10px;font-size:13px;line-height:1.55;color:${MUTED};">&#10003; <strong style="color:${TEXT};">Verified · highenergy.app</strong><br>Your QR code is live in your account and changes every 30 seconds, so screenshots and forwarded e-mails don’t work at the door. Only open tickets on highenergy.app.</p></div>`
  const footer = 'Need help? Email <a href="mailto:' + esc(SUPPORT_EMAIL) + '" style="color:' + GOLD + ';text-decoration:underline;">' + esc(SUPPORT_EMAIL) + '</a> &nbsp;·&nbsp; <a href="' + esc(refunds) + '" style="color:' + GOLD + ';text-decoration:underline;">Refund policy</a><br>You’re getting this because you got a ticket for ' + esc(f.title) + ' on highenergy.app. It’s a receipt for your booking, not a promotion.'
  const text = [subject, '', first ? 'Hi ' + first + ', you’re in.' : 'You’re in.', '', f.title, ...f.when.map((w) => 'When: ' + w), f.where ? 'Where: ' + f.where : '', perk || null,
    ...deals, '', 'Open my ticket + QR: ' + ticket, 'My Tickets: ' + mine, 'Add to calendar: ' + (gcal || ics), '.ics file: ' + ics, 'Event page: ' + page, '',
    'Verified · highenergy.app. Your QR code is live in your account and changes every 30 seconds; screenshots and forwarded e-mails don’t work at the door.', '',
    'Support: ' + SUPPORT_EMAIL, 'Refund policy: ' + refunds, '',
    'You’re getting this because you got a ticket for ' + f.title + ' on highenergy.app.'].filter((l) => l !== null && l !== undefined).join('\n')
  return { subject, html: frame({ preheader: [f.title, f.when[0]].filter(Boolean).join(' · '), inner, footer }), text }
}


// ── Weekly Thursday city digest email (feature-flagged behind CITY_DIGEST_ENABLED; not scheduled yet) ──
export function buildCityDigestEmail({ cityName, citySlug, events = [], unsubUrl = '', address = '', siteOrigin = SITE_ORIGIN, now = new Date() }) {
  const o = origin(siteOrigin)
  const list = (Array.isArray(events) ? events : []).filter(Boolean)
  const cityUrl = withUtm(`${o}/city/${encodeURIComponent(String(citySlug || ''))}`, `digest-${citySlug || 'city'}`)
  const subject = `This weekend in ${cityName}: ${list.length} ${list.length === 1 ? 'party' : 'parties'} on High Energy`
  const itemsHtml = list.map((ev) => {
    const f = eventFacts(ev, { now })
    const link = withUtm(`${o}/e/${encodeURIComponent(ev.id)}`, `digest-${citySlug || 'city'}`)
    return `<tr><td style="padding:12px 0;border-bottom:1px solid ${LINE};"><a href="${esc(link)}" style="color:${TEXT};text-decoration:none;font-size:16px;font-weight:700;">${esc(f.title)}</a><br><span style="font-size:13px;color:${GOLD};">${esc(f.when.join(' · '))}</span>${f.where ? `<br><span style="font-size:13px;color:${MUTED};">${esc(f.where)}</span>` : ''}</td></tr>`
  }).join('')
  const inner = `<div style="padding:22px;"><p style="margin:0 0 6px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:${GOLD};font-weight:700;">Weekly City Digest</p><h1 style="margin:0 0 14px;font-size:22px;line-height:1.25;color:${TEXT};">This weekend in ${esc(cityName)}</h1><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml}</table><p style="margin:18px 0 0;">${btn(cityUrl, 'See all ' + cityName + ' events')}</p></div>`
  const footer = `You’re getting this Thursday digest because you follow ${esc(cityName)} on highenergy.app.<br><a href="${esc(unsubUrl || '#')}" style="color:${MUTED};text-decoration:underline;">Unsubscribe</a>${address ? '<br>' + esc(address) : ''}`
  const text = [subject, '', ...list.map((ev) => { const f = eventFacts(ev, { now }); return `- ${f.title} (${f.when.join(' · ')})${f.where ? ' @ ' + f.where : ''}: ${o}/e/${ev.id}` }), '', `All ${cityName} events: ${cityUrl}`, `Unsubscribe: ${unsubUrl || ''}`, address].filter(Boolean).join('\n')
  return { subject, html: frame({ preheader: `${list.length} upcoming events in ${cityName} this weekend`, inner, footer }), text }
}

// ── Post-event attendee recap prompt (built, gated behind POST_EVENT_PROMPT_ENABLED) ──
export function buildPostEventRecapPromptEmail({ ev, name = '', siteOrigin = SITE_ORIGIN, now = new Date() }) {
  const o = origin(siteOrigin), f = eventFacts(ev, { now }), first = String(name || '').trim().split(/\s+/)[0]
  const recapUrl = o + '/events/' + encodeURIComponent(ev.id) + '/recap'
  const subject = 'How was ' + f.title + '? Share your photos & recap'
  const inner = eventBlock(ev, f, { flyerLink: recapUrl }) + `
<div style="padding:4px 22px 24px;"><p style="margin:14px 0 14px;font-size:15px;line-height:1.55;color:${TEXT};">${first ? 'Hi ' + esc(first) + ', thanks' : 'Thanks'} for coming out to <strong style="color:${TEXT};">${esc(f.title)}</strong>. Drop your favorite photos or a quick comment on the event recap so the community can relive the night.</p>
<p style="margin:14px 0 10px;">${btn(recapUrl, 'Add photos & comment')}</p></div>`
  const footer = 'You’re getting this because you had a ticket or reservation for ' + esc(f.title) + ' on highenergy.app.'
  const text = [subject, '', (first ? 'Hi ' + first + ', thanks' : 'Thanks') + ' for coming out to ' + f.title + '. Share your photos or a short comment on the recap:', recapUrl, '', 'You’re getting this because you had a ticket or reservation for ' + f.title + ' on highenergy.app.'].join('\n')
  return { subject, html: frame({ preheader: 'Share your photos & review from ' + f.title, inner, footer }), text }
}
