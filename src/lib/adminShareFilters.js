// Admin flyer group share: pure filter helpers (no React, no Supabase). Mirrors the backend contract
// (docs/admin-social/API.md §4 on feat/admin-social-posting): filters combine with AND across dimensions and OR within
// one dimension. Dates are inclusive Detroit calendar keys (YYYY-MM-DD); no dates = today onward.
import { addDays, dateKey } from './eventTime.js'

export const MAX_SET = 10
export const EMPTY_FILTER = Object.freeze({ venue_ids: [], promoter_ids: [], dj_ids: [], cities: [], date_from: '', date_to: '' })
export const DIMENSIONS = [
  { key: 'venue_ids', facet: 'venues', label: 'Venues', field: 'venue' },
  { key: 'promoter_ids', facet: 'promoters', label: 'Promoters', field: 'promoters' },
  { key: 'dj_ids', facet: 'djs', label: 'DJs', field: 'entertainers' },
  // Metro slugs ("detroit", "chicago", "washington-dc"), grouped like the site's city picker. Empty = every city.
  { key: 'cities', facet: 'cities', label: 'Cities', field: 'metro' },
]

const ids = (list) => (Array.isArray(list) ? list : []).map(p => p?.id).filter(Boolean)
// Which ids an event card carries on each dimension (card = social_search_events row).
export function cardIds(card, key) {
  if (key === 'venue_ids') return card?.venue_id ? [card.venue_id] : []
  if (key === 'promoter_ids') return ids(card?.promoters)
  if (key === 'dj_ids') return ids(card?.entertainers)
  if (key === 'cities') return card?.metro_slug ? [card.metro_slug] : []
  return []
}

export function normalizeFilter(f = {}) {
  const arr = (v) => [...new Set((Array.isArray(v) ? v : []).filter(Boolean))]
  return { venue_ids: arr(f.venue_ids), promoter_ids: arr(f.promoter_ids), dj_ids: arr(f.dj_ids), cities: arr(f.cities).map(c => String(c).toLowerCase()), date_from: f.date_from || '', date_to: f.date_to || '' }
}

// Does one card match the filter? `today` is the default date_from when none is set.
export function matchesFilter(card, filter, today, { skip } = {}) {
  const f = normalizeFilter(filter)
  for (const d of DIMENSIONS) {
    if (d.key === skip || !f[d.key].length) continue
    const have = cardIds(card, d.key)
    if (!have.some(id => f[d.key].includes(id))) return false
  }
  const k = dateKey(card?.event_date)
  const from = f.date_from || today || ''
  if (from && (!k || k < from)) return false
  if (f.date_to && (!k || k > f.date_to)) return false
  return true
}

export function validateFilter(filter) {
  const f = normalizeFilter(filter)
  if (f.date_from && f.date_to && f.date_from > f.date_to) return 'The start date is after the end date.'
  return ''
}

export function applyFilter(cards, filter, today) {
  return (cards || []).filter(c => matchesFilter(c, filter, today))
    .sort((a, b) => dateKey(a.event_date).localeCompare(dateKey(b.event_date))
      || String(a.start_time || '').localeCompare(String(b.start_time || ''))
      || String(a.title || '').localeCompare(String(b.title || '')))
}

// Faceted options like social_filter_options: counts on one dimension respect the OTHER selected filters; zero-count
// options are dropped, except ones that are currently selected (so a chip never vanishes from its own list). By name.
export function facetOptions(cards, filter, today) {
  const f = normalizeFilter(filter)
  const out = {}
  for (const d of DIMENSIONS) {
    const counts = new Map()
    for (const c of cards || []) {
      if (!matchesFilter(c, f, today, { skip: d.key })) continue
      const list = d.key === 'venue_ids' ? (c.venue_id ? [{ id: c.venue_id, name: c.venue || 'Venue' }] : [])
        : d.key === 'cities' ? (c.metro_slug ? [{ id: c.metro_slug, name: c.metro_name || c.metro_slug }] : [])
        : (c[d.field] || [])
      const seen = new Set()
      for (const p of list) {
        if (!p?.id || seen.has(p.id)) continue
        seen.add(p.id)
        const cur = counts.get(p.id) || { id: p.id, name: p.name, count: 0 }
        cur.count += 1
        counts.set(p.id, cur)
      }
    }
    out[d.facet] = [...counts.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)))
  }
  return out
}

// Quick date chips. Weekend = Thu–Sun in Detroit time, matching the original site.
// On Thu/Fri/Sat/Sun "This weekend" starts today (the remaining days of that window).
export function weekendRange(today, which = 'this') {
  const [y, m, d] = today.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 Sun .. 6 Sat
  // This week's Thursday: upcoming on Mon–Wed, already started (or today) on Thu–Sun.
  let thu = addDays(today, dow === 0 ? -3 : 4 - dow)
  if (which === 'next') thu = addDays(thu, 7)
  const from = which === 'this' && today > thu ? today : thu
  return { date_from: from, date_to: addDays(thu, 3) }
}

