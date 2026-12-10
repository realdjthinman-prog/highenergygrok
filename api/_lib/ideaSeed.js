// Event generation, phase A: seeded ideas and the batch top-up. The admin gives any mix of description / title / date (or range or
// weekday) / venue / people / themes, or nothing; Grok fills in the rest from the same real-data patterns, and validateConcepts()
// checks it. Fields the admin gave are locked: copied over Grok's values and never rejected (a soft rule they break is a warning).
// Pure: the Grok call is injected (`callGrok(body, { timeoutMs }) -> chat completion json`). Used by api/admin/ideas.js and
// scripts/generate_event_ideas.mjs.
import { DEFAULT_MODEL, DOW, LEAD_DAYS, IDEA_JSON_SCHEMA, addDays, dowOf, ymdToMs, localDate, promptPayload, parseConcepts, validateConcepts,
  buildIdeaRequest, factualWhy, usableName } from './eventIdeas.js'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const YMD = /^\d{4}-\d{2}-\d{2}$/
const clean = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH_RE = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?\b)?/i
const DAY_RE = /\b(sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?s?\b(?=\s*(?:night|nights|$|[,.!]|\s))/i
// genre / theme words worth keeping as themes when they appear in a description
const THEME_WORDS = [['old school', /\bold[\s-]?s(?:ch|k)ool\b/i], ['r&b', /\br\s*&\s*b\b|\brnb\b/i], ['dancehall', /\bdancehall\b/i], ['afrobeats', /\bafro\s*beats?\b/i],
  ['reggae', /\breggae\b/i], ['hip hop', /\bhip[\s-]?hop\b/i], ['soca', /\bsoca\b/i], ['amapiano', /\bamapiano\b/i], ['throwback', /\bthrow\s*back\b/i],
  ['90s', /\b(?:19)?90'?s\b/i], ['2000s', /\b(?:20)?00'?s\b/i], ['bashment', /\bbashment\b/i], ['kompa', /\bkompa\b/i], ['day party', /\bday\s*party\b/i],
  ['brunch', /\bbrunch\b/i], ['all white', /\ball[\s-]?white\b/i], ['birthday', /\bbirthday\b/i]]
const DAY_KEYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 }
const monthIndex = (w) => MONTHS.findIndex(m => m.startsWith(String(w).toLowerCase().slice(0, 3)))
const lastOfMonth = (y, m) => new Date(Date.UTC(y, m + 1, 0, 12)).toISOString().slice(0, 10)
const ymd = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9&]+/g, ' ').trim()
const core = (s) => norm(s).replace(/^(dj|vdj|mc|deej|selector)\s+/, '')
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The next occurrence of a month (this year if it has not ended yet).
export function nextMonthRange(monthIdx, today) {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)) - 1
  const yy = monthIdx >= m ? y : y + 1
  const from = ymd(yy, monthIdx, 1), to = lastOfMonth(yy, monthIdx)
  return { from: from > today ? from : addDays(today, 1), to }
}

