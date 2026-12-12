// Concept flyers (round 7): facts the admin typed -> ~3 pitched concepts -> one validated spec -> flyerTemplates renders it.
// Printed text comes ONLY from the facts (title, date, times, venue name / address, entertainers, tickets, dress code), one short
// call to action from an approved dress-up / socialize list (or a Grok line that passes the same rules) and a handful of row labels.
// Mood words (genres, season, venue type, audience) steer template, palette, fonts and motif but are never printed: tokenCheck()
// proves every printed word traces to an input field or the approved CTA / labels before a flyer is stored.
// Grok (text model) pitches concepts as JSON parameters for the templates (never free HTML); without a key, or if Grok fails or
// returns junk, a local seeded concept engine picks from the same catalogues, so the feature always works.
import { TEMPLATES, TITLE_EFFECTS, FONT_SETS, MOTIFS, LABELS, factText, schemeRoles, cr, hexRgb, rng, splitTitle, isFaceoff } from './flyerTemplates.js'

// ---------- approved printed copy ----------
export const CTAS = ['Pick a side. Dress the part.', 'Come dressed. Bring your crew.', 'Dress up. Link up.', 'Wear the fit. Bring the vibe.',
  'Dress to impress. Tag your crew.', 'Come dressed to dance.', 'Dress loud. Dance louder.', 'Bring a friend. Bring the energy.',
  'Your best fit. Your whole crew.', 'Dress up and pull up.', 'Fit on. Crew up.', 'Come through dressed.']
