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
  const prices = (Array.isArray(tiers) ? tiers : []).map(t => toCents(t?.price)).filter(c => c !== null)
  if (!prices.length) return ''
  const min = Math.min(...prices)
  const label = min === 0 ? 'Free' : usd(min)
  return new Set(prices).size > 1 ? `from ${label}` : label
}

// ───────────── the QR: highenergy.app/t/<view_id>#c=<code> ─────────────
export const VIEW_ID_RE = /^[0-9A-Za-z]{16,32}$/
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

// ───────────── a seat -> what its ticket shows (API_CONTRACT §2, §3.4; proposal §4.1) ─────────────
// seat: a contract `Seat` (holder view; `list_state` from `mine`). now: ms. Returns
//   { key, tone, qr: 'live'|'hidden'|'crossed'|'none', chip: { text, tone }|null, note, canSend, sendBlock, canPay, payCents, offCents,
//     canRevoke, inside, ended, banner }
// The server's `actions` win when present (send / pay / revoke / show_qr); the rest is derived from status, entry and transfer.
// Reserved seats show the LIVE QR (the guest can pay in person at the door) but can't be sent: "Pay first to send".
export function seatView(seat, now = Date.now()) {
  const s = seat || {}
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
  const base = { key: 'void', tone: 'grey', qr: 'none', chip: null, note: '', canSend: false, sendBlock: '', canPay: false, payCents: 0, offCents: off, canRevoke: false, inside, ended, banner }
  const paidChip = s.status === 'comp' ? { text: 'Comp', tone: 'gold' }
    : s.status === 'free' ? { text: 'Free', tone: 'green' }
    : { text: `Paid ${usd(s.paid_cents ?? s.due_cents)}`, tone: 'green' }
  if (s.list_state === 'sent_out' || tr.state === 'sent') return { ...base, key: 'transferred_out', chip: { text: `Sent to ${tr.counterpart_short || 'a friend'}`, tone: 'grey' } }
  if (s.status === 'refunded') return { ...base, key: 'refunded', tone: 'red', qr: 'crossed', chip: { text: 'Refunded', tone: 'red' }, note: 'This ticket is void' }
  if (s.status === 'void') return { ...base, key: 'void', tone: 'red', qr: 'crossed', chip: { text: 'Cancelled', tone: 'red' }, note: 'This ticket was cancelled' }
  if (s.status === 'expired') return { ...base, key: 'expired', chip: { text: 'Expired', tone: 'grey' }, note: 'Payment not finished' }
  if (tr.state === 'offered') {
    return { ...base, key: 'transfer_pending', tone: 'amber', qr: 'hidden', chip: { text: 'Sent · unclaimed', tone: 'amber' }, canRevoke: act.revoke !== false,
      note: tr.expires_at ? `Link ends in ${hoursLeft(tr.expires_at, now)}` : '' }
  }
  const showQr = act.show_qr !== undefined ? !!act.show_qr : !ended
  const qr = ended ? 'none' : showQr ? 'live' : 'none'
  if (s.status === 'reserved' || s.status === 'pending') {
    const pending = s.status === 'pending'
    return { ...base, key: pending ? 'pending' : 'reserved', tone: pending ? 'amber' : 'gold', qr,
      chip: pending ? { text: 'Confirming payment', tone: 'amber' } : { text: 'Reserved · unpaid', tone: 'gold' },
      note: ended ? 'Event ended' : pending ? 'Confirming your payment' : 'Pay now or at the door',
      canPay: !ended && (act.pay !== undefined ? !!act.pay : true) && owes > 0, payCents: owes, sendBlock: 'unpaid' }
  }
  if (!['paid', 'free', 'comp'].includes(s.status)) return base
  const received = tr.state === 'received' || Number(s.hops) >= 1
  const sendBlock = ended ? 'ended' : s.status === 'comp' ? 'comp' : inside ? 'used' : received ? 'received' : ''
  const canSend = act.send !== undefined ? !!act.send : !sendBlock
  return {
    ...base, key: ended ? 'ended' : inside ? 'checked_in' : received ? 'received' : s.status,
    tone: 'green', qr, chip: paidChip, canSend, sendBlock: canSend ? '' : (sendBlock || 'used'),
    note: ended ? 'Event ended' : inside ? 'Inside' : received ? `From ${tr.counterpart_short || 'a friend'} · can’t be sent again` : '',
  }
}
function hoursLeft(iso, now) {
  const ms = Date.parse(iso) - now
  if (!Number.isFinite(ms) || ms <= 0) return '0 h'
  const h = Math.floor(ms / 3600e3)
  return h >= 1 ? `${h} h` : `${Math.max(1, Math.ceil(ms / 60e3))} min`
}
// Why Send is off, in the guest's words.
export const SEND_BLOCK_TEXT = { unpaid: 'Pay first to send', received: 'Can’t be sent again', used: 'Used for entry', ended: 'Event ended', comp: 'Comp tickets can’t be sent' }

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
  code_stale:        ['amber', 'warn',    'Old code', 'Screenshot? Ask the guest to open the live ticket', ['admit', 'refuse']],
  static_link:       ['amber', 'warn',    'Static link, not a live code', 'Check ID', ['admit', 'refuse']],
  legacy_code:       ['amber', 'warn',    'Old-style ticket', 'Check name', ['admit', 'refuse']],
  legacy_multi:      ['amber', 'warn',    'Old-style ticket · several guests', 'Pick the guest', ['admit', 'refuse']],
  refunded:          ['red',   'close',   'Refunded', 'This ticket is void', ['next']],
  void:              ['red',   'close',   'Cancelled ticket', '', ['next']],
  expired:           ['red',   'close',   'Expired', 'Unfinished payment', ['next']],
  transfer_pending:  ['red',   'close',   'Being sent to someone', 'Not valid until claimed', ['next']],
  wrong_event:       ['red',   'close',   'Ticket is for another event', '', ['next']],
  receipt_only:      ['amber', 'warn',    'Receipt, not an entry ticket', '', ['next']],
  not_found:         ['red',   'close',   'Not a High Energy ticket', '', ['next']],
  not_staff:         ['red',   'close',   'You can’t scan for this event', '', []],
  rate_limited:      ['grey',  'clock',   'Too many scans', 'Slow down', []],
  refused:           ['grey',  'close',   'Refused', '', ['next']],
  undone:            ['grey',  'undo',    'Check-in undone', '', ['next']],
  offline:           ['grey',  'wifi',    'No connection', 'Use the guest list', ['next']],
  engine_pending:    ['grey',  'clock',   'New tickets aren’t live yet', 'Use the guest list', ['next']],
}
const TONES = new Set(['green', 'amber', 'red', 'grey'])
export function scanView(r) {
  const res = SCAN_TABLE[r?.result] ? r.result : 'not_found'
  const [tone, icon, title, sub, actions] = SCAN_TABLE[res]
  const d = r?.deal
  const deal = d && (d.line || d.kind) && d.kind !== 'none' ? { line: d.line || '', detail: d.detail || '', owes: Number(d.owes_cents) > 0 || d.kind === 'reserved_owes', kind: d.kind || '' } : null
  return {
    result: res,
    tone: TONES.has(r?.tone) ? r.tone : tone,
    icon,
    title: r?.title || title,
    sub: r?.subtitle ?? sub,
    deal,
    actions: Array.isArray(r?.actions) ? r.actions.filter(a => ['next', 'admit', 'refuse', 'collect', 'recheck', 'undo'].includes(a)) : actions,
    holder: r?.holder_short || '',
    seatLabel: r?.seat?.seat_label || '',
    tier: r?.seat?.tier?.name || '',
    legacySeats: Array.isArray(r?.legacy_seats) ? r.legacy_seats : null,
  }
}
