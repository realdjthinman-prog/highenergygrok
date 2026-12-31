// The door: the database's scan facts (tkt_scan_apply / tkt_admit / tkt_collect) -> the contract's ScanResult (API_CONTRACT.md §7):
// tone, title, subtitle, the deal line and the buttons to show. Pure, so the wording is tested without a database.
import { money } from './ticketMath.js'

const TABLE = {
  admit:            { tone: 'green', title: 'Checked in', actions: ['next'] },
  admit_collected:  { tone: 'green', title: 'Checked in', subtitle: 'Collected in person', actions: ['next', 'undo'] },
  reentry_admitted: { tone: 'green', title: 'Welcome back', actions: ['next', 'undo'] },
  reentry:          { tone: 'amber', title: 'Already inside', actions: ['admit', 'refuse'] },
  not_paid:         { tone: 'red', title: 'Not paid yet', subtitle: 'Reserved · pay on phone or in person', actions: ['collect', 'recheck'] },
  payment_pending:  { tone: 'amber', title: 'Payment still processing', subtitle: 'Re-check in a moment', actions: ['recheck'] },
  code_reused:      { tone: 'amber', title: 'Code just used', subtitle: 'Ask the guest to refresh (30 s)', actions: ['admit', 'refuse'] },
  code_stale:       { tone: 'amber', title: 'Old code', subtitle: 'Screenshot? Ask the guest to open the live ticket', actions: ['admit', 'refuse'] },
  static_link:      { tone: 'amber', title: 'Static link, not a live code', subtitle: 'Check ID', actions: ['admit', 'refuse'] },
  legacy_code:      { tone: 'amber', title: 'Old-style ticket', subtitle: 'Check name', actions: ['admit', 'refuse'] },
  // group check-in: a fresh live code whose order has other unused tickets of the same holder; nothing is checked in yet
  group_ready:      { tone: 'green', title: 'Valid ticket', subtitle: 'Count the group, then admit', actions: ['admit', 'refuse'] },
  legacy_multi:     { tone: 'amber', title: 'Old-style ticket · several guests', subtitle: 'Pick the guest', actions: ['admit', 'refuse'] },
  refunded:         { tone: 'red', title: 'Refunded', subtitle: 'This ticket is void', actions: ['next'] },
  void:             { tone: 'red', title: 'Cancelled ticket', subtitle: null, actions: ['next'] },
  expired:          { tone: 'red', title: 'Expired', subtitle: 'Unfinished payment', actions: ['next'] },
  transfer_pending: { tone: 'red', title: 'Being sent to someone', subtitle: 'Not valid until claimed', actions: ['next'] },
  wrong_event:      { tone: 'red', title: 'Ticket is for another event', actions: ['next'] },
  receipt_only:     { tone: 'amber', title: 'Receipt, not an entry ticket', subtitle: 'Pay link receipt · no entry', actions: ['next'] },
  not_found:        { tone: 'red', title: 'Not a High Energy ticket', subtitle: null, actions: ['next'] },
  not_staff:        { tone: 'red', title: 'You can’t scan for this event', subtitle: null, actions: [] },
  rate_limited:     { tone: 'grey', title: 'Too many scans', subtitle: 'Slow down', actions: [] },
}
export const SCAN_RESULTS = Object.keys(TABLE)

function clock(iso, tz) {
  if (!iso) return ''
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || 'America/Detroit' }).format(new Date(iso)) } catch { return '' }
}
// "Sat Dec 12": the calendar day of events.event_date (its date part, as the flyer printed it)
export function day(iso) {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''))
  if (!d) return ''
  return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+d[1], +d[2] - 1, +d[3]))).replace(/,/g, '')
}

// The money line for a seat: what was paid, or what is owed (discount on Pay now and on Reserve alike).
export function dealFor(seat) {
  if (!seat) return { kind: 'none', line: '', detail: '', owes_cents: 0 }
  const price = seat.price_cents || 0, off = seat.discount_cents || 0, paid = seat.paid_cents || 0
  const tier = seat.tier?.name ? `${seat.tier.name} ${money(price)}` : money(price)
  const owes = seat.owes_cents ?? Math.max(0, price - off - paid)
  switch (seat.status) {
    case 'paid':
      if (seat.paid_via === 'in_person') return { kind: 'collected', line: `Collected ${money(paid)} in person`, detail: off > 0 ? `${money(off)} off applied · ${tier}` : tier, owes_cents: 0 }
      if (off > 0) return { kind: 'paid_discount', line: `Paid ${money(paid)}`, detail: `${money(off)} reservation discount · ${tier}`, owes_cents: 0 }
      return { kind: 'paid', line: `Paid ${money(paid)}`, detail: tier, owes_cents: 0 }
    case 'free': return { kind: 'free', line: 'Free', detail: seat.tier?.name || '', owes_cents: 0 }
    case 'comp': return { kind: 'comp', line: 'Comp', detail: seat.tier?.name || '', owes_cents: 0 }
    case 'reserved': case 'pending':
      return { kind: 'reserved_owes', line: `Owes ${money(owes)}`, detail: off > 0 ? `${money(off)} off applied · ${tier}` : tier, owes_cents: owes }
    case 'refunded': return { kind: 'refunded', line: 'Refunded', detail: tier, owes_cents: 0 }
    default: return { kind: 'none', line: '', detail: '', owes_cents: 0 }
  }
}