export const CHECKLIST = ['Fit picked', 'Crew invited', 'Ready to dance', 'Dressed up', 'Friends tagged', 'Shoes on']
const CTA_BANNED = /\b(free|prize|prizes|giveaway|win|winner|open bar|drinks?|bottle|vip|rsvp|tickets?|cover|discount|sold|limited|special|guest|host|hosted|live|\d)\b/i
/** A CTA is short dress-up / socialize copy only: <= 40 chars, <= 7 words, letters and light punctuation, no offers / prices / promises. */
export function validateCta(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim()
  if (!s || s.length > 40 || s.split(' ').length > 7) return null
  if (!/^[A-Za-z' ,.!&-]+$/.test(s) || CTA_BANNED.test(s)) return null
  if (!/\b(dress|dressed|fit|wear|crew|friend|friends|link|dance|pull|come|bring|tag|side|style|look)\b/i.test(s)) return null
  return s
}

// ---------- palettes (two schemes each: a = ground / art, b = type / details) ----------
export const PALETTES = {
  tinsel: { label: 'Tinsel red-green + wine & gold', moods: ['christmas', 'winter'], a: ['#1E7B3C', '#F4EAD0', '#14100E', '#D62839', '#F4B41A', '#0F4D26'], b: ['#4A0D1F', '#F6EFDC', '#14100E', '#F4B41A', '#E5116B', '#00BFB3'] },
  carnival: { label: 'Carnival purple + hot pink', moods: ['soca', 'carnival', 'party'], a: ['#6A2CB8', '#F6EFDC', '#14100E', '#FFD400', '#00BFB3', '#FF3D7F'], b: ['#1B1464', '#FFF4E0', '#0E0B10', '#FF3D7F', '#FF8A00', '#00C2A8'] },
  kente: { label: 'Kente green-gold + cocoa', moods: ['afro', 'christmas'], a: ['#0B5D3B', '#F3E6C8', '#120D08', '#F2B705', '#C1272D', '#0E3B2A'], b: ['#3B1F0E', '#FBF1DC', '#120D08', '#F2B705', '#E85D04', '#2A9D8F'] },
  island: { label: 'Island green-yellow-red', moods: ['dancehall', 'reggae', 'soca'], a: ['#007A5E', '#FFF5DA', '#0E0B10', '#FCD116', '#CE1126', '#00A86B'], b: ['#101820', '#FFF5DA', '#0E0B10', '#FCD116', '#FF6F3C', '#2EC4B6'] },
  velvet: { label: 'Velvet wine + blush & gold', moods: ['rnb', 'love', 'lounge'], a: ['#5B0E2D', '#F8E9E4', '#120A0E', '#E8B4BC', '#C9184A', '#3A0A1E'], b: ['#22111A', '#FFF1EC', '#120A0E', '#F4C95D', '#FF4D6D', '#9D4EDD'] },
  sunset: { label: 'Sunset orange + grape', moods: ['summer', 'day', 'afro'], a: ['#F26B38', '#FFF3E2', '#1A0F0A', '#FFD23F', '#EE4266', '#3BCEAC'], b: ['#2B1A4A', '#FFF3E2', '#1A0F0A', '#FFD23F', '#3BCEAC', '#EE4266'] },
  midnight: { label: 'Midnight navy + gold', moods: ['glam', 'nye', 'club'], a: ['#0F1A3D', '#F5EFE0', '#07070C', '#E9B10A', '#3A86FF', '#8338EC'], b: ['#1A1033', '#FFF6E0', '#07070C', '#E9B10A', '#FF006E', '#3A86FF'] },
  spooky: { label: 'Pumpkin + violet', moods: ['halloween'], a: ['#1F0F2E', '#F4E9D8', '#0B070F', '#FF7A00', '#7B2CBF', '#3C1A55'], b: ['#2D1606', '#FFF0DC', '#0B070F', '#FF7A00', '#B8F35A', '#9D4EDD'] },
  clay: { label: 'Clay + sage + sand', moods: ['amapiano', 'house', 'day'], a: ['#2F2A26', '#EFE6D8', '#11100E', '#E07A5F', '#81B29A', '#F2CC8F'], b: ['#3D405B', '#F4F1DE', '#11100E', '#F2CC8F', '#E07A5F', '#81B29A'] },
  oldschool: { label: 'Old-school red + navy', moods: ['hiphop', 'throwback'], a: ['#E63946', '#F1FAEE', '#0D0D0D', '#FFD60A', '#1D3557', '#457B9D'], b: ['#1D3557', '#F1FAEE', '#0D0D0D', '#FFD60A', '#E63946', '#A8DADC'] },
  brunch: { label: 'Teal + apricot', moods: ['day', 'summer', 'lounge'], a: ['#2A9D8F', '#FDF6EC', '#14110F', '#F4A261', '#E76F51', '#264653'], b: ['#264653', '#FDF6EC', '#14110F', '#F4A261', '#E9C46A', '#E76F51'] },
  riso: { label: 'Riso pink + blue', moods: ['party', 'club', 'throwback'], a: ['#FF4F79', '#FFF8F0', '#120E14', '#FFE066', '#3DDC97', '#4361EE'], b: ['#4361EE', '#FFF8F0', '#120E14', '#FFE066', '#FF4F79', '#3DDC97'] },
}
const MOOD_RX = [
  ['christmas', /christmas|xmas|holiday|sweater|santa|winter|snow|jingle|ugly sweater/i], ['halloween', /halloween|spooky|costume|monster/i],
  ['soca', /soca|carnival|fete|j'?ouvert|trini|caribbean|\bmas\b/i], ['dancehall', /dancehall|reggae|yard|jamaica|riddim/i],
  ['afro', /afro|afrobeat|naija|ghana|kente|african|amapiano/i], ['amapiano', /amapiano|deep house|house music/i],
  ['rnb', /r&b|rnb|slow jam|soul/i], ['love', /valentine|love|couples|galentine/i], ['hiphop', /hip ?hop|rap|trap|cypher/i],
  ['throwback', /throwback|old school|90s|80s|retro|classic/i], ['glam', /glam|gala|white party|all white|black tie|nye|new year/i],
  ['summer', /summer|pool|beach|island|tropical|rooftop|patio/i], ['day', /brunch|day party|daytime|afternoon|picnic/i],
  ['lounge', /lounge|wine|cocktail|jazz/i], ['club', /club|rave|warehouse|late night/i],
]
/** Mood tags (never printed) from the idea's own words, the date's season and the venue name. */
export function moodTags(facts, idea = {}) {
  const words = [facts.title, facts.dress_code, idea.title, idea.vibe, idea.why, ...(idea.themes || []), ...(idea.inputs?.genres || []), facts.venue?.name].filter(Boolean).join(' · ')
  const tags = MOOD_RX.filter(([, rx]) => rx.test(words)).map(([k]) => k)
  const m = +String(facts.date || '').slice(5, 7)
  if (m === 12 || m === 1 || m === 2) tags.push('winter'); else if (m >= 6 && m <= 8) tags.push('summer')
  if (m === 12 && !tags.includes('christmas') && /\b(2[0-9]|1[5-9])\b/.test(String(facts.date).slice(8))) tags.push('christmas')
  if (!tags.length) tags.push('party')
  return [...new Set(tags)]
}

// ---------- facts ----------
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n)
/** Validated facts -> { facts, errors } (title + date + venue name are required; the rest optional). */
export function normalizeFacts(raw = {}) {
  const errors = []
  const title = clean(raw.title, 80)
  if (title.length < 2) errors.push('title is required')
  const date = clean(raw.date, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(date + 'T00:00:00Z'))) errors.push('date must be YYYY-MM-DD')
  const time = (t, k) => { const v = clean(t, 5); if (!v) return ''; if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(v)) { errors.push(`${k} must be HH:MM`); return '' } return v.padStart(5, '0') }
  const start_time = time(raw.start_time, 'start_time'), end_time = time(raw.end_time, 'end_time')
  const v = raw.venue && typeof raw.venue === 'object' ? raw.venue : { name: raw.venue }
  const venue = { name: clean(v.name, 60), address: clean(v.address, 90), city: clean(v.city, 40) }
  if (!venue.name) errors.push('venue is required')
  const venue_mode = raw.venue_mode === 'full' && (venue.address || venue.city) ? 'full' : 'name'
  const lineup = (Array.isArray(raw.lineup) ? raw.lineup : []).map(n => clean(typeof n === 'object' ? n?.name : n, 40)).filter(Boolean).slice(0, 6)
  const tickets = clean(raw.tickets, 40), dress_code = clean(raw.dress_code, 40)
  return { facts: { title, date, start_time, end_time, venue, venue_mode, lineup, tickets, dress_code }, errors }
}