// Facts in a free-text description: venue, people, month / day / weekday, theme words. Only exact names (or aliases) count.
export function parseSeedText(text, src, today) {
  const t = clean(text, 600)
  const out = {}
  if (!t) return out
  const low = ` ${norm(t)} `
  const venueHits = []
  for (const v of src.venues || []) {
    for (const n of [v.name, ...(v.aliases || [])]) {
      const k = norm(n)
      if (k.length < 4 || /^(the venue|tba|tbd|unknown)$/.test(k)) continue
      if (low.includes(` ${k} `)) venueHits.push({ id: v.id, len: k.length })
    }
  }
  if (venueHits.length) out.venue_id = venueHits.sort((a, b) => b.len - a.len)[0].id
  const people = []
  const venueNames = new Set((src.venues || []).map(v => norm(v.name)))
  for (const p of src.people || []) {
    if (!usableName(p.name) || venueNames.has(norm(p.name))) continue   // e.g. a person row named "Kola Lounge" is the venue
    const names = [p.name, ...(p.aliases || [])]
    const hit = names.some(n => { const k = norm(n), c = core(n); return (k.length >= 4 && low.includes(` ${k} `)) || (c.length >= 5 && c !== k && low.includes(` ${c} `)) })
    if (hit) people.push(p.id)
  }
  if (people.length) out.people = [...new Set(people)].slice(0, 6)
  const iso = /\b(20\d\d-\d\d-\d\d)\b/.exec(t)
  const md = MONTH_RE.exec(t)
  if (iso && iso[1] > today) out.date = iso[1]
  else if (md && !(/^may$/i.test(md[1]) && !md[2] && !/\b(in|this|next|early|late|mid|of)\s+may\b/i.test(t))) {   // "we may…" is not a month
    const mi = monthIndex(md[1])
    if (mi >= 0) {
      const r = nextMonthRange(mi, today)
      const day = md[2] ? Number(md[2]) : null
      if (day && day >= 1 && day <= 31) { const d = ymd(Number(r.to.slice(0, 4)), mi, day); if (d > today && d <= r.to) out.date = d }
      if (!out.date) { out.date_from = r.from; out.date_to = r.to }
    }
  }
  const wd = DAY_RE.exec(t)
  if (wd && !out.date) out.weekday = DAY_KEYS[wd[1].toLowerCase().slice(0, 3)]
  const themes = THEME_WORDS.filter(([, re]) => re.test(t)).map(([k]) => k)
  if (themes.length) out.themes = themes
  return out
}

// Clean the admin's seed into { seed, lock, from_description, errors }. Explicit fields win over what the description says.
export function normalizeSeed(raw, src, today) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const errors = []
  const people = new Map((src.people || []).map(p => [p.id, p]))
  const venues = new Map((src.venues || []).map(v => [v.id, v]))
  const seed = {
    description: clean(r.description, 600) || null,
    title: clean(r.title, 140) || null,
    date: YMD.test(r.date || '') ? r.date : null,
    date_from: YMD.test(r.date_from || '') ? r.date_from : null,
    date_to: YMD.test(r.date_to || '') ? r.date_to : null,
    weekday: Number.isInteger(r.weekday) && r.weekday >= 0 && r.weekday <= 6 ? r.weekday
      : (typeof r.weekday === 'string' && DOW.findIndex(d => d.toLowerCase().startsWith(r.weekday.toLowerCase().slice(0, 3))) >= 0 ? DOW.findIndex(d => d.toLowerCase().startsWith(r.weekday.toLowerCase().slice(0, 3))) : null),
    venue_id: UUID.test(r.venue_id || '') ? r.venue_id : null,
    people: [...new Set((Array.isArray(r.people) ? r.people : []).filter(id => UUID.test(String(id))))].slice(0, 8),
    themes: [...new Set((Array.isArray(r.themes) ? r.themes : String(r.themes || '').split(',')).map(x => clean(x, 40).toLowerCase()).filter(Boolean))].slice(0, 6),
  }
  if (r.date && !seed.date) errors.push('date must be YYYY-MM-DD')
  if (seed.date && seed.date <= today) errors.push('the date must be in the future')
  if (seed.date && seed.date > addDays(today, 730)) errors.push('the date is more than 2 years out')
  if (seed.date_from && seed.date_to && seed.date_from > seed.date_to) errors.push('the date range ends before it starts')
  if (seed.date_to && seed.date_to <= today) errors.push('the date range is in the past')
  if (seed.venue_id && !venues.has(seed.venue_id)) errors.push('unknown venue')
  const unknown = seed.people.filter(id => !people.has(id))
  if (unknown.length) errors.push(`unknown people: ${unknown.join(', ')}`)
  const fromText = parseSeedText(seed.description, src, today)
  const lock = {}
  if (seed.title) lock.title = seed.title
  if (seed.date) lock.date = seed.date
  else if (seed.date_from || seed.date_to) { lock.date_from = seed.date_from && seed.date_from > today ? seed.date_from : addDays(today, 1); lock.date_to = seed.date_to || addDays(lock.date_from, 60) }
  else if (fromText.date) lock.date = fromText.date
  else if (fromText.date_from) { lock.date_from = fromText.date_from; lock.date_to = fromText.date_to }
  if (seed.weekday != null) lock.weekday = seed.weekday
  else if (fromText.weekday != null && !lock.date) lock.weekday = fromText.weekday
  if (lock.date) delete lock.weekday
  lock.venue_id = seed.venue_id || fromText.venue_id || null
  if (!lock.venue_id) delete lock.venue_id
  const ppl = [...new Set([...seed.people.filter(id => people.has(id)), ...(fromText.people || [])])].slice(0, 8)
  if (ppl.length) lock.people = ppl
  const themes = [...new Set([...seed.themes, ...(fromText.themes || [])])].slice(0, 6)
  if (themes.length) lock.themes = themes
  const from_description = Object.keys(fromText).filter(k => !seed[k] || (Array.isArray(seed[k]) && !seed[k].length))
  return { seed, lock, from_description, errors }
}

