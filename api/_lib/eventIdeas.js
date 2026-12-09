// Event generation, stage 2: find patterns in past events and turn them into concept events with Grok.
// Pure logic (no network, no secrets), shared by scripts/generate_event_ideas.mjs and any server route.
// Input `src` is the jsonb from admin_event_idea_source() (supabase/migrations/20261225000000_event_ideas.sql): visible, approved,
// non-memorial events of ANY age (lineup / venue / date history), plus flyer styles from the last 2 years only.

export const DEFAULT_MODEL = 'grok-4.3'
export const TZ = 'America/Detroit'
const DAY = 86400000
export const DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const HOST_CREW = 'High Energy Sound'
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
  'christmas xmas holiday halloween freaky valentine valentines labor day memorial independence summer winter spring fall thanksgiving').split(' '))
export function titleKey(title) {
  const words = String(title || '').toLowerCase().replace(/&/g, ' ').replace(/\+/g, ' plus ').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
    .filter(w => w && !EDITION_WORDS.has(w) && !/^\d+(st|nd|rd|th)?$/.test(w) && w.length > 1)
  return words.slice(0, 3).join(' ')
}

// placeholder people created by the importer ("Unnamed entertainer 1a2b3c4d") are never pitched
export const usableName = (n) => !!n && !/^unnamed\b|^unknown\b|^tba\b|^tbd\b/i.test(String(n).trim())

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
    recurring.push({ key: `recurring:${k.slice(0, 40)}`, name: last.title, editions: list.length, cadence, median_gap_days: Math.round(g),
      first: list[0].date, last: last.date, usual_day: DOW[dw], next_due: due, venue: vId ? { id: vId, name: venues.get(vId)?.name } : null,
      regulars: top(regs, 5).map(([pid, n]) => ({ id: pid, name: people.get(pid)?.name, n })), past_titles: [...new Set(list.slice(-4).map(e => e.title))] })
  }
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
  const personTotals = top(personN, 25).map(([id, n]) => ({ id, name: people.get(id)?.name, type: people.get(id)?.type, events: n }))
  return { today, horizon, counts: { events: events.length, past: pastOnly.length, lineups: (src.lineups || []).length, styles: styleRefs.length },
    pairs, venueFit, recurring: recurring.slice(0, 20), seasonal, personTotals, styleRefs, venueMonths, venueDays, venueCounts }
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
    lineup_pairs: p.pairs.slice(0, 20), venue_fit: p.venueFit.slice(0, 12), recurring_due: p.recurring.slice(0, 12), seasons_coming_up: p.seasonal,
    busiest_performers: p.personTotals.slice(0, 20),
    style_refs: p.styleRefs.map(s => ({ id: s.event_id, t: s.title, v: s.venue_id, th: s.themes.slice(0, 4), d: s.designer || undefined })),
  }
}

