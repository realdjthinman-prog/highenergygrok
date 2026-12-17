import { labelOf, normCategory } from './categories.js'

// Feed filters by category, kept in the URL so a filtered feed can be shared: ?g=<genre> ?t=<type> ?o=<occasion> ?th=<theme>.
// One value per kind; they combine with each other, the date chip and the typed search (all must match).
// Before the categories SQL is applied (meta.on false) none of this shows and the URL params are ignored.
export const FILTER_KEYS = ['o', 'g', 't', 'th']
const FIELD = { g: 'genres', o: 'occasions', th: 'themes' }
export const EMPTY_FILTER = Object.freeze({ g: '', t: '', o: '', th: '' })

const clean = (v) => String(v || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40)
export function readFilter(params) {
  const get = (k) => clean(params?.get ? params.get(k) : params?.[k])
  return { g: get('g'), t: get('t'), o: get('o'), th: get('th') }
}
export const hasFilter = (f) => !!(f && (f.g || f.t || f.o || f.th))
export const filterKey = (f) => (hasFilter(f) ? FILTER_KEYS.map(k => f[k] || '').join('|') : '')

export function matchesFilter(ev, f) {
  if (!hasFilter(f)) return true
  if (f.t && normCategory(ev?.category) !== f.t) return false
  for (const k of ['g', 'o', 'th']) {
    if (f[k] && !(Array.isArray(ev?.[FIELD[k]]) && ev[FIELD[k]].includes(f[k]))) return false
  }
  return true
}

// Tap a chip: set that kind to the slug, or clear it when it is already the one set. Other params stay; a stale ?focus goes.
export function toggleFilter(params, key, slug) {
  const next = new URLSearchParams(params?.toString ? params.toString() : '')
  next.delete('focus')
  if (!FILTER_KEYS.includes(key)) return next
  if (!slug || next.get(key) === slug) next.delete(key)
  else next.set(key, slug)
  return next
}
export function clearFilter(params) {
  const next = new URLSearchParams(params?.toString ? params.toString() : '')
  for (const k of FILTER_KEYS) next.delete(k)
  return next
}

const day = (ev) => String(ev?.event_date || '').slice(0, 10)
const listFor = (meta, k) => (k === 'g' ? meta.genres : k === 't' ? meta.types : k === 'o' ? meta.occasions : meta.themes) || []

// The chips worth showing: a tag with at least one upcoming event (today on, America/Detroit), plus any chip that is set.
// Order: holidays first (they are time-bound), then genres, types, themes. Nothing tagged yet = no chips at all.
export function chipOptions(events, meta, today, f = EMPTY_FILTER) {
  if (!meta?.on) return []
  const up = (events || []).filter(e => day(e) && day(e) >= today && e.status !== 'cancelled')
  const counts = { g: {}, t: {}, o: {}, th: {} }
  let tagged = 0
  for (const e of up) {
    const t = normCategory(e.category)
    if (t) counts.t[t] = (counts.t[t] || 0) + 1
    let any = false
    for (const k of ['g', 'o', 'th']) for (const s of (Array.isArray(e[FIELD[k]]) ? e[FIELD[k]] : [])) { counts[k][s] = (counts[k][s] || 0) + 1; any = true }
    if (any) tagged++
  }
  if (!tagged && !hasFilter(f)) return []
  const out = []
  for (const k of FILTER_KEYS) {
    const known = listFor(meta, k)
    const slugs = known.map(x => x.slug)
    for (const s of Object.keys(counts[k])) if (!slugs.includes(s) && k !== 't') slugs.push(s)
    for (const s of slugs) {
      const n = counts[k][s] || 0
      if (n > 0 || f[k] === s) out.push({ key: k, slug: s, label: labelOf(known, s), count: n, on: f[k] === s })
    }
  }
  // A lone type chip that covers every event filters nothing, so types only show when there are two or more.
  const types = out.filter(o => o.key === 't')
  return types.length < 2 && !f.t ? out.filter(o => o.key !== 't') : out
}

export function filterLabel(f, meta) {
  if (!hasFilter(f) || !meta) return ''
  return FILTER_KEYS.filter(k => f[k]).map(k => labelOf(listFor(meta, k), f[k])).join(' · ')
}