// How far the patterns must look ahead for this lock (default 90 days).
export function horizonFor(lock, today, base = 90) {
  const last = lock?.date || lock?.date_to
  if (!last) return base
  return Math.max(base, Math.ceil((ymdToMs(last) - ymdToMs(today)) / 86400000) + 1)
}

// Real history for the locked venue and people, so Grok can build around them even when they are not in the top patterns.
export function seedContext(lock, src, patterns) {
  const today = patterns.today
  const pname = new Map((src.people || []).map(p => [p.id, p.name]))
  const vname = new Map((src.venues || []).map(v => [v.id, v.name]))
  const lin = new Map(); for (const l of src.lineups || []) { if (!lin.has(l.event_id)) lin.set(l.event_id, new Set()); lin.get(l.event_id).add(l.person_id) }
  const past = (src.events || []).map(e => ({ id: e.id, venue_id: e.venue_id, date: localDate(e.when), title: e.title })).filter(e => e.date && e.date < today)
  const ctx = {}
  if (lock.venue_id) {
    ctx.venue = patterns.venueFit.find(v => v.venue.id === lock.venue_id) || { venue: { id: lock.venue_id, name: vname.get(lock.venue_id) }, events: past.filter(e => e.venue_id === lock.venue_id).length, note: 'little or no history at this venue' }
  }
  if (lock.people?.length) {
    ctx.people = lock.people.map(id => {
      const ev = past.filter(e => lin.get(e.id)?.has(id))
      const partners = new Map(), vs = new Map(), days = new Map()
      for (const e of ev) {
        for (const o of lin.get(e.id) || []) if (o !== id) partners.set(o, (partners.get(o) || 0) + 1)
        if (e.venue_id) vs.set(e.venue_id, (vs.get(e.venue_id) || 0) + 1)
        days.set(DOW[dowOf(e.date)], (days.get(DOW[dowOf(e.date)]) || 0) + 1)
      }
      const topN = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
      return { id, name: pname.get(id), events: ev.length, last: ev.length ? ev[ev.length - 1].date : null,
        top_partners: topN(partners, 8).filter(([o]) => usableName(pname.get(o))).map(([o, n]) => ({ id: o, name: pname.get(o), shared: n })),
        top_venues: topN(vs, 4).map(([v, n]) => ({ id: v, name: vname.get(v), n })), usual_days: topN(days, 3).map(([d, n]) => ({ day: d, n })),
        recent_titles: [...new Set(ev.slice(-5).map(e => e.title))] }
    })
  }
  return ctx
}

