// Create Event defaults for verified promoters and verified venues (pure helpers, no React / Supabase).
//   verified promoter: their promoter name fills an empty Promoter field; venue stays open; recent venues become one-tap pills.
//   verified venue: their own venue fills an empty Venue (name + address), marked "Your venue"; still editable for off-site events.

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const key = (v) => clean(v).toLowerCase()

export function creatorKind(pages, roles = []) {
  const r = new Set([...(Array.isArray(roles) ? roles : []), ...(Array.isArray(pages?.roles) ? pages.roles : [])])
  if (r.has('venue') && (pages?.venues || []).length) return 'venue'
  if (r.has('promoter')) return 'promoter'
  return null
}

const venueLine = (v) => [v?.address, [v?.city, v?.state].filter(Boolean).join(', ')].filter(Boolean).join(', ')

// Recent venues for a promoter: their own posted venues first, then venues on their page, de-duplicated, max 4.
export function recentVenuePills(pages, max = 4) {
  const out = []
  const seen = new Set()
  for (const v of [...(pages?.recent_venues || [])]) {
    const k = key(v?.name)
    if (!k || seen.has(k)) continue
    seen.add(k)
    out.push({ venue_id: v.venue_id || null, name: clean(v.name), address: clean(v.address), city: clean(v.city), state: clean(v.state) })
    if (out.length >= max) break
  }
  return out
}

// What to pre-fill, given the current form. Never overwrites something the flyer or the user already put in.
// -> { patch: {...}, promoterName, venueName } (patch may be empty)
export function creatorDefaults(kind, pages, form = {}) {
  const patch = {}
  if (kind === 'promoter') {
    const name = clean(pages?.promoter_page?.name)
    if (name && !clean(form.promoter)) patch.promoter = name
    return { patch, promoterName: name, venueName: '' }
  }
  if (kind === 'venue') {
    const v = (pages?.venues || [])[0]
    const name = clean(v?.name)
    if (name && !clean(form.venue) && !clean(form.venue_address)) {
      patch.venue = name
      if (clean(v.address)) patch.venue_address = clean(v.address)
      if (clean(v.city)) patch.city = clean(v.city)
      if (clean(v.state)) patch.state = clean(v.state)
    }
    return { patch, promoterName: '', venueName: name }
  }
  return { patch, promoterName: '', venueName: '' }
}

// Is the venue on the form still the venue's own page?
export const isOwnVenue = (pages, form = {}) => {
  const v = (pages?.venues || [])[0]
  return !!v && !!key(form.venue) && key(form.venue) === key(v.name)
}

export const venuePillPatch = (v) => ({ venue: clean(v?.name), venue_address: clean(v?.address), ...(clean(v?.city) ? { city: clean(v.city) } : {}), ...(clean(v?.state) ? { state: clean(v.state) } : {}) })
export { venueLine }
