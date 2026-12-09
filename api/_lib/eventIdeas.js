// Event generation, stage 2: find patterns in past events and turn them into concept events with Grok.
// Pure logic (no network, no secrets), shared by scripts/generate_event_ideas.mjs and any server route.
// Input `src` is the jsonb from admin_event_idea_source() (supabase/migrations/20261225000000_event_ideas.sql): visible, approved,
// non-memorial events of ANY age (lineup / venue / date history), plus flyer styles from the last 2 years only.

export const DEFAULT_MODEL = 'grok-4.3'
export const TZ = 'America/Detroit'
const DAY = 86400000
export const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const GENERIC_VENUE = /^(the venue|tba|tbd|unknown)$/i
export const HOST_CREW = 'High Energy Sound'
// generated dates are at least this many days out (time to book, design and promote); a date the admin gives is exempt
export const LEAD_DAYS = 14
const PERFORMER_TYPES = new Set(['dj', 'artist', 'sound_system', 'host', 'singer', 'mc', 'live_band', 'rapper'])

// ---- dates ----
// event_date-only rows are stored as 00:00 UTC (that calendar day); real start times are converted to Detroit time.
export function localDate(when) {
  if (!when) return null
  const s = String(when)
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) || /T00:00:00(\.0+)?(\+00:00|Z)$/.test(s) || / 00:00:00(\+00)?$/.test(s)) return s.slice(0, 10)
  const d = new Date(s.replace(' ', 'T'))
  if (!Number.isFinite(d.getTime())) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}
export const ymdToMs = (ymd) => Date.parse(ymd + 'T12:00:00Z')
export const msToYmd = (ms) => new Date(ms).toISOString().slice(0, 10)
export const dowOf = (ymd) => new Date(ymdToMs(ymd)).getUTCDay()
export const addDays = (ymd, n) => msToYmd(ymdToMs(ymd) + n * DAY)
const mode = (arr) => { const c = new Map(); for (const x of arr) if (x != null) c.set(x, (c.get(x) || 0) + 1); let b = null, bn = 0; for (const [k, n] of c) if (n > bn) { b = k; bn = n } return b }
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
const top = (counter, n) => [...counter.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n)

// nth weekday of a month (n = -1: last)
function nthDow(y, m, dow, n) {
  if (n > 0) { const first = new Date(Date.UTC(y, m - 1, 1, 12)); const d = 1 + ((dow - first.getUTCDay() + 7) % 7) + (n - 1) * 7; return msToYmd(Date.UTC(y, m - 1, d, 12)) }
  const last = new Date(Date.UTC(y, m, 0, 12)); const d = last.getUTCDate() - ((last.getUTCDay() - dow + 7) % 7); return msToYmd(Date.UTC(y, m - 1, d, 12))
}
const fixed = (m, d) => (y) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

