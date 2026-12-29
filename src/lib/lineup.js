import { personSocials } from './entitySocials.js'
// Pure helpers (no React, no Supabase) for the lineup and promoters on an event card.
//
// Where the data lives (live database):
//   public.event_people (event_id, person_id, role 'entertainer' | 'promoter', status 'confirmed', billing_order, raw_name) -> people.name
//   public.events.performers  TEXT  "Yung D, High Energy Sound, Chike" (migrated events) or JSON text '["DJ A","DJ B"]' (events posted
//                                   through publish_event, which stores the list as JSON text in that column)
//   public.events.promoter    TEXT  one name
// The card prefers event_people (spelling on this flyer = raw_name, else people.name) and falls back to the text columns.

// Placeholder people made by the migration when the old site had no name ("Unnamed promoter b84c7008"): never shown as a name.
export const isPlaceholderName = (n) => /^unnamed\s+(promoter|entertainer|host|sponsor|person)\b/i.test(String(n ?? '').trim())

// Names out of any list-like value: an array of strings / {name} objects, JSON text, or comma / semicolon / | / newline text.
export function parseNames(value) {
  let raw = value
  if (typeof raw === 'string') {
    const s = raw.trim()
    if (s.startsWith('[')) { try { const j = JSON.parse(s); if (Array.isArray(j)) raw = j } catch { /* plain text below */ } }
    if (typeof raw === 'string') raw = s.split(/[,;\n|]+/)
  }
  const out = []
  for (const p of Array.isArray(raw) ? raw : []) {
    const name = String(typeof p === 'string' ? p : p?.name ?? '').trim()
    if (name && !isPlaceholderName(name)) out.push(typeof p === 'object' && p && p.id ? { ...p, name } : name)
  }
  return out
}

// event_people rows (already best-billed first) -> Map(event_id -> { organizers: [name], performers: [{ id?, name }], organizer_people: [{ id, name }] })
// organizer_people keeps the promoters' person ids (for the verified mark on the byline).
export function buildLineupMap(rows, tidy = (s) => s) {
  const map = new Map()
  for (const r of rows || []) {
    const name = String(r.raw_name || r.people?.name || '').trim()
    if (!name || isPlaceholderName(name)) continue
    const e = map.get(r.event_id) || { organizers: [], performers: [], organizer_people: [] }
    // socials: the person's stored Instagram (and other socials), only when the query joined them (people.ig_handle / socials)
    const socials = r.people && ('ig_handle' in r.people || 'socials' in r.people) ? personSocials(r.people) : null
    const soc = socials && Object.keys(socials).length ? { socials } : {}
    if (r.role === 'promoter') { e.organizers.push(name); if (r.person_id) e.organizer_people.push({ id: r.person_id, name, ...soc }) }
    else if (r.role === 'entertainer') e.performers.push({ ...(r.person_id ? { id: r.person_id } : {}), name: tidy(name), ...soc })
    map.set(r.event_id, e)
  }
  return map
}

// An event with its lineup attached (people win over the text columns; an event without people keeps its text).
export function withLineup(rows, map) {
  return rows.map(e => {
    const p = map.get(e.id)
    if (!p) return e
    return { ...e, ...(p.organizers.length ? { organizers: p.organizers, organizer_people: p.organizer_people || [] } : {}), ...(p.performers.length ? { performers: p.performers } : {}) }
  })
}