// ---------- token check ----------
export const tokens = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9]+/g) || []
/** Allowed tokens per printed field: only the facts (and strings derived from them), the spec's CTA / checklist and LABELS. */
export function allowedTokens(facts, spec = {}) {
  const F = factText(facts)
  const set = (...xs) => new Set(xs.flatMap(tokens))
  const labels = set(...LABELS)
  const t = {
    title: set(F.title), date: set(F.dateLong, F.dateShort, F.wk3, F.md), time: set(F.time, F.start, F.end), venue: set(F.venue),
    address: set(F.address), lineup: set(...F.lineup), tickets: set(F.tickets, 'tickets'), dress_code: set(F.dress, 'dress code'),
    cta: set(spec.cta), checklist: set(...(spec.checklist || []).filter(c => CHECKLIST.includes(c))), label: labels,
  }
  t.extra = new Set([...t.tickets, ...t.dress_code])
  t.when = new Set([...t.date, ...t.time])
  return t
}
/** -> [{ id, field, text, bad: [tokens] }] for every printed item with a token that does not trace to its field. */
export function tokenCheck(items, facts, spec) {
  const allow = allowedTokens(facts, spec)
  const out = []
  for (const it of items) {
    const ok = allow[it.field]
    const bad = tokens(it.text).filter(tk => !ok || !ok.has(tk))
    if (bad.length) out.push({ id: it.id, field: it.field, text: it.text, bad })
  }
  return out
}
/** Deterministic proof: fit (inside the canvas / own box, legible size), contrast, tokens. -> { ok, fit, contrast, tokens } */
export function proofCheck(items, facts, spec, W, H) {
  const fit = [], con = []
  for (const it of items) {
    const b = it.bbox, bx = it.box || b
    if (b.x < -2 || b.y < -2 || b.x + b.w > W + 2 || b.y + b.h > H + 2) fit.push({ id: it.id, text: it.text, why: 'outside the canvas' })
    else if (b.w > bx.w + 2 && it.field !== 'title') fit.push({ id: it.id, text: it.text, why: 'wider than its box' })
    if (it.size < 14) fit.push({ id: it.id, text: it.text, why: `too small (${it.size}px)` })
    if (!hexRgb(it.fill) || !hexRgb(it.bg)) continue
    const c = cr(it.fill, it.bg)
    const big = it.size >= 44 || it.field === 'title'
    const outlined = it.outline && hexRgb(it.outline) && cr(it.fill, it.outline) >= 3
    const need = big ? 3 : 4.5
    if (c < need && !(big && outlined)) con.push({ id: it.id, text: it.text, ratio: Math.round(c * 100) / 100, need })
  }
  const tk = tokenCheck(items, facts, spec)
  return { ok: !fit.length && !con.length && !tk.length, fit, contrast: con, tokens: tk }
}

