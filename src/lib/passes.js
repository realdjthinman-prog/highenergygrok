// Promoter passes: the pure helpers the screens share (prices, the slider's snaps, words). No network, no React.
// The price a pass costs is set by its maker at creation and LOCKED in the database; the browser only ever shows it.
export const MIN_CHARGE = 50           // Stripe's smallest card charge, in cents: a pass costs $0 or at least $0.50
export const SNAPS = [
  { id: 'full', pct: 0, label: 'Full' }, { id: '20', pct: 20, label: '20%' }, { id: '50', pct: 50, label: '50%' }, { id: '75', pct: 75, label: '75%' }, { id: 'free', pct: 100, label: 'Free' },
]
export const KINDS = [
  { id: 'link', title: 'A link anyone can use', blurb: 'Post it. Each person who opens it signs in and claims one.' },
  { id: 'bundle', title: 'A batch for one person to hand out', blurb: 'A DJ takes the batch, then sends each pass to one guest.' },
  { id: 'person', title: 'One link per person', blurb: 'One link per recipient—their tickets drop straight into My Tickets.' },
]
export const dollars = (cents) => { const n = Number(cents) || 0; return '$' + (n % 100 === 0 ? String(n / 100) : (n / 100).toFixed(2)) }
// what the claimer pays for a face price at a percent off, in cents. A charge under 50 cents is lifted to 50 (the card network's floor).
export function dueFor(face, pct) {
  const f = Math.max(0, Math.round(Number(face) || 0)); const p = Math.min(100, Math.max(0, Number(pct) || 0))
  const raw = Math.round((f * (100 - p)) / 100)
  return raw > 0 && raw < MIN_CHARGE ? Math.min(f, MIN_CHARGE) : raw
}
export const pctOff = (face, due) => (Number(face) > 0 ? Math.round(((face - due) * 100) / face) : 0)
// a typed price in dollars -> cents, or null when it is not a price this event can take
export function dueFromText(face, text) {
  const s = String(text ?? '').trim().replace(/^\$/, '')
  if (!/^\d{1,4}(\.\d{1,2})?$/.test(s)) return null
  const c = Math.round(Number(s) * 100)
  if (c > face || (c > 0 && c < MIN_CHARGE)) return null
  return c
}
export const snapOf = (face, due) => SNAPS.find((s) => dueFor(face, s.pct) === due)?.id || 'custom'
export const slugify = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30)
export const slugOk = (v) => /^[a-z0-9][a-z0-9-]{1,29}$/.test(String(v || ''))
// the discount a deal gives away if every pass is claimed
// Cancel (not Close): voids the pass and every ticket it made that nobody paid for, stops its links, frees its share of the giveaway limit,
// and takes it off the passes list. Asked before it happens, because a guest's claimed ticket stops working at the door.
export const CANCEL_CONFIRM = 'Cancel this pass and remove it from the list? Its links stop working, and any free ticket already claimed from it is canceled too (a ticket a guest paid for stays until it is refunded). Its share of the giveaway limit is freed.'
export const isCancelled = (p) => !!p?.cancelled
export const giveaway = (qty, face, due) => Math.max(0, Number(qty) || 0) * Math.max(0, (Number(face) || 0) - (Number(due) || 0))
export function capMessage(committed, add, cap) {
  const left = Math.max(0, cap - committed)
  if (add <= left) return { ok: true, left: left - add, text: dollars(left - add) + ' of the ' + dollars(cap) + ' limit stays free for this event' }
  return { ok: false, left, text: 'That gives away ' + dollars(add) + ' in discounts, and this event has ' + dollars(left) + ' of its ' + dollars(cap) + ' limit left. Lower the discount or the number of passes' }
}
export const headline = (p) => (!p ? '' : p.due_cents === 0 ? 'Free' : p.pct_off > 0 ? p.pct_off + '% off · ' + dollars(p.due_cents) : dollars(p.due_cents))
export const LINK_STATE_TEXT = {
  open: '', claimed: 'This pass was already claimed.', revoked: 'The sender took this pass back.', expired: 'This link has expired.', closed: 'This link is closed.',
  paused: 'This link is paused for now. Try again later.', sold_out: 'This link is full. No spots left.',
  full: 'There are no spots left for this event.',
  cancelled: 'This pass has been canceled.',
}
// unit states of a batch, counted (the DJ's and the report's number tiles)
export function countUnits(units) {
  const n = { held: 0, sent: 0, claimed: 0, kept: 0, paying: 0, open: 0, expired: 0, void: 0 }
  for (const u of units || []) n[u.state] = (n[u.state] || 0) + 1
  return { ...n, claimedAll: n.claimed + n.kept + n.paying }
}
export const UNIT_LABEL = { held: 'Not sent', sent: 'Sent · waiting', claimed: 'Claimed', kept: 'Kept by you', paying: 'Paying', open: 'Not taken', expired: 'Gave back', void: 'Cancelled' }
// the first stats key in a stats link: /pass-stats?k=<32 chars>
export const partnerKey = (search) => { const m = /[?&]k=([0-9A-Za-z]{32})\b/.exec(String(search || '')); return m ? m[1] : '' }
export function defaultEnd(ev) {
  // the pass ends when the night is over: the API clamps to the event's end, so the page only suggests it
  return ev?.ends_at || null
}
export const passPath = (key) => '/p/' + encodeURIComponent(key)
// Sharing a pass (a new pass, or "Share again" on a sent one) sends only the pass link, with no tracking tags
// (user, 2026-12-18: "link only, short link"). The pass link itself stays: guests use it to claim the pass.
export const linkOnlyUrl = (url) => {
  try { const u = new URL(String(url || '')); for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k) || k === 'ref' || k === 'src') u.searchParams.delete(k); return u.toString().replace(/\?$/, '') } catch { return String(url || '') }
}
export const passShare = (p, url) => ({ url: linkOnlyUrl(url) })
// A pass seat's "3 of 10" is its place in the promoter's batch, which a guest must not see: no seat number for a pass ticket.
export const seatNumberLabel = (seat) => (seat?.pass || seat?.pass_id ? '' : seat?.seat_label || '')
// A named link that can't be claimed any more (full, closed, expired, paused) sends a guest to the event's own page, where they can still RSVP or buy
// (or see it is sold out). The link's sender / the event's owner (they get counts: left != null) and anyone with a claim on it stay on the pass page.
export const FULL_LINK_STATES = ['sold_out', 'full', 'closed', 'expired', 'paused']
export function fullLinkTarget(info) {
  if (!info || info.kind !== 'multi' || info.own || info.mine || info.left != null) return null
  if (!FULL_LINK_STATES.includes(info.state) || !info.event?.id) return null
  return '/e/' + encodeURIComponent(info.event.id) + '?from=pass-full'
}

export const MAX_PERSON_TOTAL = 50
export const MAX_PER_RECIPIENT = 10
export const personTotalTickets = (rows) => (rows || []).reduce((sum, r) => sum + Math.max(1, Math.min(MAX_PER_RECIPIENT, Math.round(Number(r?.qty) || 1))), 0)
export function personCreateLabel(rows) {
  const links = Math.max(1, (rows || []).length)
  const total = personTotalTickets(rows)
  const linkWord = links === 1 ? '1 link' : links + ' links'
  if (links === 1 && total === 1) return linkWord
  return linkWord + ' · ' + total + ' ticket' + (total === 1 ? '' : 's')
}
