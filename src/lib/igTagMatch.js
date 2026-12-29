// Flyer Instagram tags -> the DJ / promoter / venue they belong to, so the create / publish path can save them on
// those records (people.ig_handle, venues.socials.instagram). Pure.
//
// A tag is given to a name only when the match is clear:
//   * the name is itself a handle ("@_taelil") and equals the tag, or
//   * the tag, without "dj" / "vdj" / "deejay" and separators, contains the name's core (same stripping, trailing
//     "sound", "ent", "entertainment" ... removed), and that core is at least 4 characters, and
//   * exactly one tag matches that name and that tag matches exactly one name.
// Anything ambiguous is left alone.
import { normalizeInstagram } from './socialHandles.js'

const alnum = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '')
const stripDj = (s) => s.replace(/^(vdj|deejay|dj|dj's)/, '')
const TAIL = /(soundsystem|soundstation|sounds|sound|international|intl|entertainment|ent|presents|promotions|promotion|music|official)$/
function core(s) {
  let k = stripDj(alnum(s))
  for (let i = 0; i < 3; i++) { const t = k.replace(TAIL, ''); if (t === k || t.length < 4) break; k = t }
  return k
}

export function tagMatchesName(tag, name) {
  const t = normalizeInstagram(tag)
  if (!t) return false
  const n = String(name ?? '').trim()
  if (!n) return false
  if (n.startsWith('@')) return normalizeInstagram(n) === t
  const tc = core(t)
  const nc = core(n)
  if (nc.length < 4) return false
  return tc === nc || tc.includes(nc)
}

// tags: flyer ig_tags. names: [{ name, role }]. venue: venue name.
// -> { people: Map(index -> handle), venue: handle | '' }
export function assignIgTags({ tags, names, venue }) {
  const cleanTags = [...new Set((Array.isArray(tags) ? tags : []).map(t => normalizeInstagram(String(t ?? ''))).filter(Boolean))]
  const list = Array.isArray(names) ? names : []
  const people = new Map()
  const tagHits = new Map(cleanTags.map(t => [t, []]))   // tag -> [ 'p:<i>' | 'venue' ]
  list.forEach((p, i) => { for (const t of cleanTags) if (tagMatchesName(t, p?.name ?? p)) tagHits.get(t).push('p:' + i) })
  if (venue) for (const t of cleanTags) if (tagMatchesName(t, venue)) tagHits.get(t).push('venue')
  let venueHandle = ''
  const nameHits = new Map()
  for (const [t, hits] of tagHits) for (const h of hits) nameHits.set(h, [...(nameHits.get(h) || []), t])
  for (const [h, ts] of nameHits) {
    if (ts.length !== 1) continue
    if ((tagHits.get(ts[0]) || []).length !== 1) continue
    if (h === 'venue') venueHandle = ts[0]
    else people.set(Number(h.slice(2)), ts[0])
  }
  return { people, venue: venueHandle }
}