// ---------- concepts ----------
const NAMES = {
  ballot: ['Pick-a-Side Ballot', 'The Dress-Code Ballot', 'Check the Box'], clothesline: ['Laundry Line-Up', 'Hung Out to Party', 'On the Line'],
  versus: ['Face-Off Split', 'Split Decision', 'Corner to Corner'], riso: ['Two-Ink Riso', 'Moonprint Riso', 'Overprint'],
  editorial: ['Front Page Caps', 'Headline Stack', 'The Big Print'],
}
const PITCH = {
  ballot: 'a tilted paper ballot card with tick boxes and ruled details',
  clothesline: 'name tags pegged on a clothesline over a slanted title banner',
  versus: 'a diagonal two-colour face-off with a starburst in the middle',
  riso: 'a two-ink riso print with a halftone moon on paper',
  editorial: 'huge stacked headline caps on paper with a star badge and ruled rows',
}
const MOOD_FONTS = { soca: 'carnival', dancehall: 'carnival', hiphop: 'street', throwback: 'retro', glam: 'glam', love: 'glam', rnb: 'glam', christmas: 'poster', afro: 'poster', halloween: 'street', amapiano: 'retro', club: 'street', party: 'carnival' }
const TEMPLATE_MOTIFS = { ballot: ['fan', 'rays', 'halftone', 'knit', 'confetti'], clothesline: ['rays', 'stripes', 'knit', 'confetti'], versus: ['halftone', 'stripes', 'confetti', 'paper'], riso: ['paper'], editorial: ['paper'] }
const pick = (arr, r) => arr[Math.floor(r() * arr.length) % arr.length]

function palettesFor(tags) {
  const scored = Object.entries(PALETTES).map(([k, p]) => [k, p.moods.filter(m => tags.includes(m)).length])
  const hit = scored.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k)
  return hit.length ? hit : ['carnival', 'midnight', 'riso', 'sunset']
}

