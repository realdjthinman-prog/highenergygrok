// The organizer byline ("by High Energy Sound").
//
// Where the data lives (rebuild schema):
//   1. public.event_people  (event_id, person_id, role = 'promoter', status = 'confirmed', billing_order, raw_name)
//      joined to public.people (name)            <- written by publish_event / flyer analysis (p_people role 'promoter')
//   2. public.events.promoter (text)             <- legacy / free-text fallback, also set by publish_event
// loadEvents() attaches (1) as `ev.organizers` (array of names); this helper falls back to (2). Nothing here writes data.
import { calmTitle } from './text.js'

export function organizersOf(ev) {
  const raw = [
    ...(Array.isArray(ev?.organizers) ? ev.organizers : []),
    ...(typeof ev?.promoter === 'string' && !(Array.isArray(ev?.organizers) && ev.organizers.length) ? [ev.promoter] : []),
  ]
  const seen = new Set()
  const out = []
  for (const r of raw) {
    const name = calmTitle(String(r ?? '').trim())
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(name)
  }
  return out
}

// "High Energy Sound", "A & B", "A, B & C"
export function organizerByline(ev) {
  const n = organizersOf(ev)
  if (!n.length) return ''
  return n.length === 1 ? n[0] : `${n.slice(0, -1).join(', ')} & ${n[n.length - 1]}`
}