const lockText = (lock) => {
  const parts = []
  if (lock.title) parts.push(`title = ${JSON.stringify(lock.title)} (copy exactly)`)
  if (lock.date) parts.push(`idea_date = ${lock.date}`)
  if (lock.date_from || lock.date_to) parts.push(`idea_date between ${lock.date_from} and ${lock.date_to}`)
  if (lock.weekday != null) parts.push(`idea_date must be a ${DOW[lock.weekday]}`)
  if (lock.venue_id) parts.push(`venue_id = ${lock.venue_id}`)
  if (lock.people?.length) parts.push(`lineup MUST include ${JSON.stringify(lock.people)} (you may add 1-3 more real people who fit)`)
  if (lock.themes?.length) parts.push(`themes must include ${JSON.stringify(lock.themes)}`)
  return parts.length ? parts.join('; ') : 'nothing: choose everything from the patterns'
}

// One request for one or more seeds; Grok returns `perSeed` candidates per seed, in order (seed_index tells them apart).
export function buildSeedRequest(patterns, seeds, src, { model = DEFAULT_MODEL, perSeed = 2, leadDays = LEAD_DAYS, avoidTitles = [], feedback = null } = {}) {
  const earliest = addDays(patterns.today, Math.max(1, leadDays))
  const list = seeds.map((s, i) => ({ seed_index: i, description: s.description || null, locked: lockText(s.lock || {}), context: seedContext(s.lock || {}, src, patterns) }))
  const prompt = `You are the booking and marketing brain of High Energy Sound, a Detroit DJ crew and promoter (Caribbean, dancehall, afrobeats, reggae, R&B and hip hop nights).
The admin SEEDED ${seeds.length === 1 ? 'an event idea' : `${seeds.length} event ideas`}. For each seed, pitch ${perSeed} alternative CONCEPT EVENTS (best first) that fill in everything the seed leaves open, using the PATTERNS (real event history). Today is ${patterns.today}.

Rules:
- LOCKED fields are the admin's choice: copy them exactly, even if they break a rule below. Build everything else around them. The description is the admin's brief: follow it.
- Use ONLY ids that appear in the PATTERNS or the seed context: venue_id from a venue in the data, lineup = 2 to 5 real person ids (the locked people count), style_refs = 3 to 5 ids from style_refs. Never invent a person, venue, flyer or id.
- idea_date (YYYY-MM-DD): if not locked, on or after ${earliest} (at least ${leadDays} days out) and on a night the venue already uses (venue_fit days), unless it is the holiday itself. A venue whose months_hosted are all April-October is not for November-March.
- Lineup: prefer people with real shared history with the locked people (context.people[].top_partners) or regulars at the venue.
- FRESH TITLE (unless locked): a new, short, flyer-ready working title. Do not reuse or lightly reword a past event title (past_event_titles), an idea already on the board (board_titles), or another promoter's brand (other_promoter_brands). A weekday or holiday word in the title must match the date.
- why: 1-2 plain sentences that cite real counts from the patterns or context (e.g. "DJ A and DJ B have shared 6 lineups, 4 of them at Venue X"). Only talk about this lineup and this venue. No number that is not in the data. If the lineup has no shared history, say what fits instead (venue regulars, the season) without numbers.
- themes 2-4 lowercase tags (include locked themes); vibe 2-3 lowercase words; style_refs whose themes, venue or designer match the concept; pattern_source = the main pattern used; pattern_keys = the "key" values used.
- Return concepts grouped by seed, in seed order, ${perSeed} per seed, with seed_index set.
${feedback ? `\nYour last answer was rejected for these reasons, fix them: ${JSON.stringify(feedback).slice(0, 1500)}\n` : ''}
SEEDS (JSON): ${JSON.stringify(list)}

BOARD_TITLES: ${JSON.stringify(avoidTitles.slice(0, 60))}

PATTERNS (JSON):
${JSON.stringify(promptPayload(patterns))}`
  const schema = JSON.parse(JSON.stringify(IDEA_JSON_SCHEMA))
  schema.properties.concepts.items.properties.seed_index = { type: 'integer' }
  schema.properties.concepts.items.required.push('seed_index')
  return { model, temperature: 0.7, max_tokens: 3000 * Math.max(1, seeds.length),
    response_format: { type: 'json_schema', json_schema: { name: 'seeded_concepts', strict: true, schema } },
    messages: [{ role: 'user', content: prompt }] }
}