/** The split template needs something on both sides: a face-off or at least two words. */
export const fitsTitle = (template, title) => template !== 'versus' || String(title || '').trim().split(/\s+/).length >= 2
/** Fills defaults and clamps a concept (from Grok or local). Returns null when the template is unknown. */
export function validateConcept(raw, { facts, tags = [], seed = 1 } = {}) {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(TEMPLATES, raw.template) || !fitsTitle(raw.template, facts?.title)) return null
  const r = rng(seed)
  const template = raw.template
  const effect = Object.hasOwn(TITLE_EFFECTS, raw.effect) ? raw.effect : 'house'
  const fonts = Object.hasOwn(FONT_SETS, raw.fonts) ? raw.fonts : (MOOD_FONTS[tags.find(t => MOOD_FONTS[t])] || 'poster')
  let palette, paletteKey = null
  if (typeof raw.palette === 'string' && PALETTES[raw.palette]) { paletteKey = raw.palette; palette = { a: PALETTES[raw.palette].a, b: PALETTES[raw.palette].b } } else if (raw.palette && Array.isArray(raw.palette.a) && Array.isArray(raw.palette.b)) {
    const ok = (l) => l.filter(h => hexRgb(h)).slice(0, 6)
    const a = ok(raw.palette.a), b = ok(raw.palette.b)
    if (a.length >= 4 && b.length >= 4) palette = { a, b }
  }
  if (!palette) { paletteKey = palettesFor(tags)[0]; palette = { a: PALETTES[paletteKey].a, b: PALETTES[paletteKey].b } }
  // the type scheme needs a readable pairing on its own dark ground
  const B = schemeRoles(palette.b)
  if (cr(B.accent, B.deep) < 3 && cr(B.paper, B.deep) < 4.5) { paletteKey = palettesFor(tags)[0]; palette = { a: PALETTES[paletteKey].a, b: PALETTES[paletteKey].b } }
  const motifs = TEMPLATE_MOTIFS[template]
  const motif = MOTIFS.includes(raw.motif) && motifs.includes(raw.motif) ? raw.motif : pick(motifs, r)
  const faceoff = isFaceoff(splitTitle(facts?.title))
  let cta = validateCta(raw.cta) || (CTAS.includes(raw.cta) ? raw.cta : null)
  if (cta && /\bside\b/i.test(cta) && !faceoff) cta = null   // "pick a side" only makes sense for an "A vs B" title
  if (!cta) cta = pick(faceoff ? [CTAS[0], ...CTAS] : CTAS.slice(1), r)
  const checklist = (Array.isArray(raw.checklist) ? raw.checklist : []).filter(c => CHECKLIST.includes(c)).slice(0, 3)
  while (checklist.length < 3) { const c = pick(CHECKLIST, r); if (!checklist.includes(c)) checklist.push(c) }
  const brief = clean(raw.bg?.brief, 220).replace(/\b(text|letters?|words?|typography|logo|title|font)s?\b/gi, '').trim()
  return {
    name: clean(raw.name, 40) || pick(NAMES[template], r), pitch: clean(raw.pitch, 160) || `${PITCH[template]}, ${TITLE_EFFECTS[effect].toLowerCase()} title`,
    template, effect, fonts, palette, palette_key: paletteKey, motif, cta, checklist,
    bg: { ai: raw.bg?.ai === true && !!brief, brief }, seed: Number.isInteger(raw.seed) ? raw.seed >>> 0 : Math.floor(r() * 1e6),
    variant: { tilt: Math.max(-2.4, Math.min(2.4, Number(raw.variant?.tilt ?? (r() * 4 - 2)) || 0)), flip: raw.variant?.flip === true || (raw.variant?.flip == null && r() < 0.5) },
  }
}

/** Avoid lists from the server history (newest first) and/or the client's localStorage: never repeat the last 2 templates / concept names. */
export function avoidFrom(history = [], client = []) {
  const h = [...(Array.isArray(history) ? history : []), ...(Array.isArray(client) ? client : [])].filter(e => e && typeof e === 'object')
  return { templates: [...new Set(h.map(e => e.template).filter(t => Object.hasOwn(TEMPLATES, t)))].slice(0, 2), names: [...new Set(h.map(e => clean(e.name, 40)).filter(Boolean))].slice(0, 2) }
}