// `avoid` (follow-up calls): concepts already accepted and people already used up, so Grok fills the gaps instead of repeating itself.
export function buildIdeaRequest(patterns, { count = 12, model = DEFAULT_MODEL, avoid = null } = {}) {
  const avoidText = avoid ? `\nALREADY ACCEPTED (do not repeat these titles, dates at the same venue, or nights): ${JSON.stringify(avoid.accepted || [])}
DO NOT USE these people (already in 3 concepts): ${JSON.stringify(avoid.usedUp || [])}
Rejected last time, and why (fix these): ${JSON.stringify((avoid.rejected || []).slice(0, 15))}\n` : ''
  const prompt = `You are the booking and marketing brain of High Energy Sound, a Detroit DJ crew and promoter (Caribbean, dancehall, afrobeats, reggae, R&B and hip hop nights).
From the PATTERNS below (computed from the real event history) pitch ${count} concrete CONCEPT EVENTS for the coming ${patterns.horizon} days (today is ${patterns.today}).

Rules:
- Use ONLY ids that appear in the PATTERNS: venue_id from a venue in the data, lineup = 2 to 5 person ids from the data, style_refs = 2 to 5 ids from style_refs. Never invent a person, venue, flyer or id.
- idea_date: a real upcoming date (YYYY-MM-DD) after ${patterns.today} and within the horizon, on a sensible night (match the venue's usual days, the series' usual day, or the holiday).
- Pick style_refs whose themes, venue or designer match the concept.
- why: 1-2 plain sentences that cite the real counts from the patterns (e.g. "DJ A and DJ B have shared 6 lineups, 4 of them at Venue X"). Do not state any number that is not in the patterns.
- pattern_source: the main pattern used; pattern_keys: the "key" values of the patterns you used.
- Mix the pattern types (lineup pairs, venue fit, recurring nights due again, seasons / holidays / zodiac birthday seasons). Avoid two concepts on the same date at the same venue.
- The night of the week must be one the venue already uses (venue_fit days) unless the date is the holiday itself. A venue whose months_hosted are all April-October (patio, boat, park) is not for November-March.
- A year in the title must be the event's year (or the coming year for a New Year's Eve party).
- A holiday word in the title (Christmas, NYE, New Year, Valentine, Halloween, Labor Day ...) only on or just before that holiday. Do not copy a past title with a holiday word onto another date.
- High Energy Sound is the host crew and can be on most lineups, but vary everyone else: no other person in more than 3 concepts. Prefer pairs that really played together.
- In why, only cite counts for the people and venue in THIS concept (e.g. do not cite Club Caribbean counts for a concept at another venue).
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
      const v = vByName.get(m[5].trim().toLowerCase())
      const at = v ? shared.filter(e => e.venue_id === v).length : null
      if (at !== Number(m[4])) problems.push(`"${m[0]}": really ${at ?? '?'} at ${m[5].trim()}`)
    }
  }
  return problems
}

// Validate Grok's concepts against the real data. Unknown ids are dropped; a concept without a valid venue, at least 2 real people,
// a date in the horizon or a why is rejected. Style refs are topped up from matching described flyers when fewer than 2 survive.
export function validateConcepts(concepts, src, patterns, { count = 12, maxUses = 3 } = {}) {
  const people = new Map((src.people || []).filter(p => usableName(p.name)).map(p => [p.id, p]))
  const venues = new Map((src.venues || []).map(v => [v.id, v]))
  const styleIds = new Set(patterns.styleRefs.map(s => s.event_id))
  const allPatterns = [...patterns.pairs, ...patterns.venueFit, ...patterns.recurring, ...patterns.seasonal]
  const byKey = new Map(allPatterns.map(x => [x.key, x]))
  const end = addDays(patterns.today, patterns.horizon)
  const accepted = [], rejected = [], seen = new Set(), uses = new Map()
  for (const c of Array.isArray(concepts) ? concepts : []) {
    const problems = []
    const title = clean(c?.title, 140)
    const date = /^\d{4}-\d{2}-\d{2}$/.test(c?.idea_date || '') ? c.idea_date : null
    if (!title) problems.push('no title')
    if (!date || date <= patterns.today || date > end) problems.push(`date ${c?.idea_date} outside ${patterns.today}..${end}`)
    const venue_id = UUID.test(c?.venue_id || '') && venues.has(c.venue_id) ? c.venue_id : null
    if (!venue_id) problems.push(`unknown venue ${c?.venue_id}`)
    const lineupIn = Array.isArray(c?.lineup) ? c.lineup : []
    const lineup = [...new Set(lineupIn.filter(id => UUID.test(id) && people.has(id)))].slice(0, 6)
    const droppedPeople = lineupIn.filter(id => !lineup.includes(id))
    if (lineup.length < 2) problems.push('fewer than 2 real people')
    const why = clean(c?.why, 600)
    if (!why) problems.push('no why')
    else problems.push(...checkPairClaims(why, src, patterns.today))
    const dup = `${date}|${venue_id}`
    if (seen.has(dup)) problems.push('same date and venue as another concept')
    if (date && venue_id) {
      const nearHoliday = SEASONS.filter(x => !x.zodiac).some(x => Math.abs(ymdToMs(x.date(Number(date.slice(0, 4)))) - ymdToMs(date)) <= 2 * DAY)
      for (const x of SEASONS.filter(x => !x.zodiac && x.key !== 'white_party')) {
        if (!x.re.test(title)) continue
        const yrs = [Number(date.slice(0, 4)) - 1, Number(date.slice(0, 4)), Number(date.slice(0, 4)) + 1]
        if (!yrs.some(y => { const d = (ymdToMs(x.date(y)) - ymdToMs(date)) / DAY; return d >= -3 && d <= 10 })) problems.push(`title says ${x.label} but the date is ${date}`)
      }
      const days = patterns.venueDays?.[venue_id] || []
      if ((patterns.venueCounts?.[venue_id] || 0) >= 3 && !days.includes(DOW[dowOf(date)]) && !nearHoliday) problems.push(`${venues.get(venue_id)?.name} has never hosted on a ${DOW[dowOf(date)]}`)
      const months = patterns.venueMonths?.[venue_id] || []
      // a summer-only venue (patio, boat, park: every past event April-October) is not pitched for November-March
      const mo = Number(date.slice(5, 7))
      if (months.length >= 1 && (patterns.venueCounts?.[venue_id] || 0) >= 2 && months.every(m => m >= 4 && m <= 10) && (mo >= 11 || mo <= 3))
        problems.push(`${venues.get(venue_id)?.name} only hosts in the warm months (${months.join(', ')})`)
    }
    const named = DOW.filter(d => new RegExp(`\\b${d}s?\\b|\\b${d.slice(0, 3)}\\b`, 'i').test(title.replace(/fridayz/i, 'Friday')))
    if (date && named.length && !named.includes(DOW[dowOf(date)])) problems.push(`title says ${named.join('/')} but ${date} is a ${DOW[dowOf(date)]}`)
    for (const yy of title.match(/\b20\d\d\b/g) || []) if (date && ![Number(date.slice(0, 4)), Number(date.slice(0, 4)) + 1].includes(Number(yy))) problems.push(`title year ${yy} does not fit ${date}`)
    const over = lineup.filter(id => (uses.get(id) || 0) >= maxUses && people.get(id)?.name !== HOST_CREW)
    if (over.length) problems.push(`${over.map(id => people.get(id)?.name).join(', ')} already in ${maxUses} concepts`)
    if (problems.length) { rejected.push({ title, problems }); continue }
    seen.add(dup)
    for (const id of lineup) uses.set(id, (uses.get(id) || 0) + 1)
    const themes = tags(c.themes, 5), vibe = tags(c.vibe, 4)
    let refs = [...new Set((Array.isArray(c.style_refs) ? c.style_refs : []).filter(id => styleIds.has(id)))].slice(0, 5)
    const droppedRefs = (c.style_refs || []).filter(id => !refs.includes(id))
    if (refs.length < 2) refs = [...refs, ...pickStyleRefs(patterns.styleRefs, { themes, venue_id }, 3).filter(id => !refs.includes(id))].slice(0, 3)
    const keys = (Array.isArray(c.pattern_keys) ? c.pattern_keys : []).filter(k => byKey.has(k))
    // the facts behind this concept: the patterns Grok named, plus every pair inside the lineup and the venue's own fit
    const ls = new Set(lineup)
    const related = [...patterns.pairs.filter(x => ls.has(x.a.id) && ls.has(x.b.id)), ...patterns.venueFit.filter(x => x.venue.id === venue_id)]
    const cited = [...new Map([...keys.map(k => byKey.get(k)), ...related].map(x => [x.key, x])).values()]
    const unsupported = unsupportedNumbers(why, cited)
    const ps = ['lineup_pair', 'venue_fit', 'recurring', 'seasonal', 'mixed'].includes(c.pattern_source) ? c.pattern_source : 'mixed'
    accepted.push({ title, idea_date: date, day_of_week: dowOf(date), venue_id, lineup, themes, vibe, style_refs: refs, why, pattern_source: ps,
      inputs: { pattern_keys: keys, patterns: cited, dropped_people: droppedPeople, dropped_style_refs: droppedRefs, unsupported_numbers: unsupported } })
    if (accepted.length >= count) break
  }
  const usedUp = [...uses.entries()].filter(([id, n]) => n >= maxUses && people.get(id)?.name !== HOST_CREW).map(([id]) => ({ id, name: people.get(id)?.name }))
  return { accepted, rejected, usedUp }
}

// Described flyers that fit: same venue, then shared themes, newest first.
export function pickStyleRefs(styleRefs, { themes = [], venue_id = null } = {}, n = 3) {
  const th = new Set(themes)
  return [...styleRefs].map(s => ({ s, score: (s.venue_id && s.venue_id === venue_id ? 3 : 0) + s.themes.filter(t => th.has(t)).length + (s.designer ? 0.5 : 0) }))
    .filter(x => x.score > 0).sort((a, b) => b.score - a.score || String(b.s.date).localeCompare(String(a.s.date))).slice(0, n).map(x => x.s.event_id)
}