// Preset buttons at the top of the builder. All dates are Detroit calendar keys (pass todayKey('America/Detroit')).
//   today   -> just today
//   weekend -> the roundup's weekend: Thu-Sun (from today once it has started), same as weekendRange('this')
//   month   -> "Next month" = the next 30 days, today through today + 30 (no existing site convention, so a rolling window)
export const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'weekend', label: 'This weekend' },
  { key: 'month', label: 'Next month' },
  { key: 'custom', label: 'Custom' },
]
export function presetRange(today, which) {
  if (which === 'today') return { date_from: today, date_to: today }
  if (which === 'weekend') return weekendRange(today, 'this')
  if (which === 'month') return { date_from: today, date_to: addDays(today, 30) }
  return { date_from: '', date_to: '' }
}
// A preset filter: that date window, no venue / promoter / DJ narrowing.
export function presetFilter(today, which) {
  return { ...EMPTY_FILTER, ...presetRange(today, which) }
}

export function quickChipActive(filter, today, which) {
  const r = weekendRange(today, which)
  return filter.date_from === r.date_from && filter.date_to === r.date_to
}

// Active filters as removable chips: [{ key, id?, label }]. `names` maps id -> name (from the facet options).
export function activeChips(filter, names = new Map(), { today } = {}) {
  const f = normalizeFilter(filter)
  const chips = []
  for (const d of DIMENSIONS) for (const id of f[d.key]) chips.push({ key: d.key, id, label: names.get(id) || (d.key === 'cities' ? cityNameFromSlug(id) : 'Unknown'), group: d.label })
  if (f.date_from || f.date_to) {
    const md = (k) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${k}T00:00:00Z`))
    let label = f.date_from && f.date_to ? `${md(f.date_from)} – ${md(f.date_to)}` : f.date_from ? `From ${md(f.date_from)}` : `Until ${md(f.date_to)}`
    if (today && quickChipActive(f, today, 'this')) label = 'This weekend'
    else if (today && quickChipActive(f, today, 'next')) label = 'Next weekend'
    chips.push({ key: 'dates', label, group: 'Dates' })
  }
  return chips
}

export function removeChip(filter, chip) {
  const f = normalizeFilter(filter)
  if (chip.key === 'dates') return { ...f, date_from: '', date_to: '' }
  return { ...f, [chip.key]: f[chip.key].filter(id => id !== chip.id) }
}

export function toggleId(filter, key, id) {
  const f = normalizeFilter(filter)
  return { ...f, [key]: f[key].includes(id) ? f[key].filter(x => x !== id) : [...f[key], id] }
}

// ---- Selection (sets hold at most 10) ---------------------------------------------------------------------------
// Toggle one event. Past the cap nothing is added and `blocked` is true so the UI can say why.
export function toggleSelected(selected, id, max = MAX_SET) {
  if (selected.includes(id)) return { selected: selected.filter(x => x !== id), blocked: false }
  if (selected.length >= max) return { selected, blocked: true }
  return { selected: [...selected, id], blocked: false }
}

// "Select all": keeps what is already picked, then adds results in order up to the cap. `rest` = matching ids that did
// not fit, in result order, so the UI can offer to start a second set with them.
export function selectAll(selected, resultIds, max = MAX_SET) {
  const out = [...selected]
  const rest = []
  for (const id of resultIds) {
    if (out.includes(id)) continue
    if (out.length < max) out.push(id)
    else rest.push(id)
  }
  return { selected: out, rest }
}

// After a set is saved: the next set is the first `max` of the leftovers, and whatever is still left after that.
export function nextBatch(rest, max = MAX_SET) {
  return { selected: rest.slice(0, max), rest: rest.slice(max) }
}

export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list
  const out = [...list]
  const [x] = out.splice(from, 1)
  out.splice(to, 0, x)
  return out
}

// Which platform post kind a set becomes (contract §2.3): one event = photo, else IG carousel / FB album.
export function postKind(platform, count) {
  if (count <= 1) return 'photo'
  return platform === 'instagram' ? 'carousel' : 'album'
}

// Can this set go to these platforms? Returns '' or the reason.
export function platformProblem(platforms, count, max = MAX_SET) {
  if (!platforms.length) return 'Pick Facebook, Instagram or both.'
  if (count < 1) return 'Pick at least one flyer.'
  if (count > max) return `A post holds up to ${max} flyers. Remove ${count - max}, or save the rest as a second set.`
  return ''
}

// Weekend window after the most recent Tuesday, through Sunday (contract §0: Thu–Sun,
// weekend_end = weekend_start + 3). Named from the Thursday. Tue Dec 8 -> Thu 10..Sun 13.
export function roundupWeekend(todayKeyStr) {
  const [y, m, d] = todayKeyStr.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  const tue = addDays(todayKeyStr, -((dow - 2 + 7) % 7))
  return { weekend_start: addDays(tue, 2), weekend_end: addDays(tue, 5), tuesday: tue }
}

// City names for a filter's summary label, e.g. "Detroit & Chicago". `names` maps slug -> name (from the city options).
export function cityNameFromSlug(c) {
  return c === 'washington-dc' ? 'Washington, DC' : String(c).split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}
export function cityLabel(filter, names = new Map()) {
  const f = normalizeFilter(filter)
  const nameOf = (c) => names.get(c) || cityNameFromSlug(c)
  return f.cities.map(nameOf).join(' & ')
}