/** Local concept engine (no key / Grok failed): n concepts, distinct templates and effects, none of the avoided templates. */
export function localConcepts(facts, { idea = {}, avoid = { templates: [], names: [] }, seed = Date.now(), n = 3 } = {}) {
  const r = rng(seed)
  const tags = moodTags(facts, idea)
  const vs = isFaceoff(splitTitle(facts.title))
  let temps = Object.keys(TEMPLATES).filter(t => !avoid.templates.includes(t) && fitsTitle(t, facts.title))
  temps = temps.sort(() => r() - 0.5)
  if (vs && temps.includes('versus') && r() < 0.6) temps = ['versus', ...temps.filter(t => t !== 'versus')]
  const effects = Object.keys(TITLE_EFFECTS).sort(() => r() - 0.5)
  if (!effects.slice(0, n).includes('house')) effects.splice(Math.floor(r() * n), 0, 'house') // the user's favourite title stays in the mix
  const pals = palettesFor(tags), fontsOrder = [MOOD_FONTS[tags.find(t => MOOD_FONTS[t])] || 'poster', ...Object.keys(FONT_SETS).sort(() => r() - 0.5)]
  const out = []
  for (let i = 0; i < Math.min(n, temps.length); i++) {
    const template = temps[i]
    const effect = effects[i]
    const names = NAMES[template].filter(x => !avoid.names.includes(x))
    out.push(validateConcept({ template, effect, fonts: [...new Set(fontsOrder)][i % Object.keys(FONT_SETS).length], palette: pals[i % pals.length], name: pick(names.length ? names : NAMES[template], r),
      pitch: `${PITCH[template][0].toUpperCase()}${PITCH[template].slice(1)}, ${TITLE_EFFECTS[effect].toLowerCase()} title, ${PALETTES[pals[i % pals.length]].label.toLowerCase()} palette.`,
      checklist: [...CHECKLIST].sort(() => r() - 0.5).slice(0, 3) }, { facts, tags, seed: Math.floor(r() * 1e9) }))
  }
  return out
}

export function conceptPrompt(facts, { tags, avoid }) {
  const F = factText(facts)
  const pal = Object.entries(PALETTES).map(([k, p]) => `${k} (${p.label}; fits ${p.moods.join('/')})`).join('; ')
  return [
    'You are the art director for High Energy Events party flyers. Pitch exactly 3 DIFFERENT flyer concepts for the event below.',
    'Each concept only CHOOSES parameters for our poster templates (we set all text ourselves in real fonts). Never write HTML or new copy.',
    '',
    `Event facts (context only): title "${F.title}"; ${F.dateLong}${F.time ? ', ' + F.time : ''}; venue ${F.venue}${F.lineup.length ? '; entertainers ' + F.lineup.join(', ') : ''}${F.dress ? '; dress code ' + F.dress : ''}.`,
    `Mood tags (steer the look, never printed): ${tags.join(', ')}.`,
    '',
    `Templates: ${Object.entries(TEMPLATES).map(([k, d]) => `${k} = ${d}`).join('; ')}.`,
    `Title effects: ${Object.entries(TITLE_EFFECTS).map(([k, d]) => `${k} = ${d}`).join('; ')}. The admin's favourite is "house".`,
    `Font sets: ${Object.keys(FONT_SETS).join(', ')}. Motifs (calm vector backgrounds): ${MOTIFS.join(', ')}.`,
    `Palettes (two schemes each): ${pal}. You may instead give your own {"a":[6 hex],"b":[6 hex]} (a = ground/art, b = type/details).`,
    `Approved calls to action (pick one or write a <= 6 word dress-up / socialize line with no prices, numbers, offers or promises): ${CTAS.join(' | ')}.`,
    `Checklist items (ballot only): ${CHECKLIST.join(' | ')}.`,
    avoid.templates.length ? `Do NOT use these templates (used on the last flyers): ${avoid.templates.join(', ')}.` : '',
    'Use 3 different templates and at least 2 different title effects. Make them eccentric, specific to this party, and not generic AI-looking.',
    'bg.ai = true only if a calm, TEXTLESS background texture/illustration would help; bg.brief describes it in <= 25 words (no text, no people).',
    '',
    'Reply with JSON only: {"concepts":[{"name":"<= 4 words","pitch":"one line","template":"...","effect":"...","fonts":"...","palette":"key or {a,b}","motif":"...","cta":"...","checklist":["..."],"bg":{"ai":false,"brief":""}}]}',
  ].filter(l => l !== '').join('\n')
}
export function parseConcepts(text) {
  const s = String(text || '')
  const m = s.indexOf('{'), e = s.lastIndexOf('}')
  if (m < 0 || e < m) return []
  try { const j = JSON.parse(s.slice(m, e + 1)); return Array.isArray(j.concepts) ? j.concepts : Array.isArray(j) ? j : [] } catch { return [] }
}
/**
 * ~3 concepts. Grok when callGrok is given and time allows; anything invalid / repeated is replaced from the local engine.
 * -> { concepts, source: 'grok' | 'local' | 'mixed', tags, error? }
 */
