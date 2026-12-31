import { dateKey, eventStatus } from './eventTime.js'
import { isPubliclyListable } from './publicGate.js'

// Owner-selected events that lead the New Year's Eve events on the home landing.
// Display order only: independent of the Featured product and its badges.
export const OWNER_NYE_PRIORITY = [
  '552742ab-024b-4184-9423-0a79ceb35ddf', // New Year's Eve Ball, Club Caribbean, Dec 31, 2026 (owner, Dec 31)
]

export function isNyeEvent(ev) {
  if (!ev) return false
  const occs = Array.isArray(ev.occasions) ? ev.occasions.map(s => String(s).toLowerCase()) : []
  if (occs.some(s => s === 'new_years_eve' || s === 'nye' || s === 'new-years-eve')) return true
  const dk = dateKey(ev.event_date)
  if (dk && dk.slice(5) === '12-31') return true
  const blob = [
    ev.title,
    ev.description,
    ev.category,
    ev.special_details,
    Array.isArray(ev.performers) ? ev.performers.join(' ') : ev.performers,
  ].filter(Boolean).join(' ')
  return /\bnew\s*year'?s?\s*eve\b|\bnye\b/i.test(blob)
}

function activePriority(list, now) {
  const out = []
  for (const id of OWNER_NYE_PRIORITY) {
    const ev = list.find(e => e?.id === id && !e.__pin)
    if (ev && isPubliclyListable(ev) && ev.status !== 'cancelled' && ev.status !== 'postponed' && eventStatus(ev, now) !== 'past') out.push(ev)
  }
  return out
}

// Move owner-selected events to the position of the first upcoming NYE event.
// Every other event keeps its relative order; past events and Featured copies are untouched.
export function orderOwnerNye(list, now = new Date()) {
  if (!Array.isArray(list) || list.length < 2) return list
  const pinned = activePriority(list, now)
  if (!pinned.length) return list
  const eligible = (ev) => ev && !ev.__pin && eventStatus(ev, now) !== 'past' && isNyeEvent(ev)
  const first = list.findIndex(eligible)
  if (first < 0) return list
  const ids = new Set(pinned.map(e => e.id))
  const rest = list.filter(e => !(e && !e.__pin && ids.has(e.id)))
  const removedBefore = list.slice(0, first).filter(e => e && !e.__pin && ids.has(e.id)).length
  const at = first - removedBefore
  rest.splice(at, 0, ...pinned)
  return rest.every((e, i) => e === list[i]) ? list : rest
}

// Desktop splits events that have already started ("Happening now") from the rest of today.
// Keep the owner-selected event ahead of NYE events across those sections too.
export function orderOwnerNyeSections(sections, now = new Date()) {
  const ordered = sections.map(s => {
    const events = orderOwnerNye(s.events, now)
    return events === s.events ? s : { ...s, events }
  })
  const flat = ordered.flatMap(s => s.events)
  const pinned = activePriority(flat, now)
  if (!pinned.length) return ordered
  const target = ordered.findIndex(s => s.events.some(isNyeEvent))
  if (target < 0) return ordered
  const later = pinned.filter(ev => !ordered[target].events.includes(ev))
  if (!later.length) return ordered
  const moved = new Set(later)
  const result = ordered.map((s, i) => {
    if (i === target) {
      const events = [...s.events]
      const at = events.findIndex(isNyeEvent)
      events.splice(at, 0, ...later)
      return { ...s, events: orderOwnerNye(events, now) }
    }
    if (i > target && s.events.some(e => moved.has(e))) return { ...s, events: s.events.filter(e => !moved.has(e)) }
    return s
  }).filter(s => s.events.length > 0)

  // Don't label a party that hasn't started as "Happening now": show today's live and later events together.
  if (ordered[target].id === 'live') {
    const live = result.find(s => s.id === 'live')
    const today = result.find(s => s.id === 'today')
    const combined = { id: 'today', label: 'Today', events: [...live.events, ...(today ? today.events : [])] }
    return result.flatMap(s => s === live ? [combined] : s === today ? [] : [s])
  }
  return result
}