// Holidays and party seasons that show up on these flyers. `re` matches past event titles; `date(y)` is the day it falls on.
export const SEASONS = [
  { key: 'christmas', label: 'Christmas', re: /christmas|xmas|holiday bash|ugly sweater|jingle/i, date: fixed(12, 25) },
  { key: 'new_years_eve', label: "New Year's Eve", re: /new year'?s eve|\bnye\b/i, date: fixed(12, 31) },
  { key: 'new_year', label: 'New Year', re: /new year(?!'?s eve)/i, date: fixed(1, 1) },
  { key: 'mlk', label: 'MLK weekend', re: /\bmlk\b|martin luther king/i, date: (y) => nthDow(y, 1, 1, 3) },
  { key: 'valentines', label: "Valentine's Day", re: /valentine|red\s*(&|and)\s*black|lover'?s/i, date: fixed(2, 14) },
  { key: 'reggae_month', label: 'Reggae Month / Bob Marley Day', re: /reggae month|bob marley|marley/i, date: fixed(2, 6) },
  { key: 'mothers_day', label: "Mother's Day", re: /mother'?s|mothers in/i, date: (y) => nthDow(y, 5, 0, 2) },
  { key: 'memorial_day', label: 'Memorial Day weekend', re: /memorial day/i, date: (y) => nthDow(y, 5, 1, -1) },
  { key: 'juneteenth', label: 'Juneteenth', re: /juneteenth/i, date: fixed(6, 19) },
  { key: 'fathers_day', label: "Father's Day", re: /father'?s/i, date: (y) => nthDow(y, 6, 0, 3) },
  { key: 'july_4', label: 'Fourth of July', re: /4th of july|fourth of july|july 4/i, date: fixed(7, 4) },
  { key: 'jamaica_independence', label: 'Jamaica Independence', re: /jamaica\w*\s+independence|independence.*jamaica|jamaica independence/i, date: fixed(8, 6) },
  { key: 'ghana_independence', label: 'Ghana Independence', re: /ghana\w*\s+independence|independence.*ghana/i, date: fixed(3, 6) },
  { key: 'labor_day', label: 'Labor Day weekend', re: /labor day/i, date: (y) => nthDow(y, 9, 1, 1) },
  { key: 'halloween', label: 'Halloween', re: /halloween|freaky|costume|spooky/i, date: fixed(10, 31) },
  { key: 'thanksgiving', label: 'Thanksgiving eve', re: /thanksgiving|black wednesday/i, date: (y) => addDays(nthDow(y, 11, 4, 4), -1) },
  { key: 'white_party', label: 'All-white party (summer)', re: /all white|white party|white affair/i, date: (y) => nthDow(y, 7, 6, 3) },
  // zodiac birthday bashes: the season starts on the date given
  { key: 'capricorn', label: 'Capricorn season', re: /capricorn/i, date: fixed(12, 22), zodiac: true },
  { key: 'aquarius', label: 'Aquarius season', re: /aquarius/i, date: fixed(1, 20), zodiac: true },
  { key: 'pisces', label: 'Pisces season', re: /pisces/i, date: fixed(2, 19), zodiac: true },
  { key: 'aries', label: 'Aries season', re: /\baries\b/i, date: fixed(3, 21), zodiac: true },
  { key: 'taurus', label: 'Taurus season', re: /taurus/i, date: fixed(4, 20), zodiac: true },
  { key: 'gemini', label: 'Gemini season', re: /gemini/i, date: fixed(5, 21), zodiac: true },
  { key: 'cancer', label: 'Cancer season', re: /\bcancer\b/i, date: fixed(6, 21), zodiac: true },
  { key: 'leo', label: 'Leo season', re: /\bleo\b/i, date: fixed(7, 23), zodiac: true },
  { key: 'virgo', label: 'Virgo season', re: /virgo/i, date: fixed(8, 23), zodiac: true },
  { key: 'libra', label: 'Libra season', re: /libra/i, date: fixed(9, 23), zodiac: true },
  { key: 'scorpio', label: 'Scorpio season', re: /scorpio/i, date: fixed(10, 23), zodiac: true },
  { key: 'sagittarius', label: 'Sagittarius season', re: /sagittarius/i, date: fixed(11, 22), zodiac: true },
]

// Next occurrence of a season on or after `today` (within `horizon` days), or null.
export function nextSeasonDate(season, today, horizon = 90) {
  const y = Number(today.slice(0, 4))
  for (const yy of [y, y + 1]) {
    const d = season.date(yy)
    const diff = (ymdToMs(d) - ymdToMs(today)) / DAY
    if (diff >= 0 && diff <= horizon) return d
  }
  return null
}

// Words that change between editions of the same night; removed to group titles into one "franchise".
const EDITION_WORDS = new Set(('the a an and of in at on to for with x vs edition annual official presents present presented by night nights party bash ' +
  'birthday celebration celebrating takeover takeova kickoff kick off special vol volume part year years anniversary aniniversary new eve ' +
  'january february march april may june july august september october november december christmas xmas holiday halloween nye freaky valentine valentines labor day memorial independence summer winter spring fall thanksgiving').split(' '))
export function titleKey(title) {
  const words = String(title || '').toLowerCase().replace(/&/g, ' ').replace(/\+/g, ' plus ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .filter(w => w && !EDITION_WORDS.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w) && w.length > 1)
  return words.slice(0, 3).join(' ')
}

// placeholder people created by the importer ("Unnamed entertainer 1a2b3c4d") are never pitched
export const usableName = (n) => !!n && !/^unnamed\b|^unknown\b|^tba\b|^tbd\b/i.test(String(n).trim())

// ---- title matching ----
export function titleTokens(title) {
  const words = String(title || '').toLowerCase().replace(/&/g, ' ').replace(/\+/g, ' plus ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .filter(w => w && !EDITION_WORDS.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w) && w.length > 1 && !/^20\d\d$/.test(w))
  return new Set(words)
}
const overlaps = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n }
// similar = same words, or the smaller title's words are (almost) all in the other, or Jaccard >= 0.6
export function titlesSimilar(a, b) {
  const A = a instanceof Set ? a : titleTokens(a), B = b instanceof Set ? b : titleTokens(b)
  if (!A.size || !B.size) return false
  if (Math.min(A.size, B.size) === 1) {   // a one-word title ("Saturday") only counts when the other title is one word too
    if (Math.max(A.size, B.size) > 1) return false
    return overlaps(A, B) === 1
  }
  const o = overlaps(A, B), small = Math.min(A.size, B.size)
  if (o === small) return true
  if (small >= 3 && o >= small - 1 && o / small >= 0.66) return true
  return o / (A.size + B.size - o) >= 0.6
}

// recurring brands run by another promoter: a title family (2+ editions) whose promoter credits name someone else and never High Energy Sound
const NEUTRAL_PROMOTER = /^(unnamed\b|eventbrite\b)/i
export function otherPromoterBrands(events, people, performers) {
  const hesIds = new Set([...people.values()].filter(p => /high\s*energy/i.test(p.name || '')).map(p => p.id))
  const fams = new Map()
  for (const e of events) { const k = titleKey(e.title); if (!k) continue; const a = fams.get(k) || []; a.push(e); fams.set(k, a) }
  // merge families where one key starts with another ("jerk jollof" + "jerk jollof detroit")
  const keys = [...fams.keys()].sort((a, b) => a.length - b.length)
  for (const k of keys) {
    if (!fams.has(k) || k.split(' ').length < 2) continue   // a one-word key ("afrobeats", "reggae") is a genre, not a brand
    for (const k2 of [...fams.keys()]) if (k2 !== k && k2.startsWith(k + ' ')) { fams.get(k).push(...fams.get(k2)); fams.delete(k2) }
  }
  const out = []
  for (const [k, list] of fams) {
    if (list.length < 2) continue
    const credits = new Map(); let withPromoter = 0, hesPromoter = 0
    for (const e of list) {
      const P = [...new Set((e.promoters || []).filter(n => n && !NEUTRAL_PROMOTER.test(n)))]
      if (!P.length) continue
      withPromoter++
      if (P.some(n => /high\s*energy/i.test(n))) hesPromoter++
      for (const n of P) { const key = n.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/entertainment$/, 'ent'); credits.set(key, { name: n, n: (credits.get(key)?.n || 0) + 1 }) }
    }
    if (!withPromoter || hesPromoter) continue
    const hesLineup = list.filter(e => (performers.get(e.id) || []).some(id => hesIds.has(id))).length
    const topPromoter = [...credits.values()].sort((a, b) => b.n - a.n)[0]
    out.push({ family: k, editions: list.length, promoter: topPromoter?.name || null, hes_in_lineup: hesLineup })
  }
  return out
}

// ---- patterns ----
export function computePatterns(src, { today = localDate(new Date().toISOString()), horizon = 90 } = {}) {
  const people = new Map((src.people || []).map(p => [p.id, p]))
  const venues = new Map((src.venues || []).map(v => [v.id, v]))
  const styles = new Map((src.styles || []).map(s => [s.event_id, s]))
  const events = (src.events || []).map(e => ({ ...e, date: localDate(e.when) })).filter(e => e.date)
  const byId = new Map(events.map(e => [e.id, e]))
  const performers = new Map()   // event_id -> [person_id]
  for (const l of src.lineups || []) {
    if (!byId.has(l.event_id)) continue
    const p = people.get(l.person_id)
    if (!p || !PERFORMER_TYPES.has(p.type || 'artist') || !usableName(p.name)) continue
    const a = performers.get(l.event_id) || []
    if (!a.includes(l.person_id)) a.push(l.person_id)
    performers.set(l.event_id, a)
  }
  const pastOnly = events.filter(e => e.date < today)

  // (a) who shares a lineup
  const pair = new Map(), personN = new Map()
  for (const e of pastOnly) {
    const ids = [...(performers.get(e.id) || [])].sort()
    for (const id of ids) personN.set(id, (personN.get(id) || 0) + 1)
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const k = ids[i] + '|' + ids[j]
      const r = pair.get(k) || { a: ids[i], b: ids[j], shared: 0, venues: new Map(), last: '' , events: [] }
      r.shared++; r.events.push(e.id); if (e.date > r.last) r.last = e.date
      if (e.venue_id) r.venues.set(e.venue_id, (r.venues.get(e.venue_id) || 0) + 1)
      pair.set(k, r)
    }
  }
  const pairs = [...pair.values()].filter(r => r.shared >= 2).sort((x, y) => y.shared - x.shared || y.last.localeCompare(x.last)).slice(0, 30)
    .map(r => ({ key: `pair:${r.a.slice(0, 8)}-${r.b.slice(0, 8)}`, a: { id: r.a, name: people.get(r.a)?.name }, b: { id: r.b, name: people.get(r.b)?.name },
      shared: r.shared, last: r.last, top_venues: top(r.venues, 3).map(([id, n]) => ({ id, name: venues.get(id)?.name, n })) }))

  // (b) venue fit
  const vf = new Map()
  for (const e of pastOnly) {
    if (!e.venue_id || !venues.has(e.venue_id)) continue
    const r = vf.get(e.venue_id) || { n: 0, last: '', dows: new Map(), cats: new Map(), themes: new Map(), people: new Map(), styled: [], months: new Set() }
    r.n++; r.months.add(Number(e.date.slice(5, 7))); if (e.date > r.last) r.last = e.date
    const d = DOW[dowOf(e.date)]; r.dows.set(d, (r.dows.get(d) || 0) + 1)
    if (e.category) r.cats.set(e.category, (r.cats.get(e.category) || 0) + 1)
    const st = styles.get(e.id)
    if (st) { r.styled.push(e.id); for (const t of st.themes || []) r.themes.set(t, (r.themes.get(t) || 0) + 1) }
    for (const p of performers.get(e.id) || []) r.people.set(p, (r.people.get(p) || 0) + 1)
    vf.set(e.venue_id, r)
  }
  const venueMonths = Object.fromEntries([...vf.entries()].map(([id, r]) => [id, [...r.months].sort((a, b) => a - b)]))
  const venueCounts = Object.fromEntries([...vf.entries()].map(([id, r]) => [id, r.n]))
  const venueDays = Object.fromEntries([...vf.entries()].map(([id, r]) => [id, [...r.dows.keys()]]))
  const venueFit = [...vf.entries()].filter(([, r]) => r.n >= 3).sort((x, y) => y[1].n - x[1].n).slice(0, 15).map(([id, r]) => ({
    key: `venue:${id.slice(0, 8)}`, venue: { id, name: venues.get(id)?.name, city: venues.get(id)?.city }, events: r.n, last: r.last,
    days: top(r.dows, 3).map(([d, n]) => ({ day: d, n })), months_hosted: [...r.months].sort((a, b) => a - b), categories: top(r.cats, 3).map(([c, n]) => ({ category: c, n })),
    themes: top(r.themes, 6).map(([t, n]) => ({ theme: t, n })), regulars: top(r.people, 5).map(([pid, n]) => ({ id: pid, name: people.get(pid)?.name, n })) }))

  const otherBrands = otherPromoterBrands(events, people, performers)

  // (c) recurring nights / franchises that are due again
  const groups = new Map()
  for (const e of events) {
    const k = e.series ? 'series:' + e.series : 'title:' + titleKey(e.title)
    if (k === 'title:') continue
    const g = groups.get(k) || []; g.push(e); groups.set(k, g)
  }
  const recurring = []
  for (const [k, list0] of groups) {
    const list = [...new Map(list0.map(e => [e.date, e])).values()].sort((a, b) => a.date.localeCompare(b.date))
    if (list.length < 2) continue
    const gaps = []; for (let i = 1; i < list.length; i++) gaps.push((ymdToMs(list[i].date) - ymdToMs(list[i - 1].date)) / DAY)
    const g = median(gaps)
    if (!g || g < 5) continue
    const cadence = g <= 10 ? 'weekly' : g <= 20 ? 'every two weeks' : g <= 45 ? 'monthly' : g <= 120 ? 'every few months' : g <= 250 ? 'twice a year' : 'yearly'
    const step = cadence === 'yearly' ? 365 : g
    const last = list[list.length - 1]
    const upcoming = list.find(e => e.date >= today)
    if (upcoming) continue // already has a future date on the site
    let due = last.date
    const dw = mode(list.map(e => dowOf(e.date)))
    let guard = 0
    while (due < today && guard++ < 400) due = cadence === 'yearly' ? `${Number(due.slice(0, 4)) + 1}${due.slice(4)}` : addDays(due, step)
    if (cadence !== 'yearly') { while (dowOf(due) !== dw) due = addDays(due, 1) } else { const d0 = dowOf(due); due = addDays(due, ((dw - d0 + 7) % 7 + 3) % 7 - 3) } // nearest same weekday
    if (due < today) due = addDays(due, 7)
    const diff = (ymdToMs(due) - ymdToMs(today)) / DAY
    if (diff > horizon) continue
    const lapsedYears = (ymdToMs(today) - ymdToMs(last.date)) / DAY / 365
    if (cadence !== 'yearly' && lapsedYears > 2) continue // a weekly night that stopped years ago is not "due"
    const vId = mode(list.map(e => e.venue_id).filter(Boolean))
    const regs = new Map(); for (const e of list) for (const p of performers.get(e.id) || []) regs.set(p, (regs.get(p) || 0) + 1)
    recurring.push({ key: `recurring:${k.slice(0, 40)}`, franchise: titleKey(last.title), name: last.title, editions: list.length, cadence, median_gap_days: Math.round(g),
      first: list[0].date, last: last.date, usual_day: DOW[dw], next_due: due, venue: vId ? { id: vId, name: venues.get(vId)?.name } : null,
      regulars: top(regs, 5).map(([pid, n]) => ({ id: pid, name: people.get(pid)?.name, n })), past_titles: [...new Set(list.slice(-4).map(e => e.title))] })
  }
  const brandFams = new Set(otherBrands.map(b => b.family))
  for (const r of recurring) if (brandFams.has(r.franchise)) r.other_promoter_brand = otherBrands.find(b => b.family === r.franchise).promoter
  recurring.sort((a, b) => b.editions - a.editions || a.next_due.localeCompare(b.next_due))

  // (d) seasons and holidays coming up, with how they were celebrated before
  const seasonal = []
  for (const s of SEASONS) {
    const next = nextSeasonDate(s, today, horizon)
    if (!next) continue
    const past = pastOnly.filter(e => s.re.test(e.title))
    if (!past.length && !['christmas', 'new_years_eve', 'valentines'].includes(s.key)) continue
    const vs = new Map(), ps = new Map(), years = new Set()
    for (const e of past) { if (e.venue_id) vs.set(e.venue_id, (vs.get(e.venue_id) || 0) + 1); for (const p of performers.get(e.id) || []) ps.set(p, (ps.get(p) || 0) + 1); years.add(e.date.slice(0, 4)) }
    seasonal.push({ key: `season:${s.key}`, season: s.label, next_date: next, past_events: past.length, years: [...years].sort(),
      past_titles: [...new Set(past.slice(-5).map(e => e.title))], venues: top(vs, 3).map(([id, n]) => ({ id, name: venues.get(id)?.name, n })),
      regulars: top(ps, 5).map(([pid, n]) => ({ id: pid, name: people.get(pid)?.name, n })) })
  }

  // style references: recent described flyers, with theme / venue / designer to pick from
  const styleRefs = [...styles.values()].filter(s => byId.has(s.event_id)).map(s => {
    const e = byId.get(s.event_id)
    return { event_id: s.event_id, title: e.title, date: e.date, venue_id: e.venue_id, themes: s.themes || [], designer: s.designer || null, layout: s.layout }
  })
  const pastTitles = events.map(e => ({ title: e.title, date: e.date, tokens: [...titleTokens(e.title)], franchise: titleKey(e.title) }))
  const personTotals = top(personN, 25).map(([id, n]) => ({ id, name: people.get(id)?.name, type: people.get(id)?.type, events: n }))
  return { today, horizon, counts: { events: events.length, past: pastOnly.length, lineups: (src.lineups || []).length, styles: styleRefs.length },
    pairs, venueFit, recurring: recurring.slice(0, 20), seasonal, personTotals, styleRefs, venueMonths, venueDays, venueCounts, otherBrands, pastTitles }
}

// ---- Grok ----
export const IDEA_JSON_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['concepts'],
  properties: { concepts: { type: 'array', items: { type: 'object', additionalProperties: false,
    required: ['title', 'idea_date', 'venue_id', 'lineup', 'themes', 'vibe', 'style_refs', 'why', 'pattern_source', 'pattern_keys'],
    properties: {
      title: { type: 'string' }, idea_date: { type: 'string' }, venue_id: { type: 'string' },
      lineup: { type: 'array', items: { type: 'string' } }, themes: { type: 'array', items: { type: 'string' } }, vibe: { type: 'array', items: { type: 'string' } },
      style_refs: { type: 'array', items: { type: 'string' } }, why: { type: 'string' },
      pattern_source: { type: 'string', enum: ['lineup_pair', 'venue_fit', 'recurring', 'seasonal', 'mixed'] },
      pattern_keys: { type: 'array', items: { type: 'string' } },
    } } } },
}

// Compact the patterns for the prompt (ids kept; Grok must copy them, never invent).
export function promptPayload(p) {
  return {
    today: p.today, horizon_days: p.horizon,
    lineup_pairs: p.pairs.slice(0, 20), venue_fit: p.venueFit.slice(0, 12), recurring_due: p.recurring.filter(r => !r.other_promoter_brand).slice(0, 12), seasons_coming_up: p.seasonal,
    busiest_performers: p.personTotals.slice(0, 20),
    style_refs: p.styleRefs.map(s => ({ id: s.event_id, t: s.title, v: s.venue_id, th: s.themes.slice(0, 4), d: s.designer || undefined })),
    other_promoter_brands: (p.otherBrands || []).map(b => ({ name: b.family, promoter: b.promoter })),
    recent_events: (p.pastTitles || []).filter(t => t.date <= p.today && t.date >= addDays(p.today, -30)).map(t => ({ t: t.title, d: t.date })),
    past_event_titles: [...new Set((p.pastTitles || []).map(t => t.title))],
  }
}
// recurring_due entries of other promoters' brands are not offered


// `avoid` (follow-up calls): concepts already accepted and people already used up, so Grok fills the gaps instead of repeating itself.
export function buildIdeaRequest(patterns, { count = 12, model = DEFAULT_MODEL, avoid = null, leadDays = 0 } = {}) {
  const earliest = addDays(patterns.today, Math.max(1, leadDays))
  const avoidText = avoid ? `\nALREADY ACCEPTED (do not repeat these titles, dates at the same venue, or nights): ${JSON.stringify(avoid.accepted || [])}
DO NOT USE these people (already in 3 concepts): ${JSON.stringify(avoid.usedUp || [])}
Lineups still available (real pairs that fit the caps; build concepts around these): ${JSON.stringify(avoid.openPairs || [])}
Rejected last time, and why (fix these): ${JSON.stringify((avoid.rejected || []).slice(0, 15))}\n` : ''
  const prompt = `You are the booking and marketing brain of High Energy Sound, a Detroit DJ crew and promoter (Caribbean, dancehall, afrobeats, reggae, R&B and hip hop nights).
From the PATTERNS below (computed from the real event history) pitch ${count} concrete CONCEPT EVENTS for the coming ${patterns.horizon} days (today is ${patterns.today}).

Rules:
- Use ONLY ids that appear in the PATTERNS: venue_id from a venue in the data, lineup = 2 to 5 person ids from the data, style_refs = 3 to 5 ids from style_refs. Never invent a person, venue, flyer or id.
- idea_date: a real upcoming date (YYYY-MM-DD) on or after ${earliest}${leadDays ? ` (at least ${leadDays} days out, to leave time to book and promote)` : ''} and within the horizon, on a sensible night (match the venue's usual days, the series' usual day, or the holiday).
- Pick style_refs whose themes, venue or designer match the concept (3 to 5 of them).
- why: 1-2 plain sentences that cite the real counts from the patterns (e.g. "DJ A and DJ B have shared 6 lineups, 4 of them at Venue X"). Do not state any number that is not in the patterns. If you say "M at Venue", Venue must be the concept's own venue.
- pattern_source: the main pattern used; pattern_keys: the "key" values of the patterns you used.
- Mix the pattern types (lineup pairs, venue fit, recurring nights due again, seasons / holidays / zodiac birthday seasons). Avoid two concepts on the same date at the same venue.
- The night of the week must be one the venue already uses (venue_fit days) unless the date is the holiday itself. A venue whose months_hosted are all April-October (patio, boat, park) is not for November-March.
- A year in the title must be the event's year (or the coming year for a New Year's Eve party).
- A holiday word in the title (Christmas, NYE, New Year, Valentine, Halloween, Labor Day ...) only on or just before that holiday.
- FRESH TITLES: invent a new working title. Do not reuse or lightly reword a past event title (past_event_titles lists them), and do not pitch a night that already ran in the last 30 days (recent_events). A recurring night may inspire the concept, but give it a new name.
- Do NOT use recurring brands run by other promoters (other_promoter_brands): no titles built on them.
- High Energy Sound (the host crew) is OPTIONAL in a lineup: include it in about a third to a half of the concepts, never in more than 3. Also vary the DJs: no person in more than 3 concepts, every concept must have a DIFFERENT set of lineup people, and use different pairs across the concepts (use pairs listed in lineup_pairs, including pairs without High Energy Sound).
- Every why must contain at least one real count written as a number from the patterns (e.g. "shared 6 lineups"), and may only talk about the people in this concept's lineup and this concept's venue.
- title: a catchy working title in the house style (short, flyer-ready). themes: 2-4 lowercase tags; vibe: 2-3 lowercase words.

${avoidText}
PATTERNS (JSON):
${JSON.stringify(promptPayload(patterns))}`
  return { model, temperature: 0.7, max_tokens: 8000,
    response_format: { type: 'json_schema', json_schema: { name: 'event_concepts', strict: true, schema: IDEA_JSON_SCHEMA } },
    messages: [{ role: 'user', content: prompt }] }
}

export function parseConcepts(resp) {
  let content = typeof resp === 'string' ? resp : resp?.choices?.[0]?.message?.content
  if (Array.isArray(content)) content = content.map(p => p?.text || '').join('')
  if (typeof content !== 'string') return []
  const m = /\{[\s\S]*\}/.exec(content.replace(/```(json)?/gi, ''))
  if (!m) return []
  try { const o = JSON.parse(m[0]); return Array.isArray(o?.concepts) ? o.concepts : [] } catch { return [] }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const tags = (a, n) => [...new Set((Array.isArray(a) ? a : []).map(t => clean(t, 40).toLowerCase()).filter(Boolean))].slice(0, n)

// Numbers stated in `why` that do not appear anywhere in the cited patterns (dates and years ignored).
export function unsupportedNumbers(why, cited) {
  const known = new Set(JSON.stringify(cited).match(/\d+/g) || [])
  const nums = String(why).replace(/\d{4}-\d{2}-\d{2}/g, ' ').match(/\b\d+\b/g) || []
  return nums.filter(n => !known.has(n) && !(n.length === 4 && n.startsWith('20')))
}

// Check every "A and B have shared N lineups[, M (of them) at Venue]" claim in a why against the real history.
// -> list of problems ('' when every claim is right). Names are matched case-insensitively to people / venues in src.
export function checkPairClaims(why, src, today) {
  const byName = new Map((src.people || []).map(p => [String(p.name).toLowerCase().trim(), p.id]))
  const vByName = new Map((src.venues || []).map(v => [String(v.name).toLowerCase().trim(), v.id]))
  const lin = new Map(); for (const l of src.lineups || []) { if (!lin.has(l.event_id)) lin.set(l.event_id, new Set()); lin.get(l.event_id).add(l.person_id) }
  const past = (src.events || []).map(e => ({ id: e.id, venue_id: e.venue_id, date: localDate(e.when) })).filter(e => e.date && e.date < today)
  const problems = []
  for (const m of String(why).matchAll(/([A-Z0-9][\w .&'-]+?) and ([A-Z0-9][\w .&'-]+?) (?:have |has )?(?:shared|played) (\d+) (?:lineups|events|nights|times)(?:,? (\d+)(?: of them)? at ([^;.,]+))?/g)) {
    const a = byName.get(m[1].trim().toLowerCase()), b = byName.get(m[2].trim().toLowerCase())
    if (!a || !b) { problems.push(`unknown names in "${m[0]}"`); continue }
    const shared = past.filter(e => lin.get(e.id)?.has(a) && lin.get(e.id)?.has(b))
    if (shared.length !== Number(m[3])) problems.push(`"${m[0]}": really ${shared.length}`)
    if (m[5]) {
      const vn = m[5].trim().replace(/\s+(but|and also|and|though)\b.*$/i, '').trim()
      const v = vByName.get(vn.toLowerCase())
      const at = v ? shared.filter(e => e.venue_id === v).length : null
      if (at === null) problems.push(`unknown venue "${vn}" in "${m[0]}"`)
      else if (at !== Number(m[4])) problems.push(`"${m[0]}": really ${at} at ${vn}`)
      // extra "but also K at Other Venue" clauses
      for (const x of m[5].matchAll(/(?:but\s+also|and\s+also|but|and)\s+(\d+)\s+(?:of them\s+)?at\s+([^;.,]+)/gi)) {
        const v2 = vByName.get(x[2].trim().toLowerCase())
        const at2 = v2 ? shared.filter(e => e.venue_id === v2).length : null
        if (at2 === null) problems.push(`unknown venue "${x[2].trim()}" in "${m[0]}"`)
        else if (at2 !== Number(x[1])) problems.push(`"${m[1].trim()} and ${m[2].trim()} shared ... ${x[1]} at ${x[2].trim()}": really ${at2}`)
      }
    }
  }
  return problems
}

// A factual "why" built from the real history: shared lineups of the lineup's pairs (and at the concept's venue), or the person's events at the venue.
export function factualWhy(lineup, venue_id, src, today) {
  const people = new Map((src.people || []).map(p => [p.id, p]))
  const vname = (src.venues || []).find(v => v.id === venue_id)?.name
  const lin = new Map(); for (const l of src.lineups || []) { if (!lin.has(l.event_id)) lin.set(l.event_id, new Set()); lin.get(l.event_id).add(l.person_id) }
  const past = (src.events || []).map(e => ({ id: e.id, venue_id: e.venue_id, date: localDate(e.when) })).filter(e => e.date && e.date < today)
  const pairs = []
  for (let i = 0; i < lineup.length; i++) for (let j = i + 1; j < lineup.length; j++) {
    const a = lineup[i], b = lineup[j]
    const sh = past.filter(e => lin.get(e.id)?.has(a) && lin.get(e.id)?.has(b))
    if (!sh.length) continue
    const at = venue_id ? sh.filter(e => e.venue_id === venue_id).length : 0
    pairs.push({ a, b, n: sh.length, at })
  }
  pairs.sort((x, y) => y.n - x.n || y.at - x.at)
  const nm = id => people.get(id)?.name
  const parts = pairs.slice(0, 2).map(p => `${nm(p.a)} and ${nm(p.b)} have shared ${p.n} lineup${p.n === 1 ? '' : 's'}${p.at ? `, ${p.at} of them at ${vname}` : ''}`)
  if (parts.length) return parts.join('. ') + '.'
  const solo = lineup.map(id => { const ev = past.filter(e => lin.get(e.id)?.has(id)); return { id, n: ev.length, at: venue_id ? ev.filter(e => e.venue_id === venue_id).length : 0 } })
    .filter(x => x.at > 0).sort((x, y) => y.at - x.at)
  if (solo.length && vname) return solo.slice(0, 2).map(x => `${nm(x.id)} has played ${x.at} event${x.at === 1 ? '' : 's'} at ${vname}`).join('; ') + '.'
  return null
}

// Validate Grok's concepts against the real data. Unknown ids are dropped; a concept without a valid venue, at least 2 real people,
// a date in the window or a why is rejected. Style refs are topped up from matching described flyers when fewer than 3 survive.
//
// Options
//   count / maxUses   batch size and the per-person cap (High Energy Sound included; HES also at most half a batch)
//   caps              false for a single seeded idea: no per-person / repeated-lineup caps
//   leadDays          generated dates must be at least this many days out (LEAD_DAYS = 14); a date the admin gave is exempt
//   repairWhy         a why with a wrong or missing count is replaced by factualWhy() instead of rejecting the concept
//   avoidTitles       titles of ideas already on the board (new / saved): a concept may not reuse them
// Per concept, `c._lock` (from a seed, see normalizeSeed) holds the fields the admin gave. They are copied over Grok's values and
// always respected: a soft rule they break (unusual night for the venue, reused title, holiday word on another date, ...) becomes a
// warning on the idea instead of a rejection. Hard rules (real ids, date not in the past) still apply.
export function validateConcepts(concepts, src, patterns, { count = 12, maxUses = 3, caps = true, leadDays = 0, repairWhy = false, avoidTitles = [] } = {}) {
  const people = new Map((src.people || []).filter(p => usableName(p.name)).map(p => [p.id, p]))
  const venues = new Map((src.venues || []).map(v => [v.id, v]))
  const venueByName = new Map((src.venues || []).map(v => [String(v.name).toLowerCase().trim(), v.id]))
  const styleIds = new Set(patterns.styleRefs.map(s => s.event_id))
  const pastTitles = patterns.pastTitles || []
  const brands = patterns.otherBrands || []
  const hesIds = new Set([...people.values()].filter(x => /high\s*energy/i.test(x.name || '')).map(x => x.id))
  const hesMax = Math.max(1, Math.floor(count / 2))
  let hesCount = 0
  const allPatterns = [...patterns.pairs, ...patterns.venueFit, ...patterns.recurring, ...patterns.seasonal]
  const byKey = new Map(allPatterns.map(x => [x.key, x]))
  const end = addDays(patterns.today, patterns.horizon)
  const tomorrow = addDays(patterns.today, 1)
  const leadMin = addDays(patterns.today, Math.max(1, leadDays))
  const accepted = [], rejected = [], seen = new Set(), uses = new Map(), lineupsUsed = new Set(), acceptedTitles = []
  const boardTitles = (avoidTitles || []).filter(Boolean)
  for (const c of Array.isArray(concepts) ? concepts : []) {
    const lk = c?._lock || null
    const problems = [], warnings = []
    // a soft rule broken because of a field the admin gave is a warning; otherwise the concept is rejected
    const soft = (msg, byAdmin) => (byAdmin ? warnings : problems).push(msg)
    const dateLocked = !!(lk && (lk.date || lk.date_from || lk.date_to || lk.weekday != null))
    let noCount = false
    const title = clean(lk?.title || c?.title, 140)
    let date = lk?.date || (/^\d{4}-\d{2}-\d{2}$/.test(c?.idea_date || '') ? c.idea_date : null)
    if (!title) problems.push('no title')
    if (lk?.date) {
      if (date <= patterns.today) problems.push(`date ${date} is not in the future`)
    } else {
      let lo = leadMin, hi = end
      if (lk?.date_from || lk?.date_to) {
        const f = lk.date_from || tomorrow, t = lk.date_to || addDays(f, 60)
        hi = t; lo = f > leadMin ? f : (t >= leadMin ? leadMin : (f > tomorrow ? f : tomorrow))
      }
      if (!date || date < lo || date > hi) problems.push(`date ${c?.idea_date} outside ${lo}..${hi}${lo === leadMin && leadDays ? ` (at least ${leadDays} days out)` : ''}`)
      if (date && lk?.weekday != null && dowOf(date) !== lk.weekday) problems.push(`date ${date} is not a ${DOW[lk.weekday]}`)
    }
    const venue_id = lk?.venue_id || (UUID.test(c?.venue_id || '') && venues.has(c.venue_id) ? c.venue_id : null)
    if (!venue_id || !venues.has(venue_id)) problems.push(`unknown venue ${c?.venue_id}`)
    const lineupIn = [...(lk?.people || []), ...(Array.isArray(c?.lineup) ? c.lineup : [])]
    const lineup = [...new Set(lineupIn.filter(id => UUID.test(id) && people.has(id)))].slice(0, 6)
    const droppedPeople = lineupIn.filter(id => !lineup.includes(id))
    if (lineup.length < (lk?.people?.length ? 1 : 2)) problems.push(lk?.people?.length ? 'no real people' : 'fewer than 2 real people')
    if (lk?.people?.some(id => !lineup.includes(id))) problems.push('a person the admin picked is missing')
    const why = clean(c?.why, 600)
    const whyProblems = []
    if (!why) problems.push('no why')
    else {
      whyProblems.push(...checkPairClaims(why, src, patterns.today))
      let wy = why.replace(/\d{4}-\d{2}-\d{2}/g, ' ')
      const strip = [...venueByName.keys(), ...[...people.values()].map(x => String(x.name).toLowerCase())].filter(n => /\d/.test(n)).sort((a, b) => b.length - a.length)
      for (const n of strip) wy = wy.toLowerCase().split(n).join(' ')
      noCount = !/\d/.test(wy)
      // people named in the why must be in this concept's lineup
      const wl = why.toLowerCase(), inLineup = new Set(lineup)
      for (const x of people.values()) {
        const n = String(x.name).toLowerCase().trim()
        if (n.length < 4 || inLineup.has(x.id) || venueByName.has(n)) continue
        if (new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(wl)) { whyProblems.push(`why names ${x.name}, who is not in this lineup`); break }
      }
      // venue-consistent why: every venue named in the why must be the concept's venue
      if (venue_id) {
        const own = String(venues.get(venue_id)?.name || '').toLowerCase()
        for (const [vn, vid] of venueByName) {
          if (vn.length < 4 || GENERIC_VENUE.test(vn) || vid === venue_id || !wl.includes(vn)) continue
          // "876 Exclusive" inside "876 Exclusive Cultural Com." is the concept's own venue, not another one
          if (own.includes(vn) && wl.split(own).join(' ').indexOf(vn) < 0) continue
          whyProblems.push(`why mentions ${vn}, but the concept is at ${venues.get(venue_id)?.name}`); break
        }
      }
    }
    const dup = `${date}|${venue_id}`
    if (seen.has(dup)) problems.push('same date and venue as another concept')
    if (date && venue_id && venues.has(venue_id)) {
      const nearHoliday = SEASONS.filter(x => !x.zodiac).some(x => Math.abs(ymdToMs(x.date(Number(date.slice(0, 4)))) - ymdToMs(date)) <= 2 * DAY)
      for (const x of SEASONS.filter(x => !x.zodiac && x.key !== 'white_party')) {
        if (!x.re.test(title)) continue
        const yrs = [Number(date.slice(0, 4)) - 1, Number(date.slice(0, 4)), Number(date.slice(0, 4)) + 1]
        if (!yrs.some(y => { const d = (ymdToMs(x.date(y)) - ymdToMs(date)) / DAY; return d >= -3 && d <= 10 })) soft(`title says ${x.label} but the date is ${date}`, !!(lk?.title && dateLocked))
      }
      const days = patterns.venueDays?.[venue_id] || []
      if ((patterns.venueCounts?.[venue_id] || 0) >= 3 && !days.includes(DOW[dowOf(date)]) && !nearHoliday) soft(`${venues.get(venue_id)?.name} has never hosted on a ${DOW[dowOf(date)]}`, !!(lk?.venue_id && dateLocked))
      const months = patterns.venueMonths?.[venue_id] || []
      // a summer-only venue (patio, boat, park: every past event April-October) is not pitched for November-March
      const mo = Number(date.slice(5, 7))
      if (months.length >= 1 && (patterns.venueCounts?.[venue_id] || 0) >= 2 && months.every(m => m >= 4 && m <= 10) && (mo >= 11 || mo <= 3))
        soft(`${venues.get(venue_id)?.name} only hosts in the warm months (${months.join(', ')})`, !!(lk?.venue_id && dateLocked))
    }
    const named = DOW.filter(d => new RegExp(`\\b${d}s?\\b|\\b${d.slice(0, 3)}\\b`, 'i').test(title.replace(/fridayz/i, 'Friday')))
    if (date && named.length && !named.includes(DOW[dowOf(date)])) soft(`title says ${named.join('/')} but ${date} is a ${DOW[dowOf(date)]}`, !!(lk?.title && dateLocked))
    for (const yy of title.match(/\b20\d\d\b/g) || []) if (date && ![Number(date.slice(0, 4)), Number(date.slice(0, 4)) + 1].includes(Number(yy))) soft(`title year ${yy} does not fit ${date}`, !!(lk?.title && dateLocked))
    const hasHes = lineup.some(id => hesIds.has(id))
    if (caps) {
      const over = lineup.filter(id => (uses.get(id) || 0) >= maxUses)
      if (over.length) problems.push(`${over.map(id => people.get(id)?.name).join(', ')} already in ${maxUses} concepts`)
      if (hasHes && hesCount >= hesMax) problems.push(`High Energy Sound already in ${hesCount} concepts (max ${hesMax}, half)`)
    }
    // fresh titles: not a past title (fuzzy; this also covers nights that ran in the last 30 days), not another promoter's brand,
    // not an idea already on the board
    if (title) {
      const tk = titleTokens(title)
      const same = pastTitles.find(t => titlesSimilar(tk, new Set(t.tokens)))
      if (same) soft(`title reuses the past event "${same.title}"`, !!lk?.title)
      const fr = titleKey(title)
      const brand = brands.find(b => b.family === fr || (b.family.length >= 4 && fr.includes(b.family)) || titlesSimilar(tk, titleTokens(b.family)))
      if (brand) soft(`"${brand.family}" is ${brand.promoter || 'another promoter'}'s brand`, !!lk?.title)
      const board = boardTitles.find(t => titlesSimilar(title, t))
      if (board) soft(`title is close to the idea "${board}" already on the board`, !!lk?.title)
    }
    const lineupKey = [...lineup].sort().join(',')
    if (caps && lineupsUsed.has(lineupKey)) problems.push('same lineup as another concept')
    if (acceptedTitles.some(t => titlesSimilar(title, t))) problems.push('title too similar to another concept')
    // why: wrong counts, other people or another venue -> rebuilt from the real history when allowed
    let whyFinal = why, whyRewritten = false
    if (why && (whyProblems.length || noCount)) {
      const fw = (repairWhy || noCount) ? factualWhy(lineup, venue_id, src, patterns.today) : null
      if (fw) { whyFinal = fw; whyRewritten = true }
      else if (whyProblems.length) problems.push(...whyProblems)
      else if (lk) warnings.push('no shared history in the data for this lineup at this venue')
      else problems.push('why cites no real count and the data has none for this lineup')
    }
    if (problems.length) { rejected.push({ title, problems }); continue }
    const themes = [...new Set([...(lk?.themes || []), ...tags(c.themes, 5)])].slice(0, 6), vibe = tags(c.vibe, 4)
    let refs = [...new Set((Array.isArray(c.style_refs) ? c.style_refs : []).filter(id => styleIds.has(id)))].slice(0, 5)
    const droppedRefs = (c.style_refs || []).filter(id => !refs.includes(id))
    // one flyer per distinct flyer title (two "AFRO ISLAND Ting" flyers are not two different references)
    const refTitle = new Map(patterns.styleRefs.map(s => [s.event_id, titleKey(s.title || '') || s.event_id]))
    const distinct = (ids) => { const seenT = new Set(); return ids.filter(id => { const k = refTitle.get(id); if (seenT.has(k)) return false; seenT.add(k); return true }) }
    refs = distinct(refs)
    if (refs.length < 3) refs = [...refs, ...pickStyleRefs(patterns.styleRefs, { themes, venue_id }, 5).filter(id => !refs.includes(id))]
    refs = distinct(refs).slice(0, 5)
    if (refs.length < 3) refs = distinct([...refs, ...[...patterns.styleRefs].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(s => s.event_id).filter(id => !refs.includes(id))]).slice(0, 3)
    const keys = (Array.isArray(c.pattern_keys) ? c.pattern_keys : []).filter(k => byKey.has(k))
    // the facts behind this concept: the patterns Grok named, plus every pair inside the lineup and the venue's own fit
    const ls = new Set(lineup)
    const related = [...patterns.pairs.filter(x => ls.has(x.a.id) && ls.has(x.b.id)), ...patterns.venueFit.filter(x => x.venue.id === venue_id)]
    const cited = [...new Map([...keys.map(k => byKey.get(k)), ...related].map(x => [x.key, x])).values()]
    const ps = ['lineup_pair', 'venue_fit', 'recurring', 'seasonal', 'mixed'].includes(c.pattern_source) ? c.pattern_source : 'mixed'
    if (hasHes) hesCount++
    lineupsUsed.add(lineupKey); acceptedTitles.push(title)
    seen.add(dup)
    for (const id of lineup) uses.set(id, (uses.get(id) || 0) + 1)
    const inputs = { pattern_keys: keys, patterns: cited, dropped_people: droppedPeople, dropped_style_refs: droppedRefs, ...(whyRewritten ? { grok_why: why } : {}) }
    if (warnings.length) inputs.warnings = warnings
    if (lk) inputs.locked = Object.keys(lk).filter(k => k !== 'source' && lk[k] != null && !(Array.isArray(lk[k]) && !lk[k].length))
    accepted.push({ title, idea_date: date, day_of_week: dowOf(date), venue_id, lineup, themes, vibe, style_refs: refs, why: whyFinal, pattern_source: ps, inputs })
    if (accepted.length >= count) break
  }
  // real pairs whose two people are both still under the per-person cap (and HES under its share), for follow-up calls
  const usedPairs = new Set()
  for (const a of accepted) for (let i = 0; i < a.lineup.length; i++) for (let j = i + 1; j < a.lineup.length; j++) usedPairs.add([a.lineup[i], a.lineup[j]].sort().join(','))
  const openPairs = patterns.pairs.filter(x => (uses.get(x.a.id) || 0) < maxUses && (uses.get(x.b.id) || 0) < maxUses
      && !(hesCount >= hesMax && (hesIds.has(x.a.id) || hesIds.has(x.b.id))) && !usedPairs.has([x.a.id, x.b.id].sort().join(',')))
    .slice(0, 12).map(x => ({ a: x.a.name, a_id: x.a.id, b: x.b.name, b_id: x.b.id, shared: x.shared, venues: (x.top_venues || []).slice(0, 2).map(v => ({ id: v.id, name: v.name })) }))
  const usedUp = [...uses.entries()].filter(([id, n]) => n >= maxUses).map(([id]) => ({ id, name: people.get(id)?.name }))
  return { accepted, rejected, usedUp, hesCount, openPairs }
}

// Described flyers that fit: same venue, then shared themes, newest first.
export function pickStyleRefs(styleRefs, { themes = [], venue_id = null } = {}, n = 3) {
  const th = new Set(themes)
  return [...styleRefs].map(s => ({ s, score: (s.venue_id && s.venue_id === venue_id ? 3 : 0) + s.themes.filter(t => th.has(t)).length + (s.designer ? 0.5 : 0) }))
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score || String(b.s.date).localeCompare(String(a.s.date))).slice(0, n).map(x => x.s.event_id)
}