export async function pitchConcepts({ facts, idea = {}, avoid = { templates: [], names: [] }, callGrok = null, model, seed = Date.now(), timeoutMs = 25000 }) {
  const tags = moodTags(facts, idea)
  let got = [], error = null
  if (callGrok && timeoutMs >= 4000) {
    try {
      const resp = await callGrok({ model, temperature: 0.9, max_tokens: 1400, messages: [{ role: 'user', content: conceptPrompt(facts, { tags, avoid }) }] }, { timeoutMs })
      got = parseConcepts(resp?.choices?.[0]?.message?.content)
    } catch (e) { error = `${e?.code || 'error'}: ${String(e?.message || e)}`.replace(/Bearer\s+\S+/g, 'Bearer ***').replace(/\bxai-[A-Za-z0-9]{8,}/g, 'xai-***').slice(0, 200) }
  }
  const r = rng(seed)
  const seen = new Set()
  const concepts = []
  for (const raw of got) {
    const c = validateConcept(raw, { facts, tags, seed: Math.floor(r() * 1e9) })
    if (!c || avoid.templates.includes(c.template) || seen.has(c.template)) continue
    seen.add(c.template); concepts.push({ ...c, source: 'grok' })
    if (concepts.length === 3) break
  }
  const fromGrok = concepts.length
  if (concepts.length < 3) {
    for (const c of localConcepts(facts, { idea, avoid: { templates: [...avoid.templates, ...seen], names: avoid.names }, seed: Math.floor(r() * 1e9), n: 3 - concepts.length })) concepts.push({ ...c, source: 'local' })
  }
  return { concepts, source: fromGrok === 0 ? 'local' : fromGrok === concepts.length ? 'grok' : 'mixed', tags, ...(error ? { error } : {}) }
}

/** Prompt for a calm, TEXTLESS background (Grok Imagine /generations, no references). */
export function backgroundPrompt(concept) {
  const A = schemeRoles(concept.palette.a), B = schemeRoles(concept.palette.b)
  return [`Calm, simple background texture for a party poster: ${concept.bg.brief || 'soft abstract shapes'}.`,
    `Flat graphic print style, mostly empty, low detail, big quiet areas, subtle paper grain. Colours only: ${[A.bg, A.s1, A.accent, B.bg, B.accent].join(', ')}.`,
    'ABSOLUTELY NO text, letters, numbers, logos, signs, faces or people. No glow, no neon, no lens flare, no 3D render look.'].join(' ')
}
/** Strips a concept down to what the client may send back (the server re-validates it anyway). */
export function publicConcept(c) {
  const { name, pitch, template, effect, fonts, palette, palette_key, motif, cta, checklist, bg, seed, variant, source } = c
  return { name, pitch, template, effect, fonts, palette, palette_key, motif, cta, checklist, bg, seed, variant, source,
    labels: { template: TEMPLATES[template], effect: TITLE_EFFECTS[effect], palette: palette_key ? PALETTES[palette_key].label : 'custom' } }
}