const timeLeft = (deadline, now) => deadline - now()

// One seeded idea. Returns { ok, idea, warnings, attempts, rejected, lock, from_description } (idea is ready for admin_insert_event_idea).
export async function generateSeeded({ raw, src, patterns, callGrok, model = DEFAULT_MODEL, leadDays = LEAD_DAYS, avoidTitles = [], deadline, now = () => Date.now(), maxAttempts = 2 }) {
  const n = normalizeSeed(raw, src, patterns.today)
  if (n.errors.length) return { ok: false, error: 'validation', message: n.errors.join('; '), lock: n.lock }
  let feedback = null, rejected = [], attempts = 0
  for (let a = 0; a < maxAttempts; a++) {
    const left = timeLeft(deadline, now)
    if (a > 0 && left < 25000) break
    attempts++
    const body = buildSeedRequest(patterns, [{ description: n.seed.description, lock: n.lock }], src, { model, leadDays, avoidTitles, feedback })
    const resp = await callGrok(body, { timeoutMs: Math.max(5000, left - 3000) })
    const concepts = parseConcepts(resp).map(c => ({ ...c, _lock: n.lock }))
    const v = validateConcepts(concepts, src, patterns, { count: 1, caps: false, leadDays, repairWhy: true, avoidTitles })
    rejected.push(...v.rejected)
    if (v.accepted.length) {
      const idea = v.accepted[0]
      idea.inputs.seed = { ...n.seed, from_description: n.from_description }
      return { ok: true, idea, warnings: idea.inputs.warnings || [], attempts, rejected, lock: n.lock, from_description: n.from_description }
    }
    feedback = v.rejected.slice(0, 6)
  }
  return { ok: false, error: 'no_idea', message: 'Grok could not build an idea that passes the checks. Try again, or give a little more to go on.', attempts, rejected, lock: n.lock }
}

// Next night at `venue_id` on its usual day, on or after `from`, not already taken. null if none in the window.
export function nextVenueNight(venue_id, patterns, from, taken = new Set(), to = addDays(patterns.today, patterns.horizon)) {
  const vf = patterns.venueFit.find(v => v.venue.id === venue_id)
  const days = (vf?.days || []).map(d => d.day)
  const want = days.length ? days.slice(0, 2) : ['Saturday']
  for (let d = from; d <= to; d = addDays(d, 1)) if (want.includes(DOW[dowOf(d)]) && !taken.has(`${d}|${venue_id}`)) return d
  return null
}

// Skeletons (locks) for a top-up: real open pairs, at a venue the pair played (warm-months venues skipped in winter), on its usual night.
export function topUpSkeletons(openPairs, patterns, accepted, n, { leadDays = LEAD_DAYS } = {}) {
  const taken = new Set(accepted.map(a => `${a.idea_date}|${a.venue_id}`))
  const used = new Map(); for (const a of accepted) for (const id of a.lineup) used.set(id, (used.get(id) || 0) + 1)
  const from = addDays(patterns.today, Math.max(1, leadDays))
  const out = []
  for (const p of openPairs) {
    if (out.length >= n) break
    if ((used.get(p.a_id) || 0) >= 3 || (used.get(p.b_id) || 0) >= 3) continue
    for (const v of p.venues || []) {
      const months = patterns.venueMonths?.[v.id] || []
      const date = nextVenueNight(v.id, patterns, from, taken)
      if (!date) continue
      const mo = Number(date.slice(5, 7))
      if (months.length && months.every(m => m >= 4 && m <= 10) && (mo >= 11 || mo <= 3)) continue
      taken.add(`${date}|${v.id}`)
      used.set(p.a_id, (used.get(p.a_id) || 0) + 1); used.set(p.b_id, (used.get(p.b_id) || 0) + 1)
      out.push({ description: `Top-up: a night built on the real pairing ${p.a} + ${p.b} (${p.shared} shared lineups) at ${v.name}.`, lock: { venue_id: v.id, date, people: [p.a_id, p.b_id] }, topup: true })
      break
    }
  }
  return out
}

