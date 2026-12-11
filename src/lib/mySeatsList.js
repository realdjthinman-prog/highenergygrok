// My Tickets (option B): pure helpers for the Next up card, the date-sorted list and the All / Paid / Reserved filter.
// Nothing here talks to the network; MySeats.jsx renders what these return.

const INACTIVE = new Set(['refunded', 'void', 'expired', 'transferred_out'])

// When a ticket's event starts, as a sortable number. Date only -> that day; no start time -> the end of that day (23:59:59.999),
// so a timed event earlier the same day comes first. No date at all (pay links without one) -> sorts last.
export function seatStart(seat) {
  const ev = seat?.event || {}
  const raw = ev.event_date || seat?.link?.date || ''
  if (!raw) return Number.POSITIVE_INFINITY
  const day = String(raw).slice(0, 10)
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return Number.POSITIVE_INFINITY
  const t = /^(\d{1,2}):(\d{2})/.exec(String(ev.start_time || ''))
  // Local wall-clock is fine for ordering: every event is compared the same way.
  const d = t
    ? new Date(+m[1], +m[2] - 1, +m[3], +t[1], +t[2])
    : new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999)
  return d.getTime()
}

// Date ascending; same start keeps seat order (seat_no), then the original order.
export function sortByDate(seats) {
  return (seats || []).map((s, i) => ({ s, i, k: seatStart(s) }))
    .sort((a, b) => (a.k - b.k) || ((Number(a.s.seat_no) || 0) - (Number(b.s.seat_no) || 0)) || (a.i - b.i))
    .map(x => x.s)
}

// 'paid' (paid, free, comp), 'reserved' (reserved, pending), or 'other' (refunded, void, expired, sent out ...).
export function bucketOf(seat) {
  const st = seat?.status
  if (seat?.list_state === 'sent_out' || seat?.transfer?.state === 'sent') return 'other'
  if (st === 'paid' || st === 'free' || st === 'comp') return 'paid'
  if (st === 'reserved' || st === 'pending') return 'reserved'
  return 'other'
}

export function filterSeats(seats, filter) {
  if (filter !== 'paid' && filter !== 'reserved') return [...(seats || [])]
  return (seats || []).filter(s => bucketOf(s) === filter)
}

export function isActive(seat) {
  const st = seat?.status
  if (seat?.list_state === 'sent_out' || seat?.transfer?.state === 'sent') return false
  if (INACTIVE.has(st)) return false
  if (seat?.event?.status === 'cancelled') return false
  return true
}

// { next, rest }: next = the soonest upcoming ACTIVE ticket (or null); rest = every other upcoming ticket, date sorted.
export function splitNextUp(seats) {
  const sorted = sortByDate(seats)
  const idx = sorted.findIndex(isActive)
  if (idx < 0) return { next: null, rest: sorted }
  return { next: sorted[idx], rest: sorted.filter((_, i) => i !== idx) }
}
