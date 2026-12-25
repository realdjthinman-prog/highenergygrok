// Complete a partial venue address before an event is saved.
//
// Flyers often print only part of the address: the street without the city ("16574 BRAILE STREET", with
// "DETROIT, MICHIGAN" on its own line), the venue name with no street at all ("876 EXCLUSIVE CULTURAL
// COMMUNITY CENTER"), or the street and city without the state. The events table keeps one text column,
// venue_address, so whatever is missing there is missing on the site.
//
// completeVenueAddress fills only the missing pieces, from what the flyer itself printed (city / state)
// and from venues and earlier events already saved. It never replaces a fuller address with a shorter
// one, never changes a street the flyer printed, and leaves the address alone when no match is reliable.

const STATE_NAMES = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
  indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT', nebraska: 'NE',
  nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC',
  'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA',
  washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY', ontario: 'ON', quebec: 'QC',
}
const STATE_CODES = new Set(Object.values(STATE_NAMES))

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim()
const lower = (v) => clean(v).toLowerCase()

export function stateCode(v) {
  const s = clean(v).replace(/\.$/, '')
  if (!s) return ''
  if (/^[A-Za-z]{2}$/.test(s) && STATE_CODES.has(s.toUpperCase())) return s.toUpperCase()
  return STATE_NAMES[s.toLowerCase()] || ''
}

const SUFFIX = {
  street: 'st', st: 'st', str: 'st', avenue: 'ave', ave: 'ave', av: 'ave', road: 'rd', rd: 'rd', boulevard: 'blvd', blvd: 'blvd',
  highway: 'hwy', hwy: 'hwy', drive: 'dr', dr: 'dr', freeway: 'fwy', fwy: 'fwy', expressway: 'expy', lane: 'ln', ln: 'ln',
  court: 'ct', ct: 'ct', place: 'pl', pl: 'pl', parkway: 'pkwy', pkwy: 'pkwy', circle: 'cir', cir: 'cir', terrace: 'ter',
  trail: 'trl', square: 'sq', way: 'way',
}

