import { formatShortDate } from './eventTime.js'
import { tierZeroIsFree } from './tiers.js'
// The ticket engine, the PURE parts the screens share (no React, no fetch, no Supabase): the discount math, a seat's state -> what its
// ticket shows, a door scan result -> what the host sees, the QR text and its rotating 30 s code. Spec:
// /workspace/he-knowledge/ticketing-engine-proposal.md (§3.4 code, §3.5 re-entry, §4.1 seat states, §4.2 scan results).
// The server decides every price, status and admit; nothing here is trusted by it. These helpers only decide what to DRAW.
//
// User decisions (2026-12-09):
//   - the reserve discount is PER TIER and applies to Pay now too (one net price per tier, whichever button);
//   - Reserve = pay later, any time before or at the door; no pay-by date. Payment is due on use, and SENDING counts as use, so an unpaid
//     seat can't be sent ("Pay first to send");
//   - at the door an unpaid seat shows "Owes $X" with "Collected in person";
//   - re-entry is unlimited with a plain re-scan; a re-scan within 5 minutes is an amber Admit / Refuse; no In/Out toggle;
//   - never invent a price or "Free": a tier with no printed / typed price has no deal and can't be booked here.

// ───────────── money ─────────────
// Dollars as typed / printed (number or plain digits string) -> cents, or null when there is no price.
export function toCents(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null
  const s = typeof v === 'string' ? v.trim().replace(/^\$/, '') : v
  if (typeof s === 'string' && !/^\d+(\.\d{1,2})?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null
}
// 3000 -> "$30", 1250 -> "$12.50", 0 -> "$0" (callers decide whether a 0 may be called Free: only a printed FREE may).
export function usd(cents) {
  const n = Number(cents)
  if (!Number.isFinite(n)) return ''
  const neg = n < 0
  const d = Math.abs(n) / 100
  const s = Number.isInteger(d) ? d.toLocaleString('en-US') : d.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return `${neg ? '−' : ''}$${s}`
}

// ───────────── the per-tier deal ─────────────
// A tier ({ price, discount } in dollars, as saved in events.ticket_pricing_tiers) -> { price, off, net } in cents, or null when the tier
// has no price (never a made-up one). The discount is kept within [0, price] (API_CONTRACT §3.1), and it is the
// same for Pay now and Reserve (user, 2026-12-09).
export function tierDeal(tier) {
  const price = toCents(tier?.price)
  if (price === null) return null
  let off = toCents(tier?.discount) ?? 0
  if (price === 0) off = 0
  else if (off > price) off = 0   // invalid (negative due): ignored here, flagged by validateDiscount in the editor
  return { price, off, net: price - off }
}
// The editor's check for one tier's discount (dollars). '' = fine (no discount is fine too).
export function validateDiscount(price, discount) {
  if (discount === '' || discount === null || discount === undefined) return ''
  const off = toCents(discount)
  if (off === null) return 'A discount must be a dollar amount'
  const p = toCents(price)
  if (p === null) return 'Set a price before a discount'
  if (off > p) return 'The discount can’t be more than the price'
  return ''
}
// The picker's cart: tiers [{ key, ... }] and qty { [key]: n } -> { count, full, net, off, lines: [{ key, name, qty, unit, full, net }] }.
// Only tiers with a real price count. "2 × GA · $40" crossed out, "$30" big (tix-02).
export function cartTotal(tiers, qty = {}) {
  const lines = []
  let count = 0, full = 0, net = 0
  for (const t of Array.isArray(tiers) ? tiers : []) {
    const n = Math.max(0, Math.floor(Number(qty?.[t.key]) || 0))
    const d = tierDeal(t)
    if (!n || !d) continue
    lines.push({ key: t.key, name: t.name || '', qty: n, unit: d, full: d.price * n, net: d.net * n })
    count += n; full += d.price * n; net += d.net * n
  }
  return { count, full, net, off: full - net, lines }
}
// "2 × GA" / "1 × GA · 1 × VIP"
export const cartLine = (cart) => cart.lines.map(l => `${l.qty} × ${l.name || usd(l.unit.price)}`).join(' · ')
// The cheapest real price among the tiers -> "from $20" (one price: "$20"); '' when no tier has one. 0 only counts when printed (FREE).
export function fromPrice(tiers) {
  const prices = (Array.isArray(tiers) ? tiers : []).filter(t => toCents(t?.price) !== null && !(toCents(t?.price) === 0 && !tierZeroIsFree(t))).map(t => toCents(t?.price))
  if (!prices.length) return ''
  const min = Math.min(...prices)
  const label = min === 0 ? 'Free' : usd(min)
  return new Set(prices).size > 1 ? `from ${label}` : label
}

// ───────────── the QR: highenergy.app/t/<view_id>#c=<code> ─────────────
export const VIEW_ID_RE = /^[0-9A-Za-z]{16,32}$/
export const GROUP_TOKEN_RE = /^g_[A-Za-z0-9_-]{20,40}$/
export const CODE_RE = /^[A-Z2-7]{8}$/
export const WINDOW_S = 30
export const REENTRY_WARN_MS = 5 * 60 * 1000
export const seatPath = (viewId) => `/t/${encodeURIComponent(viewId)}`
export const seatUrl = (origin, viewId, code) => `${String(origin || '').replace(/\/+$/, '')}${seatPath(viewId)}${code ? `#c=${code}` : ''}`
export const claimUrl = (origin, token) => `${String(origin || '').replace(/\/+$/, '')}/claim/${encodeURIComponent(token)}`
export const payLinkUrl = (origin, slug) => `${String(origin || '').replace(/\/+$/, '')}/pay/${encodeURIComponent(slug)}`

// What the door camera read -> { kind: 'seat', viewId, code|null } (a live code, or a static link that is view-only),
// { kind: 'legacy', token } (an old /ticket/<32hex> QR or a typed code: the existing check-in keeps handling it), or null.
export function parseTicketQr(text) {
  const s = String(text ?? '').trim()
  if (!s) return null
  const legacy = /\/ticket\/([0-9a-f]{32})(?![0-9a-f])/i.exec(s) || /^([0-9a-f]{32})$/i.exec(s)
  if (legacy) return { kind: 'legacy', token: legacy[1].toLowerCase() }
  const m = /(?:^|\/)t\/([0-9A-Za-z]{16,32})(?![0-9A-Za-z])([^#]*)(#.*)?$/.exec(s)
  if (!m) return null
  const frag = (m[3] || '').slice(1)
  const c = new URLSearchParams(frag).get('c')
  return { kind: 'seat', viewId: m[1], code: c && CODE_RE.test(c.toUpperCase()) ? c.toUpperCase() : null }
}

// The 30 s window for a time in ms (the phone's clock corrected by the server offset).
export const windowAt = (ms) => Math.floor(ms / 1000 / WINDOW_S)
export const secondsLeft = (ms) => WINDOW_S - (Math.floor(ms / 1000) % WINDOW_S)
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32(bytes) {
  let out = '', bits = 0, val = 0
  for (const b of bytes) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5 } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31]
  return out
}
// The message that is signed (API_CONTRACT §4.2): "HE1|" + view_id + "|" + window.
export const codeMessage = (viewId, win) => new TextEncoder().encode(`HE1|${viewId}|${win}`)
// code = the first 8 base32 characters (RFC 4648, uppercase, no padding) of HMAC-SHA256(qr_secret, message). secret: Uint8Array (32 bytes).
// Works offline (WebCrypto; also in Node 18+ for the tests).
export async function liveCode(secret, viewId, win, subtle = globalThis.crypto?.subtle) {
  const key = await subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = new Uint8Array(await subtle.sign('HMAC', key, codeMessage(viewId, win)))
  return base32(mac).slice(0, 8)
}
// qr_secret comes as base64url without padding (43 chars); plain base64 is accepted too.
export function b64ToBytes(b64) {
  let t = String(b64 || '').replace(/-/g, '+').replace(/_/g, '/')
  while (t.length % 4) t += '='
  b64 = t
  const bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary')
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

// ───────────── names (never a full name, email or phone) ─────────────
export const initials = (display) => String(display || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

// Reserve-only ("pay at the door"): the event has card checkout OFF (sell_tickets false) but still takes reservations with a price.
// From a quote: no Pay now, only Reserve. From a seat: the server's `pay_at_door` (or the event's sell_tickets === false), or the
// quote-derived `pay_at_door` the app puts on a seat (see usePayAtDoor). Unknown means normal (Pay stays as before).
export function payAtDoorQuote(q) {
  return !!q && q.sell_tickets === false && (q.tiers || []).some(t => Number(t.due_cents) > 0)
}
export function seatPayAtDoor(seat) {
  const s = seat || {}
  return s.pay_at_door === true || s.event?.sell_tickets === false
}

// ───────────── a seat -> what its ticket shows (API_CONTRACT §2, §3.4; proposal §4.1) ─────────────
// seat: a contract `Seat` (holder view; `list_state` from `mine`). now: ms. Returns
//   { key, tone, qr: 'live'|'hidden'|'crossed'|'none', chip: { text, tone }|null, note, canSend, sendBlock, canPay, payCents, offCents,
//     canRevoke, inside, ended, banner }
// The server's `actions` win when present (send / pay / revoke / show_qr); the rest is derived from status, entry and transfer.
// Reserved seats show the LIVE QR (the guest can pay in person at the door) but can't be sent: "Pay first to send".
export function seatView(seat, now = Date.now()) {
  const s = seat || {}
  const door = seatPayAtDoor(s)
  const ev = s.event || {}
  const act = s.actions || {}
  const off = Number(s.discount_cents) || 0
  const owes = s.owes_cents != null ? Number(s.owes_cents) : Math.max(0, (Number(s.due_cents) || 0) - (Number(s.paid_cents) || 0))
  const endsAt = ev.ends_at ? Date.parse(ev.ends_at) : NaN
  const ended = ev.ended === true || (Number.isFinite(endsAt) && endsAt < now)
  const banner = ev.status === 'cancelled' || ev.status === 'postponed' ? ev.status : ''
  const tr = s.transfer || {}
  const entry = s.entry || {}
  const inside = entry.state === 'in'
  // Event postponed / cancelled: a strip INSIDE the ticket (tix-26) and a foot line. Postponed tickets stay valid for the new date.
  const strip = banner === 'postponed' ? { tone: 'amber', icon: 'calendar', text: 'Event postponed · new date soon' } : banner === 'cancelled' ? { tone: 'red', icon: 'calendar', text: 'Event cancelled' } : null
  const base = { key: 'void', payAtDoor: false, shareMode: 'off', tone: 'grey', qr: 'none', chip: null, note: '', canSend: false, sendBlock: '', canPay: false, payCents: 0, offCents: off, canRevoke: false, inside, ended, banner, strip, foot: banner === 'postponed' ? 'Your ticket stays valid for the new date' : '' }
  // a free pass is a comp seat; the ticket already carries the pass chip ("Free pass"), so this one just says it is good
  const paidChip = s.status === 'comp' && s.pass ? { text: 'Valid', tone: 'green' }
    : s.status === 'comp' ? { text: 'Comp', tone: 'gold' }
    : s.status === 'free' ? { text: 'Free', tone: 'green' }
    : { text: `Paid ${usd(s.paid_cents ?? s.due_cents)}`, tone: 'green' }
  // a pass ticket sent on shows a plain "Forwarded" (it can go on once); other tickets say who got it
  if (s.list_state === 'sent_out' || tr.state === 'sent') return { ...base, key: 'transferred_out', chip: { text: s.pass ? 'Forwarded' : `Sent to ${tr.counterpart_short || 'a friend'}`, tone: 'grey' } }
  // tix-25: a red strip over the crossed-out QR ("Refunded $15 · Dec 10 · void") and the foot line "This QR no longer admits"
  if (s.status === 'refunded') {
    const cents = s.refunded_cents ?? s.paid_cents
    const when = shortDay(s.refunded_at, ev.event_tz)
    return { ...base, key: 'refunded', tone: 'red', qr: 'crossed', chip: { text: 'Refunded', tone: 'red' }, note: 'This QR no longer admits',
      strip: { tone: 'red', icon: 'refund', text: [Number(cents) > 0 ? `Refunded ${usd(cents)}` : 'Refunded', when, 'void'].filter(Boolean).join(' · ') } }
  }
  if (s.status === 'void') return { ...base, key: 'void', tone: 'red', qr: 'crossed', chip: { text: 'Cancelled', tone: 'red' }, note: 'This QR no longer admits', strip: { tone: 'red', icon: 'ban', text: 'Ticket cancelled · void' } }
  if (s.status === 'expired') return { ...base, key: 'expired', chip: { text: 'Expired', tone: 'grey' }, note: 'Payment not finished' }
  if (tr.state === 'offered') {
    return { ...base, key: 'transfer_pending', tone: 'amber', qr: 'hidden', chip: { text: 'Sent · unclaimed', tone: 'amber' }, canRevoke: act.revoke !== false,
      note: tr.expires_at ? `Link ends in ${hoursLeft(tr.expires_at, now)}` : '' }
  }
  const showQr = act.show_qr !== undefined ? !!act.show_qr : !ended
  const qr = ended ? 'none' : showQr ? 'live' : 'none'
  if (s.status === 'reserved' || s.status === 'pending') {
    const pending = s.status === 'pending'
    // A reserve-only event (card checkout off): no Pay button, the chip says what to bring: "Pay $20 at the door"
    const atDoor = door && !pending
    return { ...base, key: pending ? 'pending' : 'reserved', tone: pending ? 'amber' : 'gold', qr, payAtDoor: atDoor,
      chip: pending ? { text: 'Confirming payment', tone: 'amber' } : atDoor && owes > 0 ? { text: `Pay ${usd(owes)} at the door`, tone: 'gold' } : { text: 'Reserved · unpaid', tone: 'gold' },
      note: ended ? 'Event ended' : pending ? 'Confirming your payment' : atDoor ? '' : 'Pay now or at the door',
      canPay: !atDoor && !ended && (act.pay !== undefined ? !!act.pay : true) && owes > 0, payCents: owes, sendBlock: 'unpaid',
      // share icon (user 2026-12-09, 5:19 PM): an unpaid seat is not shared before it's paid, whether it owes online or at the door:
      // greyed, disabled icon, no text, no sheet.
      shareMode: 'off' }
  }
  if (!['paid', 'free', 'comp'].includes(s.status)) return base
  const received = tr.state === 'received' || Number(s.hops) >= 1
  // a pass ticket is a comp seat but can go on once: only the server's answer (act.send) opens Send; a received one says it can't go on again
  const sendBlock = ended ? 'ended' : s.status === 'comp' && !s.pass ? 'comp' : inside ? 'used' : received ? 'received' : s.pass && act.send === undefined ? 'forward' : ''
  const canSend = act.send !== undefined ? !!act.send : !sendBlock
  // paid and free seats keep the ticket transfer ("Send")
  const shareMode = canSend ? 'send' : 'off'
  return {
    ...base, shareMode, key: ended ? 'ended' : inside ? 'checked_in' : received ? 'received' : s.status,
    tone: 'green', qr, chip: paidChip, canSend, sendBlock: canSend ? '' : (sendBlock || 'used'),
    note: ended ? 'Event ended' : inside ? 'Inside' : received ? `From ${tr.counterpart_short || 'a friend'} · can’t be sent again` : '',
  }
}
// "Dec 10" in the event's zone ('' when there is no date)
function shortDay(iso, tz = 'America/Detroit') {
  const d = iso ? new Date(iso) : null
  if (!d || Number.isNaN(+d)) return ''
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', month: 'short', day: 'numeric' }).format(d) } catch { return '' }
}
function hoursLeft(iso, now) {
  const ms = Date.parse(iso) - now
  if (!Number.isFinite(ms) || ms <= 0) return '0 h'
  const h = Math.floor(ms / 3600e3)
  return h >= 1 ? `${h} h` : `${Math.max(1, Math.ceil(ms / 60e3))} min`
}
// Why Send is off, in the guest's words.
export const SEND_BLOCK_TEXT = { forward: 'Pass tickets can be sent on once', unpaid: 'Pay first to send', received: 'Can’t be sent again', used: 'Used for entry', ended: 'Event ended', comp: 'Comp tickets can’t be sent' }

// ───────────── a door scan result -> what the host sees (API_CONTRACT §7) ─────────────
// The server sends tone / title / subtitle / deal / actions; this fills any gap from the contract's table (so an older or partial answer
// still draws right), and adds the icon. -> { result, tone, icon, title, sub, deal: { line, detail, owes }|null, actions, holder, seatLabel, tier }
export const SCAN_TABLE = {
  admit:             ['green', 'check',   'Checked in', 'Entry #1', ['next']],
  admit_collected:   ['green', 'check',   'Checked in', 'Collected in person', ['next', 'undo']],
  reentry_admitted:  ['green', 'check',   'Welcome back', 'Re-entry', ['next', 'undo']],
  reentry:           ['amber', 'refresh', 'Already inside', '', ['admit', 'refuse']],
  not_paid:          ['red',   'close',   'Not paid yet', 'Reserved · pay on phone or in person', ['collect', 'recheck']],
  payment_pending:   ['amber', 'refresh', 'Payment still processing', 'Re-check in a moment', ['recheck']],
  code_reused:       ['amber', 'refresh', 'Code just used', 'Ask the guest to refresh (30 s)', ['admit', 'refuse']],
  code_stale:        ['amber', 'image',   'Old code', 'Screenshot? Ask the guest to open the live ticket', ['admit', 'refuse']],
  static_link:       ['amber', 'warn',    'Static link, not a live code', 'Check ID', ['admit', 'refuse']],
  legacy_code:       ['amber', 'warn',    'Old-style ticket', 'Check name', ['admit', 'refuse']],
  group_ready:       ['green', 'check',   'Valid ticket', 'Count the group, then admit', ['admit', 'refuse']],
  legacy_multi:      ['amber', 'warn',    'Old-style ticket · several guests', 'Pick the guest', ['admit', 'refuse']],
  refunded:          ['red',   'close',   'Refunded', 'This ticket is void', ['next']],
  void:              ['red',   'close',   'Cancelled ticket', '', ['next']],
  expired:           ['red',   'close',   'Expired', 'Unfinished payment', ['next']],
  transfer_pending:  ['red',   'close',   'Being sent to someone', 'Not valid until claimed', ['next']],
  wrong_event:       ['red',   'calendar-x', 'Ticket is for another event', '', ['next']],
  receipt_only:      ['amber', 'warn',    'Receipt, not an entry ticket', '', ['next']],
  not_found:         ['red',   'qr-x',    'Not a High Energy ticket', '', ['next']],
  not_staff:         ['red',   'ban',     'Not staff', 'You can’t scan for this event', ['next']],
  rate_limited:      ['grey',  'clock',   'Too many scans', 'Slow down', []],
  refused:           ['grey',  'close',   'Refused', '', ['next']],
  undone:            ['grey',  'undo',    'Check-in undone', '', ['next']],
  offline:           ['grey',  'wifi',    'No connection', 'Scanner offline · use guest list', ['next']],
  engine_pending:    ['grey',  'clock',   'New tickets aren’t live yet', 'Use the guest list', ['next']],
}
const TONES = new Set(['green', 'amber', 'red', 'grey'])
// Group check-in: how many unused tickets of this order the scanned holder still has (including the scanned one), when more than one.
// null for a single ticket, so single-seat orders show exactly as before.
export function groupOf(r) {
  const g = r?.group
  if (!g || typeof g !== 'object') return null
  const left = Number(g.left)
  if (g.admitted != null) return { admitted: Number(g.admitted) || 0, left: Number.isFinite(left) ? left : 0, pending: false }
  if (!Number.isFinite(left) || left < 2) return null
  return { left, total: Number(g.total) || left, pending: true }
}
export function groupLabel(g) {
  if (!g?.pending) return ''
  return `Group · admits ${g.left} (${g.left} left)`
}

export function scanView(r) {
  const res = SCAN_TABLE[r?.result] ? r.result : 'not_found'
  const [tone, icon, title, sub, actions] = SCAN_TABLE[res]
  const d = r?.deal
  const deal = d && (d.line || d.kind) && d.kind !== 'none' ? { line: d.line || '', detail: d.detail || '', owes: Number(d.owes_cents) > 0 || d.kind === 'reserved_owes', kind: d.kind || '' } : null
  return {
    result: res,
    tone: TONES.has(r?.tone) ? r.tone : tone,
    icon,
    // not_staff always reads "Not staff" (the server's own title is the explanation line)
    title: res === 'not_staff' ? 'Not staff' : (r?.title || title),
    sub: res === 'not_staff' ? (r?.subtitle || (r?.title && r.title !== 'Not staff' ? r.title : sub)) : (r?.subtitle ?? sub),
    deal,
    actions: Array.isArray(r?.actions) ? r.actions.filter(a => ['next', 'admit', 'refuse', 'collect', 'recheck', 'undo'].includes(a)) : actions,
    holder: r?.holder_short || '',
    seatLabel: r?.seat?.seat_label || '',
    tier: r?.seat?.tier?.name || '',
    legacySeats: Array.isArray(r?.legacy_seats) ? r.legacy_seats : null,
    group: groupOf(r),
    groupAdmitted: Array.isArray(r?.group_admitted) ? r.group_admitted.length : 0,
    ...scanExtra(res, r),
  }
}
// The extra bits some results draw (tix-30..33): a chip next to the tier, an explainer box, the other event of a wrong_event, the offline list.
//   code_stale  -> chip "Stale code" + the box "Live code changes every 30 s"
//   wrong_event -> other: { title, when, flyer } (v1.2: `event` {id, kind, title, event_date, flyer_url} is the other event; flyer_url is null for
//                   hidden events and pay links, and then the box is text only. Older servers only put "<title> · <date>" in subtitle)
//   not_found   -> hint: the "Try the guest list" box
//   offline     -> guestList: true (the cached guest list with manual Admit)
function scanExtra(res, r) {
  const out = { chip: null, note: null, other: null, hint: null, guestList: false }
  if (res === 'code_stale') {
    out.chip = { text: 'Stale code', icon: 'clock' }
    out.note = { icon: 'refresh', title: 'Live code changes every 30 s', sub: 'A screenshot stops working after that' }
  } else if (res === 'wrong_event') {
    const ev = r?.event || r?.other_event || null
    const sub = String(r?.subtitle || '')
    const cut = sub.indexOf(' · ')
    const when = ev?.event_date ? formatShortDate(ev.event_date).replace(',', '') : ''
    out.other = { title: ev?.title || (cut > 0 ? sub.slice(0, cut) : sub), when: (cut > 0 ? sub.slice(cut + 3) : '') || when, flyer: ev?.flyer_url || '' }
  } else if (res === 'not_found') {
    out.hint = { title: 'Try the guest list', sub: 'Search by name and check ID' }
  } else if (res === 'offline') {
    out.guestList = true
  }
  return out
}

// ───────────── the guest list at the door (API_CONTRACT §6.16; tix-24, tix-33) ─────────────
// guest: { status, entry: { state, entries, first_at, last_at }, paid_cents, owes_cents, tier_name, ... } -> the row's chip.
// kind: 'inside' | 'paid' | 'owes' | 'free' | 'comp' | 'refunded' | 'void' | 'pending' | 'expired'
export function guestView(g, tz = 'America/Detroit') {
  const e = g?.entry || {}
  const inside = e.state === 'in'
  // a door-link phone's list carries no amounts (owes_cents only when the host turned on payment at the door): unpaid without a number
  const noAmount = g?.owes_cents === undefined || g?.owes_cents === null
  const owes = g?.status === 'reserved' && (Number(g?.owes_cents) > 0 || noAmount)
  const at = e.first_at || e.last_at
  let kind = inside ? 'inside' : owes ? 'owes' : ['free', 'comp', 'refunded', 'void', 'pending', 'expired'].includes(g?.status) ? g.status : 'paid'
  let text, tone
  if (inside) { text = Number(e.entries) > 1 ? `Inside · entry #${e.entries}` : at ? `Inside since ${timeOnly(at, tz)}` : 'Inside'; tone = 'green' }
  else if (owes) { text = noAmount ? 'Not paid yet' : `Owes ${usd(g.owes_cents)}`; tone = 'amber' }
  else if (kind === 'free') { text = 'Free'; tone = 'green' }
  else if (kind === 'comp') { text = 'Comp'; tone = 'gold' }
  else if (kind === 'refunded') { text = 'Refunded'; tone = 'red' }
  else if (kind === 'void') { text = 'Cancelled'; tone = 'red' }
  else if (kind === 'pending') { text = 'Confirming payment'; tone = 'amber' }
  else if (kind === 'expired') { text = 'Expired'; tone = 'grey' }
  else { text = g?.paid_cents === undefined || g?.paid_cents === null ? 'Paid' : `Paid ${usd(g.paid_cents)}`; tone = 'green' }
  return { kind, text, tone, inside, owes }
}
function timeOnly(iso, tz) {
  const d = new Date(iso)
  if (Number.isNaN(+d)) return ''
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', hour: 'numeric', minute: '2-digit' }).format(d) } catch { return '' }
}
// Chips All / Inside / Owes with their counts. The server's counts are for the whole event (the list can be a search result), so they win
// when given: All = paid + reserved, Inside = in, Owes = reserved.
export function guestChips(list, counts) {
  const l = Array.isArray(list) ? list : []
  const c = counts && typeof counts === 'object' ? counts : null
  const inside = l.filter(g => g?.entry?.state === 'in').length
  const owes = l.filter(g => guestView(g).owes).length
  return [
    { id: 'all', label: 'All', n: c && (c.paid != null || c.reserved != null) ? (Number(c.paid) || 0) + (Number(c.reserved) || 0) : l.length },
    { id: 'inside', label: 'Inside', n: c && c.in != null ? Number(c.in) : inside },
    { id: 'owes', label: 'Owes', n: c && c.reserved != null ? Number(c.reserved) : owes },
  ]
}
export function guestFilter(list, chip = 'all', q = '', tier = '') {
  const needle = String(q || '').trim().toLowerCase()
  return (Array.isArray(list) ? list : []).filter(g => {
    if (chip === 'inside' && g?.entry?.state !== 'in') return false
    if (chip === 'owes' && !guestView(g).owes) return false
    if (tier && g?.tier_name !== tier) return false
    if (!needle) return true
    return `${g?.holder_short || ''} ${g?.name || ''}`.toLowerCase().includes(needle)
  })
}
// Offline manual admit: paid / free / comp only (tix-33). An unpaid, refunded, void, pending or expired seat is locked, with the reason.
export function manualAdmit(g) {
  if (['paid', 'free', 'comp'].includes(g?.status)) return { ok: true, lock: '' }
  return { ok: false, lock: g?.status === 'reserved' ? 'Unpaid' : g?.status === 'refunded' ? 'Refunded' : g?.status === 'void' ? 'Cancelled' : g?.status === 'pending' ? 'Pending' : 'Not valid' }
}

// ───────────── syncing the offline manual admits (API_CONTRACT v1.2 §6.9) ─────────────
// What to do with one queued admit after the sync call. e: the TicketError (null on success); res: the ScanResult that came back.
//   done      the server admitted it, or it was a replay of this same admit (`replayed: true`, counted once): leave the queue
//   retry     no connection / engine not deployed yet: keep it queued
//   refused   the server refused it: keep it, show the reason; `collect` = offer "Collected in person" (409 not_paid)
// 403 (not a manager) and 401 keep the item too, so nothing is lost silently.
const REFUSED = {
  not_paid: 'Not paid yet', refunded: 'Refunded', void: 'Cancelled', expired: 'Expired',
  not_admissible: 'Not an entry ticket', wrong_event: 'Wrong event', conflict: 'Sync conflict', not_found: 'Ticket not found',
  forbidden: 'Not a manager', unauthorized: 'Sign in again',
}
export function manualSyncOutcome(e, res) {
  if (!e) return { kind: 'done', replayed: !!res?.replayed, result: res?.result || '' }
  const code = e.code || 'error'
  if (code === 'network' || code === 'engine_pending' || e.status === 0 || e.status >= 500 || code === 'rate_limited') return { kind: 'retry' }
  if (!(code in REFUSED) && (e.status === 401 || e.status === 403)) return { kind: 'refused', code, label: e.status === 403 ? REFUSED.forbidden : REFUSED.unauthorized, collect: false }
  return { kind: 'refused', code, label: REFUSED[code] || 'Not admitted', collect: code === 'not_paid' }
}
// "Collected in person" on a refused offline admit calls `collect` with {seat_id} and no scan_id (accepted by the engine). Idempotency only
// works with a scan_id, so a retry after it already succeeded answers 409 `already_paid`: that is DONE (the seat is paid and admitted), not an error.
// collect never goes into the offline queue: it needs the scanner online.
// -> { kind: 'done' } | { kind: 'offline' } | { kind: 'error' }
export function collectOutcome(e) {
  if (!e) return { kind: 'done' }
  if (e.code === 'already_paid') return { kind: 'done', already: true }
  if (e.code === 'network' || e.status === 0) return { kind: 'offline' }
  return { kind: 'error' }
}
export const manualIdempotencyKey = (seatId, at) => `manual-${seatId}-${at}`

// ───────────── the claim page's error states (tix-22, tix-23; API_CONTRACT §6.15) ─────────────
// code: a `claim` GET `state` (claimed / revoked / already_used / expired; v1.2 order claimed → revoked → already_used → expired → open) or a POST error code (409 already_used). p: the preview (from_short, event, claimed_at?). ->
// { key, tone, icon, title, sub, action: { id, label, text? } } or null for an unknown code.
//   expired + event over -> "Event over" (nothing to ask for); already_entered -> "Ticket already used".
export function claimErrorView(code, p = {}) {
  const from = p?.from_short || 'the sender'
  const ev = p?.event || {}
  const claimedAt = p?.claimed_at ? whenShort(p.claimed_at, ev.event_tz) : ''
  const c = { claimed: 'already_claimed', used: 'already_entered', already_used: 'already_entered', over: 'event_over' }[code] || code
  if (c === 'expired' && ev.ended) return claimErrorView('event_over', p)
  switch (c) {
    case 'expired': return { key: 'expired', tone: 'amber', icon: 'clock', title: 'Link expired', sub: 'Claim links end after 48 h or when the event starts',
      action: { id: 'ask', label: `Ask ${from} to send a new link`, text: `Hi! The ticket link for ${ev.title || 'the event'} expired. Can you send it again?` } }
    case 'already_claimed': return { key: 'claimed', tone: 'grey', icon: 'check', title: 'Already claimed', sub: claimedAt ? `Claimed ${claimedAt}` : 'Someone already claimed this ticket', action: { id: 'tickets', label: 'Open My Tickets' } }
    case 'revoked': return { key: 'revoked', tone: 'red', icon: 'undo', title: 'Link revoked', sub: `${from} took this ticket back before it was claimed`,
      action: { id: 'ask', label: `Contact ${from}`, text: `Hi! The ticket link for ${ev.title || 'the event'} was revoked. Can you send it again?` } }
    case 'own_ticket': return { key: 'own', tone: 'grey', icon: 'user', title: 'This is your own ticket', sub: 'You sent this link · it can’t be claimed by you', action: { id: 'tickets', label: 'Open My Tickets' } }
    case 'already_entered': { const at = p?.used_at ? whenShort(p.used_at, ev.event_tz) : ''
      return { key: 'used', tone: 'red', icon: 'in', title: 'Ticket already used', sub: `${at ? `Checked in ${at}` : 'Checked in'} · can’t be sent after entry`, action: null } }
    case 'event_over': return { key: 'over', tone: 'grey', icon: 'calendar-x', title: 'Event over', sub: `${ev.title ? `${titleCase(ev.title)} ended` : 'This event ended'}${ev.end_date || ev.event_date ? ` · ${monthDay(ev.end_date || ev.event_date)}` : ''}`, action: { id: 'events', label: 'See upcoming events' } }
    case 'not_found': return { key: 'missing', tone: 'grey', icon: 'close', title: 'Link not found', sub: 'Check the link you were sent', action: null }
    default: return null
  }
}
const titleCase = (t) => String(t).toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/(.)\b(Of|The|And|A|At|In)\b/g, (m, p, w) => p + w.toLowerCase())
function monthDay(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd || ''))
  if (!m) return ''
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${Number(m[3])}`
}
function whenShort(iso, tz = 'America/Detroit') {
  const d = new Date(iso)
  if (Number.isNaN(+d)) return ''
  try { return new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', month: 'short', day: 'numeric' }).format(d) + ' · ' + new Intl.DateTimeFormat('en-US', { timeZone: tz || 'America/Detroit', hour: 'numeric', minute: '2-digit' }).format(d) } catch { return '' }
}

// ───────────── what the phone's share sheet gets for a sent ticket (tix-20) ─────────────
// The `transfer` answer carries `share { title, text, url }` (API_CONTRACT §6.13); it wins. Otherwise: "Ticket for <event>" as the link
// preview title, "Ticket 1 of 2 · GA" as its line, and the claim link.
export function sharePayload(out, seat) {
  const url = out?.share?.url || out?.claim_url || ''
  const ev = seat?.event?.title || seat?.link?.title || ''
  const title = out?.share?.title || (ev ? `Ticket for ${ev}` : 'A ticket for you')
  const text = out?.share?.text || ['Ticket ' + (seat?.seat_label || ''), seat?.tier?.name].filter(Boolean).join(' · ').trim()
  return { title, text, url }
}