// facts: the database's answer. opts.tz: the event's zone for "since 10:42 PM"; opts.photo: a public profile photo URL or null.
export function presentScan(facts, { tz = 'America/Detroit', photo = null } = {}) {
  const result = TABLE[facts?.result] ? facts.result : 'not_found'
  const row = TABLE[result]
  const entry = facts?.entry || null
  let subtitle = row.subtitle ?? null
  if (result === 'admit') subtitle = `Entry #${entry?.entries || 1}`
  if (result === 'reentry_admitted') subtitle = `Re-entry #${entry?.entries || 2}`
  if (result === 'reentry') {
    const since = clock(entry?.first_at, tz)
    const ago = entry?.minutes_since_last
    subtitle = [since && `since ${since}`, ago != null && `scanned ${ago} min ago`].filter(Boolean).join(' · ') || 'Already admitted'
  }
  if (result === 'expired' && facts?.legacy_past) subtitle = 'Old ticket for a past event'
  if (result === 'wrong_event') subtitle = [facts?.other?.title, day(facts?.other?.event_date)].filter(Boolean).join(' · ') || null
  const seat = facts?.seat ? { seat_id: facts.seat.seat_id, view_id: facts.seat.view_id, seat_label: facts.seat.seat_label, status: facts.seat.status,
    paid_via: facts.seat.paid_via ?? null, tier: facts.seat.tier ? { id: facts.seat.tier.id ?? null, name: facts.seat.tier.name ?? '' } : null } : null
  // the deal line only where the money matters to the door (a wrong-event or not-found scan shows none)
  const showDeal = ['group_ready', 'admit', 'admit_collected', 'reentry_admitted', 'reentry', 'not_paid', 'payment_pending', 'code_reused', 'code_stale', 'static_link', 'legacy_code', 'refunded'].includes(result)
  return {
    scan_id: facts?.scan_id ?? null,
    result, tone: row.tone, title: row.title, subtitle,
    seat,
    holder_short: facts?.holder_short ?? null,
    holder_photo_url: photo,
    deal: showDeal ? dealFor(facts?.seat) : { kind: 'none', line: '', detail: '', owes_cents: 0 },
    entry: entry ? { state: entry.state, entries: entry.entries, first_at: entry.first_at ?? null, last_at: entry.last_at ?? null, minutes_since_last: entry.minutes_since_last ?? null } : null,
    // group check-in: a group admit can be undone as a whole (undo with the scan id)
    actions: Array.isArray(facts?.group_admitted) && facts.group_admitted.length > 1 && !row.actions.includes('undo') ? [...row.actions, 'undo'] : row.actions,
    counts: facts?.counts ?? null,
    context: facts?.context ?? null,
    legacy_seats: result === 'legacy_multi' ? (facts?.legacy_seats || []) : null,
    // group check-in: { left, seat_ids, total } while the door chooses how many to admit; { admitted, seat_ids, left } after
    ...(facts?.group && typeof facts.group === 'object' ? { group: facts.group } : {}),
    ...(Array.isArray(facts?.group_admitted) ? { group_admitted: facts.group_admitted } : {}),
    // v1.2: wrong_event -> the other event / link { id, kind, title, event_date, flyer_url } (flyer_url null unless it may be shown)
    ...(result === 'wrong_event' && facts?.other?.kind ? { event: { id: facts.other.id ?? null, kind: facts.other.kind, title: facts.other.title ?? '',
      event_date: facts.other.event_date ?? null, flyer_url: facts.other.flyer_url ?? null } } : {}),
    // v1.2: an offline manual admit (the door's guest list) and whether this answer repeats an earlier one (a replayed queue item)
    offline: facts?.offline === true, manual: facts?.manual === true,
    ...(facts?.offline === true ? { admitted_at: facts?.admitted_at ?? null } : {}),
    ...(typeof facts?.replayed === 'boolean' ? { replayed: facts.replayed } : {}),
  }
}

// A refusal before any scan was recorded (403 not_staff / 429 rate_limited): the same shape, for the UI.
export const scanRefusal = (result) => presentScan({ result })
