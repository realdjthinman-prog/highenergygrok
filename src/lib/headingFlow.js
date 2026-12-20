import { tabForIndex } from './timelineTabs.js'
import { FEATURED_TAB_ID } from './featured.js'

// Swipe-synced heading flow (user approved, 2026-12-19). Pure helpers: no DOM, so they are unit-tested.
//
// One descriptor per card, in carousel order: which heading it belongs to, that heading's label, and where the card sits
// inside its heading (for the dot indicator). The lone "Upcoming" placeholder is never a heading (same as headingNav).
export function slideHeadings(tabs, count) {
  const shown = (tabs || []).filter(t => t.id !== 'upcoming')
  const byId = new Map(shown.map(t => [t.id, t]))
  const out = []
  for (let i = 0; i < count; i++) {
    const id = tabForIndex(tabs, i)
    const t = byId.get(id)
    if (!t) { out.push({ id: '', label: '', count: 0, pos: 0, featured: false }); continue }
    out.push({ id: t.id, label: t.label || '', count: t.items.length, pos: Math.max(0, t.items.indexOf(i)), featured: t.id === FEATURED_TAB_ID })
  }
  return out
}

// Where the carousel is, as a card position: whole numbers are settled cards, 2.4 means 40% of the way from card 2 to card 3.
// snapList: Embla scrollSnapList() (0..1 progress per snap). slidesOfSnap: snap index -> first slide index of that snap.
export function positionFromProgress(progress, snapList, slidesOfSnap) {
  const n = snapList?.length || 0
  if (!n) return 0
  const slideOf = (k) => (slidesOfSnap && slidesOfSnap[k] != null ? slidesOfSnap[k] : k)
  if (progress <= snapList[0]) return slideOf(0)
  if (progress >= snapList[n - 1]) return slideOf(n - 1)
  let lo = 0, hi = n - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (snapList[mid] <= progress) lo = mid; else hi = mid }
  const span = snapList[hi] - snapList[lo]
  const f = span > 0 ? (progress - snapList[lo]) / span : 0
  const a = slideOf(lo), b = slideOf(hi)
  return a + (b - a) * f
}

// Dot indicator window: at most DOT_CAP dots, centred on the active card, so a big group never overflows a 360px screen.
export const DOT_CAP = 7
export function dotWindow(count, active, cap = DOT_CAP) {
  if (!(count > 1)) return { start: 0, end: 0, dots: [] }
  const a = Math.min(Math.max(0, active), count - 1)
  let start = 0, end = count
  if (count > cap) {
    start = Math.min(Math.max(0, a - Math.floor(cap / 2)), count - cap)
    end = start + cap
  }
  const dots = []
  for (let i = start; i < end; i++) {
    // Edge dots shrink when more cards lie beyond them, hinting the group continues.
    const edge = (i === start && start > 0) || (i === end - 1 && end < count)
    dots.push({ index: i, active: i === a, edge })
  }
  return { start, end, dots }
}

// Transition between two neighbouring cards at fractional progress f (0..1).
// Same heading: the heading stays put; the active dot moves from the left card's dot to the right card's dot.
// Different headings: the left heading glides left and fades, the right one glides in from the right (mirrored when
// swiping back), in step with the cards. shift is in units of the travel distance.
export function headingTransition(left, right, f) {
  const p = Math.min(1, Math.max(0, f))
  if (!left || !right || left.id === right.id) {
    const from = left ? left.pos : 0
    const to = right ? right.pos : from
    return { same: true, dot: from + (to - from) * p }
  }
  return {
    same: false,
    out: { shift: -p, opacity: 1 - p },
    inn: { shift: 1 - p, opacity: p },
  }
}