// Fill top-up skeletons with Grok (titles, themes, refs, why), then validate each against the batch so far.
// Top-up locks are generator choices, not the admin's: the soft rules (fresh title etc.) stay hard for them.
export async function fillTopUp({ skeletons, accepted, src, patterns, callGrok, model = DEFAULT_MODEL, count, leadDays = LEAD_DAYS, avoidTitles = [], timeoutMs = 120000 }) {
  if (!skeletons.length) return { accepted, rejected: [] }
  const body = buildSeedRequest(patterns, skeletons, src, { model, perSeed: 1, leadDays, avoidTitles: [...avoidTitles, ...accepted.map(a => a.title)] })
  const resp = await callGrok(body, { timeoutMs })
  const got = parseConcepts(resp)
  const filled = skeletons.map((s, i) => {
    const c = got.find(x => x.seed_index === i) || got[i] || {}
    // apply the skeleton directly (no _lock: no warnings, every rule applies)
    return { ...c, idea_date: s.lock.date, venue_id: s.lock.venue_id, lineup: [...new Set([...s.lock.people, ...(Array.isArray(c.lineup) ? c.lineup : [])])], pattern_source: c.pattern_source || 'lineup_pair' }
  })
  const pass = (list) => validateConcepts([...accepted.map(a => ({ ...a, pattern_keys: a.inputs.pattern_keys })), ...list], src, patterns, { count, leadDays, repairWhy: true, avoidTitles })
  let v = pass(filled)
  // a concept that only failed on its title gets a plain "A x B" working title (the admin renames it in the editor)
  const names = new Map((src.people || []).map(p => [p.id, p.name]))
  const titleOnly = (r) => r.problems.every(p => /title/.test(p))
  const retry = filled.filter(f => { const r = v.rejected.find(x => x.title === String(f.title || '').trim()); return r && titleOnly(r) })
  if (retry.length && v.accepted.length < count) {
    v = pass([...filled.filter(f => !retry.includes(f)), ...retry.map(f => ({ ...f, title: `${names.get(f.lineup[0])} x ${names.get(f.lineup[1])}` }))])
  }
  return { accepted: v.accepted, rejected: v.rejected, openPairs: v.openPairs }
}

// A small batch for the web route (3-4 ideas, one Grok call, then a top-up call if time allows).
export async function generateBatchWeb({ src, patterns, callGrok, count = 3, model = DEFAULT_MODEL, leadDays = LEAD_DAYS, avoidTitles = [], deadline, now = () => Date.now() }) {
  const t0 = now()
  const body = buildIdeaRequest(patterns, { count: count + 2, model, leadDays })
  body.max_tokens = 6000
  const resp = await callGrok(body, { timeoutMs: Math.max(5000, timeLeft(deadline, now) - 3000) })
  let v = validateConcepts(parseConcepts(resp), src, patterns, { count, leadDays, repairWhy: true, avoidTitles })
  let accepted = v.accepted, rejected = [...v.rejected], toppedUp = 0
  const elapsed = now() - t0
  if (accepted.length < count && timeLeft(deadline, now) > Math.max(15000, elapsed * 0.8)) {
    const sk = topUpSkeletons(v.openPairs, patterns, accepted, count - accepted.length, { leadDays })
    const before = accepted.length
    try {
      const f = await fillTopUp({ skeletons: sk, accepted, src, patterns, callGrok, model, count, leadDays, avoidTitles, timeoutMs: Math.max(5000, timeLeft(deadline, now) - 3000) })
      accepted = f.accepted; rejected.push(...f.rejected); toppedUp = accepted.length - before
    } catch { /* keep what the first call produced */ }
  }
  return { accepted, rejected, toppedUp }
}

export { factualWhy }