export function streetKey(street) {
  let s = lower(street).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  s = s.replace(/\s*(#\s*\w+|suite\b.*|ste\.?\s*\w+|apt\.?\s*\w+|unit\b.*)\s*$/, '')
  const m = s.match(/^(\d+[a-z]?)\b\s*(.*)$/)
  const num = m ? m[1] : ''
  const rest = m ? m[2] : s
  let toks = rest.replace(/[.,]/g, ' ').split(/\s+/).filter(Boolean)
  if (toks.length > 1 && SUFFIX[toks[toks.length - 1]]) toks = toks.slice(0, -1)
  return { num, base: toks.join(' ') }
}

function looksLikeStreet(s) {
  const toks = lower(s).replace(/[.,]/g, ' ').split(/\s+/)
  return /\d/.test(s) || toks.some(t => SUFFIX[t])
}

// "street, City, ST 48227" -> { street, city, state, zip }
export function parseAddress(address) {
  const segs = clean(address).split(',').map(s => s.trim()).filter(s => s && !/^(usa|us|united states)$/i.test(s))
  const out = { street: '', city: '', state: '', zip: '' }
  if (!segs.length) return out
  const last = segs[segs.length - 1]
  const glued = last.match(/^(.+?)\s+([A-Za-z]{2})(?:\s+(\d{5})(?:-\d{4})?)?$/)
  if (segs.length >= 2 && glued && STATE_CODES.has(glued[2].toUpperCase()) && !/^\d/.test(glued[1])) {
    segs.splice(segs.length - 1, 1, glued[1], glued[2] + (glued[3] ? ' ' + glued[3] : ''))
  }
  const n = segs.length
  const tail = segs[n - 1]
  const st = tail.match(/^([A-Za-z]{2}|[A-Za-z]+(?: [A-Za-z]+ [A-Za-z]+|[A-Za-z]+ [A-Za-z]+|[A-Za-z]+))(?:\s+(\d{5})(?:-\d{4})?)?$/)
  const tailState = st ? stateCode(st[1]) : ''
  if (n === 1) {
    if (/^\d/.test(tail) || looksLikeStreet(tail)) out.street = tail
    else if (tailState) out.state = tailState
    else out.city = tail
    return out
  }
  if (tailState) {
    out.state = tailState
    out.zip = st[2] || ''
    if (n >= 3) { out.city = segs[n - 2]; out.street = segs.slice(0, n - 2).join(', ') }
    else if (/^\d/.test(segs[0]) || looksLikeStreet(segs[0])) out.street = segs[0]
    else out.city = segs[0]
    return out
  }
  if (/^\d{5}(-\d{4})?$/.test(tail)) {
    out.zip = tail.slice(0, 5)
    if (n >= 3) { out.city = segs[n - 2]; out.street = segs.slice(0, n - 2).join(', ') }
    else out.street = segs[0]
    return out
  }
  if (/^\d/.test(segs[0]) || looksLikeStreet(segs[0])) { out.street = segs.slice(0, n - 1).join(', '); out.city = tail }
  else out.city = tail
  return out
}

const titleCity = (c) => {
  const s = clean(c)
  return s && s === s.toUpperCase() && /[A-Z]/.test(s) ? s.toLowerCase().replace(/(^|[\s\-.'])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s
}

export function formatAddress({ street, city, state, zip }) {
  const st = [clean(state), clean(zip)].filter(Boolean).join(' ')
  return [clean(street), titleCity(city), st].filter(Boolean).join(', ')
}

export function completeness(p) {
  const k = streetKey(p.street)
  return (p.street ? 1 : 0) + (k.num ? 1 : 0) + (p.city ? 1 : 0) + (p.state ? 1 : 0)
}

const GENERIC = new Set(['the', 'and', 'of', 'at', 'lounge', 'club', 'bar', 'grill', 'restaurant', 'center', 'centre', 'hall',
  'community', 'cultural', 'event', 'events', 'ultra', 'nightclub', 'cafe', 'banquet', 'room', 'rooms', 'venue', 'llc', 'inc',
  'co', 'company', 'detroit', 'mi', 'michigan'])

export function nameTokens(name) {
  return lower(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter(Boolean)
}

export function sameVenueName(a, b) {
  const ta = nameTokens(a), tb = nameTokens(b)
  if (!ta.length || !tb.length) return false
  if (ta.join(' ') === tb.join(' ')) return true
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta]
  const longSet = new Set(long)
  if (!short.every(t => longSet.has(t))) return false
  const distinctive = short.filter(t => !GENERIC.has(t))
  if (!distinctive.length) return false
  return distinctive.length >= 2 || /\d/.test(distinctive[0]) || (short.length >= 2 && distinctive[0].length >= 4)
}

const sameStreet = (a, b) => {
  const ka = streetKey(a), kb = streetKey(b)
  if (!ka.base || !kb.base) return false
  if (ka.base === kb.base) return true
  return ka.base.startsWith(kb.base + ' ') || kb.base.startsWith(ka.base + ' ')
}

const cityEq = (a, b) => {
  const n = (c) => lower(c).replace(/\b(twp|township)\b\.?/g, '').replace(/[^a-z]/g, '')
  return !a || !b || n(a) === n(b)
}

function candidateParts(c) {
  const p = parseAddress(c.address)
  if (!p.city && c.city) p.city = clean(c.city)
  if (!p.state && c.state) p.state = stateCode(c.state) || clean(c.state)
  return p
}

export function completeVenueAddress(input, candidates = []) {
  const orig = clean(input?.venue_address)
  const p = parseAddress(orig)
  const flyerCity = clean(input?.city)
  const flyerState = stateCode(input?.state) || ''
  const venueName = clean(input?.venue)
  const result = (addr, source) => ({ venue_address: addr || null, changed: clean(addr) !== orig, source })

  if (p.street && p.city && p.state) return result(orig, 'kept')

  let city = p.city || flyerCity
  let state = p.state || flyerState
  if (city && !p.city && stateCode(city) && !state) { state = stateCode(city); city = '' }

  const pool = (candidates || []).filter(c => c && (clean(c.address) || clean(c.city)))
  const numOk = (a, b) => !a || !b || a === b
  const streetHit = (c) => {
    const cp = candidateParts(c)
    if (!p.street || !cp.street || !sameStreet(cp.street, p.street)) return false
    return numOk(streetKey(cp.street).num, streetKey(p.street).num)
  }
  const nameHit = (c) => !!venueName && (sameVenueName(venueName, c.name) || (c.aliases || []).some(a => sameVenueName(venueName, a)))
  const venueNameIsStreet = (c) => !!p.street && !!c.name && /^\d/.test(clean(c.name)) && sameStreet(c.name, p.street)
    && numOk(streetKey(c.name).num, streetKey(p.street).num)

  let matches
  if (p.street) {
    matches = pool.filter(c => streetHit(c) || venueNameIsStreet(c))
    // street printed without a number and no street record: fall back to the venue name
    if (!matches.length && !streetKey(p.street).num) matches = pool.filter(nameHit)
    // several places share this street (19960 and 15743 James Couzens): keep the ones with the same venue name
    if (matches.length && venueName && !streetKey(p.street).num) {
      const named = matches.filter(nameHit)
      if (named.length) matches = named
    }
  } else {
    matches = pool.filter(nameHit)
  }

  const known = matches.map(candidateParts).filter(k => k.street || k.city || k.state)
  let pick = null
  if (known.length) {
    const nums = new Set(known.map(k => streetKey(k.street).num).filter(Boolean))
    const bases = new Set(known.map(k => streetKey(k.street).base).filter(Boolean))
    const cityClash = city && known.some(k => k.city && !cityEq(k.city, city))
    const stateClash = state && known.some(k => k.state && stateCode(k.state) && stateCode(state) && stateCode(k.state) !== stateCode(state))
    // different street numbers, or streets that are not the same street, or cities that disagree: not reliable
    let streetsDisagree = false
    const bl = [...bases]
    for (let i = 0; i < bl.length; i++) for (let j = i + 1; j < bl.length; j++) if (!sameStreet(bl[i], bl[j])) streetsDisagree = true
    if (nums.size <= 1 && !streetsDisagree && !cityClash && !stateClash) {
      const score = (k) => completeness(k)
      pick = [...known].sort((a, b) => score(b) - score(a))[0]
    }
  }

  let street = p.street
  if (pick) {
    if (!street && pick.street) street = pick.street
    else if (street && pick.street && sameStreet(street, pick.street) && !streetKey(street).num && streetKey(pick.street).num) street = pick.street
    if (!city && pick.city) city = pick.city
    if (!state && pick.state) state = pick.state
  }

  if (!street) return result(orig, 'none')
  const next = formatAddress({ street, city, state, zip: p.zip })
  if (!next || next.toLowerCase() === orig.toLowerCase()) return result(orig, 'kept')
  const np = parseAddress(next)
  if (completeness(np) < completeness(p)) return result(orig, 'kept')
  // the street the flyer printed must survive
  if (p.street && np.street && !sameStreet(np.street, p.street)) return result(orig, 'kept')
  if (p.street && streetKey(p.street).num && streetKey(np.street).num && streetKey(p.street).num !== streetKey(np.street).num) return result(orig, 'kept')
  return result(next, pick ? 'known' : 'flyer')
}

const firstNumber = (s) => (clean(s).match(/^(\d+)/) || [])[1] || ''

export async function loadAddressCandidates(supabase, { venue, venue_address } = {}) {
  const out = []
  const name = clean(venue)
  const num = firstNumber(venue_address)
  const jobs = []
  const safe = (p, f) => Promise.resolve(p).then(f).catch(() => {})
  if (name || clean(venue_address)) {
    jobs.push(safe(supabase.rpc('match_entities', { p_venue: { name: name || null, address: clean(venue_address) || null }, p_people: [] }), ({ data }) => {
      for (const c of data?.venue?.candidates || []) out.push({ name: c.name, address: c.address, city: c.city, source: 'venue' })
    }))
  }
  if (num) {
    jobs.push(safe(supabase.from('venues').select('name,address,city,state,aliases').eq('street_number', num).limit(20), ({ data }) => {
      for (const v of data || []) out.push({ ...v, source: 'venue' })
    }))
    jobs.push(safe(supabase.from('events').select('venue,venue_address').ilike('venue_address', num + ' %').limit(60), ({ data }) => {
      for (const e of data || []) out.push({ name: e.venue, address: e.venue_address, source: 'event' })
    }))
  }
  if (name) {
    const tok = nameTokens(name).filter(t => !GENERIC.has(t) && !/[,.()]/.test(t)).sort((a, b) => b.length - a.length)[0]
    if (tok && /^[a-z0-9]+$/.test(tok)) {
      jobs.push(safe(supabase.from('venues').select('name,address,city,state,aliases').or('name.ilike.%' + tok + '%,alias_search.ilike.%' + tok + '%').limit(30), ({ data }) => {
        for (const v of data || []) out.push({ ...v, source: 'venue' })
      }))
      jobs.push(safe(supabase.from('events').select('venue,venue_address').ilike('venue', '%' + tok + '%').not('venue_address', 'is', null).limit(60), ({ data }) => {
        for (const e of data || []) out.push({ name: e.venue, address: e.venue_address, source: 'event' })
      }))
    }
  }
  await Promise.all(jobs)
  return out
}

export async function completeWithKnownVenues(supabase, input) {
  try {
    const p = parseAddress(input?.venue_address)
    if (p.street && p.city && p.state) return { venue_address: clean(input.venue_address) || null, changed: false, source: 'kept' }
    const candidates = supabase ? await loadAddressCandidates(supabase, input || {}) : []
    return completeVenueAddress(input, candidates)
  } catch {
    return completeVenueAddress(input, [])
  }
}
