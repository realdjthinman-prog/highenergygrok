// Concept flyers (round 7): facts the admin typed -> ~3 pitched concepts -> one validated spec -> flyerTemplates renders it.
// Printed text comes ONLY from the facts (title, date, times, venue name / address, entertainers, tickets, dress code), one short
// call to action from an approved dress-up / socialize list (or a Grok line that passes the same rules) and a handful of row labels.
// Mood words (genres, season, venue type, audience) steer template, palette, fonts and motif but are never printed: tokenCheck()
// proves every printed word traces to an input field or the approved CTA / labels before a flyer is stored.
// Grok (text model) pitches concepts as JSON parameters for the templates (never free HTML); without a key, or if Grok fails or
// returns junk, a local seeded concept engine picks from the same catalogues, so the feature always works.
import { TEMPLATES, TITLE_EFFECTS, FONT_SETS, MOTIFS, LABELS, ART_FRAMES, factText, schemeRoles, cr, hexRgb, rng, splitTitle, isFaceoff } from './flyerTemplates.js'
import { KITS, detectKits, sideKit } from './flyerThemes.js'
import { MEDIUMS, MEDIUM_FIT, KIT_MEDIUMS, KIT_SCENES, ART_ZONES, ANGLE_SCENES } from './flyerArt.js'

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
  sweater: { label: 'Ugly-knit red-green + satin black & gold', moods: ['sweater', 'christmas', 'sexy'], a: ['#0B6B3A', '#F6EAD0', '#140A0A', '#F4C21A', '#C8102E', '#08502B'], b: ['#140A0A', '#F6EAD0', '#0B0709', '#F7C531', '#D7263D', '#6E0B22'] },
  tinsel: { label: 'Tinsel red-green + wine & gold', moods: ['christmas', 'winter', 'sweater'], a: ['#1E7B3C', '#F4EAD0', '#14100E', '#D62839', '#F4B41A', '#0F4D26'], b: ['#4A0D1F', '#F6EFDC', '#14100E', '#F4B41A', '#E5116B', '#00BFB3'] },
  carnival: { label: 'Carnival purple + hot pink', moods: ['soca', 'carnival', 'party'],
     a: ['#6A2CB8', '#F6EFDC', '#14100E', '#FFD400', '#00BFB3', '#FF3D7F'], b: ['#1B1464', '#FFF4E0', '#0E0B10', '#FF3D7F', '#FF8A00', '#00C2A8'] },
  kente: { label: 'Kente green-gold + cocoa', moods: ['afro', 'christmas'], a: ['#0B5D3B', '#F3E6C8', '#120D08', '#F2B705', '#C1272D', '#0E3B2A'], b: ['#3B1F0E', '#FBF1DC', '#120D08', '#F2B705', '#E85D04', '#2A9D8F'] },
  island: { label: 'Island green-yellow-red', moods: ['dancehall', 'reggae', 'soca', 'caribbean'], a: ['#007A5E', '#FFF5DA', '#0E0B10', '#FCD116', '#CE1126', '#00A86B'], b: ['#101820', '#FFF5DA', '#0E0B10', '#FCD116', '#FF6F3C', '#2EC4B6'] },
  velvet: { label: 'Velvet wine + blush & gold', moods: ['rnb', 'love', 'lounge', 'sexy'], a: ['#5B0E2D', '#F8E9E4', '#120A0E', '#E8B4BC', '#C9184A', '#3A0A1E'], b: ['#22111A', '#FFF1EC', '#120A0E', '#F4C95D', '#FF4D6D', '#9D4EDD'] },
  sunset: { label: 'Sunset orange + grape', moods: ['summer', 'day', 'afro'], a: ['#F26B38', '#FFF3E2', '#1A0F0A', '#FFD23F', '#EE4266', '#3BCEAC'], b: ['#2B1A4A', '#FFF3E2', '#1A0F0A', '#FFD23F', '#3BCEAC', '#EE4266'] },
  midnight: { label: 'Midnight navy + gold', moods: ['glam', 'nye', 'club'], a: ['#0F1A3D', '#F5EFE0', '#07070C', '#E9B10A', '#3A86FF', '#8338EC'], b: ['#1A1033', '#FFF6E0', '#07070C', '#E9B10A', '#FF006E', '#3A86FF'] },
  spooky: { label: 'Pumpkin + violet', moods: ['halloween'], a: ['#1F0F2E', '#F4E9D8', '#0B070F', '#FF7A00', '#7B2CBF', '#3C1A55'], b: ['#2D1606', '#FFF0DC', '#0B070F', '#FF7A00', '#B8F35A', '#9D4EDD'] },
  amapiano: { label: 'Sundown terracotta + plum & gold', moods: ['afro', 'amapiano'], a: ['#C2552D', '#F8EBD6', '#170D09', '#F4B41A', '#2E8B6E', '#8E3B1E'], b: ['#2A1035', '#FFF3E0', '#120A14', '#F4B41A', '#FF7A3D', '#3BCEAC'] },
  clay: { label: 'Clay + sage + sand', moods: ['amapiano', 'house', 'day', 'afro'], a: ['#2F2A26', '#EFE6D8', '#11100E', '#E07A5F', '#81B29A', '#F2CC8F'], b: ['#3D405B', '#F4F1DE', '#11100E', '#F2CC8F', '#E07A5F', '#81B29A'] },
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
export function proofCheck(items, facts, spec, W, H, { requireNames = false } = {}) {
  const fit = [], con = []
  // round 10: with custom media every entertainer (and a venue shown as a logo) must still be named: printed, or alt on a named logo
  const missing = []
  if (requireNames) {
    for (const [field, name] of [...(facts.lineup || []).map(n => ['lineup', n]), ['venue', facts.venue?.name || '']].filter(([, n]) => n)) {
      const need = tokens(name)
      const printed = items.some(it => it.field === field && it.text && need.every(t => tokens(it.text).includes(t)))
      const alt = items.some(it => it.field === field && it.media && it.named && tokens(it.alt).join(' ') === need.join(' '))
      if (!printed && !alt) missing.push({ field, name })
    }
  }
  for (const it of items) {
    const b = it.bbox, bx = it.box || b
    if (b.x < -2 || b.y < -2 || b.x + b.w > W + 2 || b.y + b.h > H + 2) fit.push({ id: it.id, text: it.text, why: 'outside the canvas' })
    else if (b.w > bx.w + 2 && it.field !== 'title') fit.push({ id: it.id, text: it.text, why: 'wider than its box' })
    if (it.media) continue
    if (it.size < 14) fit.push({ id: it.id, text: it.text, why: `too small (${it.size}px)` })
    if (!hexRgb(it.fill) || !hexRgb(it.bg)) continue
    const c = cr(it.fill, it.bg)
    const big = it.size >= 44 || it.field === 'title'
    const outlined = it.outline && hexRgb(it.outline) && cr(it.fill, it.outline) >= 3
    const need = big ? 3 : 4.5
    if (c < need && !(big && outlined)) con.push({ id: it.id, text: it.text, ratio: Math.round(c * 100) / 100, need })
  }
  const tk = tokenCheck(items, facts, spec)
  return { ok: !fit.length && !con.length && !tk.length && !missing.length, fit, contrast: con, tokens: tk, missing }
}

// ---------- concepts: angles from the theme ----------
// Each pitch is a theme ANGLE (a hook for this event) and the template is chosen to fit the angle, never rotated at random.
const SIDE_NAME = { sexy: 'Satin', sweater: 'Knit', christmas: 'Tinsel', caribbean: 'Island', carnival: 'Feathers', afro: 'Log Drum', party: 'Disco' }
const themeName = (kits, title) => {
  const th = kits.filter(k => k !== 'party'); if (th.includes('sweater')) return 'Ugly Sweater'
  for (const k of th) { const m = KITS[k].words.exec(String(title || '')); if (m) return m[0].replace(/\b\w/g, c => c.toUpperCase()) }   // the event's own word ("Amapiano", "Soca")
  return th.length ? KITS[th[0]].label : 'Party'
}
export const ANGLES = {
  ballot: { name: () => 'Ballot Box: Pick Your Side', pitch: 'Vote with your outfit: a taped ballot card, each side painted in its own world, ticks, disco ball and the crowd below', score: (c) => (c.vs ? 3 : 0.4) },
  clothesline: { name: (c) => (c.vs ? `${SIDE_NAME[c.sides[0]]} vs ${SIDE_NAME[c.sides[1]]} Showdown` : `Hung Out: ${c.theme} Edition`), pitch: 'The two looks hang on the line with pegs, a VS burst between them and the title on a slanted banner', score: (c) => (c.vs ? 2.6 : 1) + (c.has('sweater') ? 1 : 0) },
  versus: { name: (c) => (c.vs ? `${SIDE_NAME[c.sides[0]]} Meets ${SIDE_NAME[c.sides[1]]}: The Smash` : `${c.theme} Smash`), pitch: 'Two worlds collide on a jagged split with a VS explosion, props in opposite corners and the crowd at the bottom', score: (c) => (c.vs ? 2.8 : 0.3) },
  riso: { name: (c) => `${c.theme} Dance-Off`, pitch: 'Two-ink riso dance floor: disco ball, spotlight beams, giant misprinted title, DJ booth and crowd', score: (c) => 1.6 + (c.has('afro') || c.has('caribbean') || c.has('carnival') ? 1 : 0) },
  editorial: { name: (c) => `${c.theme} Sticker Bomb`, pitch: 'Giant stacked headline with theme bands and die-cut stickers slapped on', score: () => 1.3 },
  ticket: { name: (c) => `Admit One: ${c.theme} Night`, pitch: 'A giant tilted ticket stub over the theme world, date on the stub, disco ball and crowd', score: (c) => 1.5 + (c.has('christmas') ? 0.4 : 0) + (c.vs ? 0 : 0.5) },
  polaroid: { name: (c) => (c.vs ? 'Caught on Camera: Pick a Look' : `${c.theme} Photo Wall`), pitch: 'Taped polaroids of each look with handwritten captions under a big title', score: (c) => 1.4 + (c.vs ? 0.8 : 0) },
  record: { name: (c) => `${c.theme} Mixtape`, pitch: 'The title on a themed record sleeve with the vinyl sliding out and tracklist-style details', score: (c) => 1.1 + (c.has('afro') || c.has('caribbean') || c.has('carnival') ? 1.4 : 0) },
  magazine: { name: (c) => `${c.theme} Cover Story`, pitch: 'A magazine cover: the look is the cover star, facts as cover lines, a seal sticker', score: (c) => 1.3 + (c.has('sexy') ? 1.3 : 0) },
}
const NAMES = Object.fromEntries(Object.keys(TEMPLATES).map(t => [t, [t]]))
const PITCH = Object.fromEntries(Object.entries(ANGLES).map(([t, a]) => [t, a.pitch]))
// title effect preferences by kit (first theme kit wins; the house mix stays in rotation)
const KIT_EFFECTS = { sweater: ['knit', 'house', 'extrude'], christmas: ['tinsel', 'house', 'glitter'], sexy: ['satin', 'glitter', 'brush'], caribbean: ['extrude', 'glitter', 'house'], carnival: ['glitter', 'extrude', 'brush'], afro: ['extrude', 'glitter', 'house'], party: ['house', 'glitter', 'extrude'] }
const MOOD_FONTS = { soca: 'carnival', dancehall: 'carnival', hiphop: 'street', throwback: 'retro', glam: 'glam', love: 'glam', rnb: 'glam', christmas: 'poster', afro: 'poster', halloween: 'street', amapiano: 'retro', club: 'street', party: 'carnival', sweater: 'poster', sexy: 'glam', carnival: 'carnival', caribbean: 'carnival' }
const TEMPLATE_MOTIFS = { ballot: ['rainbow', 'fan', 'rays'], clothesline: ['rays', 'stripes'], versus: ['paper'], riso: ['paper'], editorial: ['paper'], ticket: ['confetti'], polaroid: ['confetti'], record: ['paper'], magazine: ['paper'] }
const pick = (arr, r) => arr[Math.floor(r() * arr.length) % arr.length]

function palettesFor(tags, kits = []) {
  const want = [...kits.filter(k => k !== 'party').flatMap(k => [k, k]), ...tags]
  const scored = Object.entries(PALETTES).map(([k, p]) => [k, p.moods.reduce((a, m) => a + want.filter(w => w === m).length, 0)])
  const hit = scored.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([k]) => k)
  return hit.length ? hit : ['carnival', 'midnight', 'riso', 'sunset']
}

/** Medium scores for a template + kits (frame fit first, then the lead kit, then the other kits). */
function mediumScores(template, kits) {
  const sc = Object.fromEntries(Object.keys(MEDIUMS).map(m => [m, 0]))
  ;(MEDIUM_FIT[template] || []).forEach((m, i) => { sc[m] += 3 - i * 0.6 })
  kits.forEach((k, ki) => (KIT_MEDIUMS[k] || []).forEach((m, i) => { sc[m] += (ki === 0 ? 1.6 : k === 'party' ? 0.4 : 0.7) - i * 0.2 }))
  return sc
}
/** Best medium not in `used` (r adds a little seeded jitter). */
export function pickMedium(template, kits, used = [], r = Math.random) {
  const sc = mediumScores(template, kits)
  return Object.keys(sc).filter(m => !used.includes(m)).map(m => [m, sc[m] + r() * 0.9]).sort((a, b) => b[1] - a[1])[0]?.[0] || 'photo'
}
/** A title effect that sits well on the medium (kit preference first). */
function effectFor(medium, effect, lead) {
  const M = MEDIUMS[medium]; if (!M || M.effects.includes(effect)) return effect
  return (KIT_EFFECTS[lead] || []).find(e => M.effects.includes(e)) || M.effects[0]
}

/** The split template needs something on both sides: a face-off or at least two words. */
export const fitsTitle = (template, title) => template !== 'versus' || String(title || '').trim().split(/\s+/).length >= 2
/** Fills defaults and clamps a concept (from Grok or local). Returns null when the template is unknown. */
export function validateConcept(raw, { facts, tags = [], seed = 1, kits = null, idea = {} } = {}) {
  if (!raw || typeof raw !== 'object' || !Object.hasOwn(TEMPLATES, raw.template) || !fitsTitle(raw.template, facts?.title)) return null
  const r = rng(seed)
  // theme kits: the concept must use the kits this event matches (party is always layered in)
  const detected = kits || detectKits(facts || {}, idea)
  const theme = detected.filter(k => k !== 'party')
  const asked = (Array.isArray(raw.kits) ? raw.kits : []).filter(k => detected.includes(k) && k !== 'party')
  if (theme.length && !asked.length) return null
  const useKits = [...new Set([...asked, ...theme])].concat('party')
  const template = raw.template
  // art medium (round 9): every concept has one; the title effect is nudged to suit it (glitter / extrude over a photo ...)
  const medium = Object.hasOwn(MEDIUMS, raw.medium) ? raw.medium : pickMedium(template, useKits, [], r)
  const effect = effectFor(medium, Object.hasOwn(TITLE_EFFECTS, raw.effect) ? raw.effect : 'house', useKits[0])
  const fonts = Object.hasOwn(FONT_SETS, raw.fonts) ? raw.fonts : (MOOD_FONTS[tags.find(t => MOOD_FONTS[t])] || 'poster')
  let palette, paletteKey = null
  if (typeof raw.palette === 'string' && PALETTES[raw.palette]) { paletteKey = raw.palette; palette = { a: PALETTES[raw.palette].a, b: PALETTES[raw.palette].b } } else if (raw.palette && Array.isArray(raw.palette.a) && Array.isArray(raw.palette.b)) {
    const ok = (l) => l.filter(h => hexRgb(h)).slice(0, 6)
    const a = ok(raw.palette.a), b = ok(raw.palette.b)
    if (a.length >= 4 && b.length >= 4) palette = { a, b }
  }
  if (!palette) { paletteKey = palettesFor(tags, useKits)[0]; palette = { a: PALETTES[paletteKey].a, b: PALETTES[paletteKey].b } }
  // the type scheme needs a readable pairing on its own dark ground
  const B = schemeRoles(palette.b)
  if (cr(B.accent, B.deep) < 3 && cr(B.paper, B.deep) < 4.5) { paletteKey = palettesFor(tags, useKits)[0]; palette = { a: PALETTES[paletteKey].a, b: PALETTES[paletteKey].b } }
  const motifs = TEMPLATE_MOTIFS[template]
  const motif = MOTIFS.includes(raw.motif) && motifs.includes(raw.motif) ? raw.motif : pick(motifs, r)
  const faceoff = isFaceoff(splitTitle(facts?.title))
  let cta = validateCta(raw.cta) || (CTAS.includes(raw.cta) ? raw.cta : null)
  if (cta && /\bside\b/i.test(cta) && !faceoff) cta = null   // "pick a side" only makes sense for an "A vs B" title
  if (!cta) cta = pick(faceoff ? [CTAS[0], ...CTAS] : CTAS.slice(1), r)
  const checklist = (Array.isArray(raw.checklist) ? raw.checklist : []).filter(c => CHECKLIST.includes(c)).slice(0, 3)
  while (checklist.length < 3) { const c = pick(CHECKLIST, r); if (!checklist.includes(c)) checklist.push(c) }
  const brief = clean(raw.art?.brief || raw.bg?.brief, 260).replace(/\b(text|letters?|words?|typography|logos?|titles?|fonts?|signs?|signage|captions?|writing|numbers?)\b/gi, '').replace(/\s+/g, ' ').trim()
  const actx = angleCtx(facts, useKits)
  return {
    name: clean(raw.name, 40) || ANGLES[template].name(actx), pitch: clean(raw.pitch, 160) || `${ANGLES[template].pitch}; ${TITLE_EFFECTS[effect].toLowerCase()} title`,
    template, medium, effect, fonts, palette, palette_key: paletteKey, motif, cta, checklist, kits: useKits,
    bg: { ai: raw.bg?.ai !== false && raw.art?.ai !== false && ART_FRAMES.includes(template), brief }, seed: Number.isInteger(raw.seed) ? raw.seed >>> 0 : Math.floor(r() * 1e6),
    variant: { tilt: Math.max(-2.4, Math.min(2.4, Number(raw.variant?.tilt ?? (r() * 4 - 2)) || 0)), flip: raw.variant?.flip === true || (raw.variant?.flip == null && r() < 0.5) },
  }
}

/** Avoid lists from the server history (newest first) and/or the client's localStorage: never repeat the last 2 templates / concept names. */
export function avoidFrom(history = [], client = []) {
  const h = [...(Array.isArray(history) ? history : []), ...(Array.isArray(client) ? client : [])].filter(e => e && typeof e === 'object')
  return { templates: [...new Set(h.map(e => e.template).filter(t => Object.hasOwn(TEMPLATES, t)))].slice(0, 2), names: [...new Set(h.map(e => clean(e.name, 40)).filter(Boolean))].slice(0, 2), mediums: [...new Set(h.map(e => e.medium).filter(m => Object.hasOwn(MEDIUMS, m)))].slice(0, 2) }
}

function angleCtx(facts, kits) {
  const g = splitTitle(facts?.title), vs = isFaceoff(g), th = kits.filter(k => k !== 'party')
  let sa = vs ? sideKit(g[0].t) || th[0] || 'party' : th[0] || 'party', sb = vs ? sideKit(g[2].t) : null
  if (!sb || sb === sa) sb = th.find(k => k !== sa) || 'party'
  return { vs, kits, sides: [sa, sb], theme: themeName(kits, facts?.title), has: (k) => kits.includes(k) }
}
/** Local concept engine (no key / Grok failed): n concepts from the THEME. Angles are scored for this event (face-off, kits), the best
 * distinct templates win (with a little seeded jitter so the same input does not always give the same three), avoided templates never. */
export function localConcepts(facts, { idea = {}, avoid = { templates: [], names: [] }, seed = Date.now(), n = 3 } = {}) {
  const r = rng(seed)
  const tags = moodTags(facts, idea)
  const kits = detectKits(facts, idea)
  const c = angleCtx(facts, kits)
  const ranked = Object.keys(TEMPLATES).filter(t => !avoid.templates.includes(t) && fitsTitle(t, facts.title))
    .map(t => [t, ANGLES[t].score(c) + r() * 1.5]).sort((a, b) => b[1] - a[1]).map(([t]) => t)
  const lead = kits.find(k => k !== 'party') || 'party'
  const effs = [...new Set([...KIT_EFFECTS[lead], ...(KIT_EFFECTS[c.sides[1]] || []), 'house', 'glitter', 'extrude'])]
  const pals = palettesFor(tags, kits)
  const fontsOrder = [...new Set([MOOD_FONTS[lead] || 'poster', MOOD_FONTS[tags.find(t => MOOD_FONTS[t])] || 'carnival', ...Object.keys(FONT_SETS)])]
  const out = [], usedM = [...(avoid.mediums || [])], usedE = []
  for (let i = 0; i < Math.min(n, ranked.length); i++) {
    const template = ranked[i]
    const theme = kits.filter(k => k !== 'party')
    const rot = theme.length ? [...theme.slice(i % theme.length), ...theme.slice(0, i % theme.length)] : []
    const medium = pickMedium(template, rot.length ? [...rot, 'party'] : kits, usedM, r); usedM.push(medium)
    const pref = [...new Set([...(KIT_EFFECTS[rot[0] || lead] || []), ...effs])].filter(e => MEDIUMS[medium].effects.includes(e))
    const effect = pref.find(e => !usedE.includes(e)) || pref[0] || MEDIUMS[medium].effects[0]; usedE.push(effect)
    out.push(validateConcept({ template, medium, effect, fonts: fontsOrder[i % fontsOrder.length], palette: pals[i % Math.min(2, pals.length)], kits: rot,
      checklist: [...CHECKLIST].sort(() => r() - 0.5).slice(0, 3) }, { facts, tags, kits, seed: Math.floor(r() * 1e9) }))
  }
  // the admin's favourite "house" title stays in the mix whenever a pitched medium can carry it
  const got = out.filter(Boolean)
  if (got.length > 1 && !got.some(c => c.effect === 'house')) { const h = got.slice(1).find(c => MEDIUMS[c.medium].effects.includes('house')); if (h) h.effect = 'house' }
  return got
}

export function conceptPrompt(facts, { tags, avoid, kits = detectKits(facts) }) {
  avoid = { templates: [], names: [], ...avoid }
  const F = factText(facts)
  const c = angleCtx(facts, kits)
  const pal = Object.entries(PALETTES).map(([k, p]) => `${k} (${p.label}; fits ${p.moods.join('/')})`).join('; ')
  return [
    'You are the art director for High Energy Events party flyers. Pitch exactly 3 DIFFERENT flyer concepts for the event below.',
    'Each concept only CHOOSES parameters for our poster frames and an art medium (we set all text ourselves in real fonts on top of the art). Never write HTML or new copy.',
    '',
    `Event facts (context only): title "${F.title}"; ${F.dateLong}${F.time ? ', ' + F.time : ''}; venue ${F.venue}${F.lineup.length ? '; entertainers ' + F.lineup.join(', ') : ''}${F.dress ? '; dress code ' + F.dress : ''}.`,
    `Mood tags (steer the look, never printed): ${tags.join(', ')}.`,
    `Theme kits this event matches (vector props + textures we draw): ${kits.map(k => `${k} (${KITS[k].label})`).join(', ')}. Every concept MUST list in "kits" the theme kits it leans on (at least one of: ${kits.filter(k => k !== 'party').join(', ') || 'party'}); the party kit (crowd, DJ booth, disco ball, mic, bursts) is always added.`,
    c.vs ? `This is a face-off title: side 1 = ${c.sides[0]} world, side 2 = ${c.sides[1]} world. Make the two sides clearly contrast (e.g. glam satin + lipstick vs loud tacky knit + pompoms).` : '',
    'Each of the 3 pitches needs a DIFFERENT theme angle (a hook for THIS event, e.g. "Ballot Box: pick your side", "Knit vs Satin showdown", "Ugly Sweater Dance-Off"), and the template must fit the angle. It has to read as a fun party flyer at thumbnail size.',
    '',
    `Templates: ${Object.entries(TEMPLATES).map(([k, d]) => `${k} = ${d}`).join('; ')}.`,
    `Title effects: ${Object.entries(TITLE_EFFECTS).map(([k, d]) => `${k} = ${d}`).join('; ')}. The admin's favourite is "house".`,
    `Font sets: ${Object.keys(FONT_SETS).join(', ')}. Motifs (calm vector backgrounds): ${MOTIFS.join(', ')}.`,
    `Palettes (two schemes each): ${pal}. You may instead give your own {"a":[6 hex],"b":[6 hex]} (a = ground/art, b = type/details).`,
    `Approved calls to action (pick one or write a <= 6 word dress-up / socialize line with no prices, numbers, offers or promises): ${CTAS.join(' | ')}.`,
    `Checklist items (ballot only): ${CHECKLIST.join(' | ')}.`,
    avoid.templates.length ? `Do NOT use these templates (used on the last flyers): ${avoid.templates.join(', ')}.` : '',
    avoid.mediums?.length ? `Avoid these mediums (used on the last flyers): ${avoid.mediums.join(', ')}.` : '',
    'Use 3 different templates and at least 2 different title effects (knit for sweaters, tinsel for Christmas, satin for sexy, house = the admin favourite gold-glitter mix). Specific to this party, playful, not generic AI-looking.',
    '',
    `Art mediums (the background + hero art is generated by an image model in this medium; our type sits on top): ${Object.entries(MEDIUMS).map(([k, m]) => `${k} = ${m.label}`).join('; ')}.`,
    'Each of the 3 concepts MUST use a DIFFERENT medium that suits its angle and frame. No cartoon or flat vector-illustration look: think real photo shoots, film stills, paint, 3D, collage, print.',
    'art.brief = the scene for the image model in <= 40 words: real objects / outfits / setting from the theme kits (dress-up + socialising, sexy only when the event implies it, always tasteful), calm and uncluttered, NO text or lettering of any kind.',
    '',
    'Reply with JSON only: {"concepts":[{"name":"the angle, <= 6 words","pitch":"one line","kits":["..."],"template":"...","effect":"...","fonts":"...","palette":"key or {a,b}","motif":"...","cta":"...","checklist":["..."],"medium":"...","art":{"brief":"..."}}]}',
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
  const kits = detectKits(facts, idea)
  let got = [], error = null
  if (callGrok && timeoutMs >= 4000) {
    try {
      const resp = await callGrok({ model, temperature: 0.9, max_tokens: 1400, messages: [{ role: 'user', content: conceptPrompt(facts, { tags, avoid, kits }) }] }, { timeoutMs })
      got = parseConcepts(resp?.choices?.[0]?.message?.content)
    } catch (e) { error = `${e?.code || 'error'}: ${String(e?.message || e)}`.replace(/Bearer\s+\S+/g, 'Bearer ***').replace(/\bxai-[A-Za-z0-9]{8,}/g, 'xai-***').slice(0, 200) }
  }
  const r = rng(seed)
  const seen = new Set()
  const concepts = []
  for (const raw of got) {
    const c = validateConcept(raw, { facts, tags, kits, seed: Math.floor(r() * 1e9) })
    if (!c || avoid.templates.includes(c.template) || seen.has(c.template)) continue
    const usedM = [...(avoid.mediums || []), ...concepts.map(x => x.medium)]
    if (usedM.includes(c.medium)) { c.medium = pickMedium(c.template, c.kits, usedM, r); c.effect = effectFor(c.medium, c.effect, c.kits[0]) }
    seen.add(c.template); concepts.push({ ...c, source: 'grok' })
    if (concepts.length === 3) break
  }
  const fromGrok = concepts.length
  if (concepts.length < 3) {
    for (const c of localConcepts(facts, { idea, avoid: { templates: [...avoid.templates, ...seen], names: avoid.names, mediums: [...(avoid.mediums || []), ...concepts.map(x => x.medium)] }, seed: Math.floor(r() * 1e9), n: 3 - concepts.length })) concepts.push({ ...c, source: 'local' })
  }
  return { concepts, source: fromGrok === 0 ? 'local' : fromGrok === concepts.length ? 'grok' : 'mixed', tags, kits, ...(error ? { error } : {}) }
}

/** Grok Imagine prompt for a concept's art (round 9): medium + scene (theme kits, face-off sides) + the frame's calm zones + palette.
 * Always textless; the title and facts are set by us on top. */
export function artPrompt(concept, facts = {}) {
  const M = MEDIUMS[concept.medium] || MEDIUMS.photo
  const A = schemeRoles(concept.palette.a), B = schemeRoles(concept.palette.b)
  const kits = (concept.kits || ['party']).filter(k => KIT_SCENES[k])
  const c = angleCtx(facts, concept.kits || ['party'])
  const split = c.vs && ['versus', 'ballot', 'clothesline', 'polaroid', 'magazine'].includes(concept.template)
  const party = M.still ? KIT_SCENES.partyStill : KIT_SCENES.party
  const scene = split ? [`Left side: ${KIT_SCENES[c.sides[0]]}.`, `Right side: ${KIT_SCENES[c.sides[1]]}.`, `Around them: ${party}.`]
    : [...kits.filter(k => k !== 'party').slice(0, 2).map(k => `${KIT_SCENES[k]}.`), `${party}.`]
  return [`${M.look[0].toUpperCase()}${M.look.slice(1)}.`,
    `Scene for a party flyer: ${concept.bg?.brief || ANGLE_SCENES[concept.template] || 'the party'}.`, ...scene,
    `Composition: ${ART_ZONES[concept.template] || 'keep the top and bottom calm'}.`,
    M.duotone ? 'Black and white only.' : `Colour grade toward ${[A.bg, A.accent, B.accent, B.bg].join(', ')}.`,
    'Calm and clean: a few large subjects, no clutter. Fun, dressed-up and social, a party people want to be at.',
    'Not AI-looking: real materials and light, natural imperfections, no plastic sheen, no over-smoothing, no fantasy glow. Only things from this party theme, no unrelated objects or places.',
    concept.kits?.includes('sexy') ? 'Sexy but tasteful: no nudity, no explicit poses.' : '',
    'ABSOLUTELY NO text, letters, numbers, logos, signs, labels, watermarks or writing anywhere in the image.'].filter(Boolean).join(' ')
}
/** Prompt for the Imagine background: the medium art prompt, or (legacy concepts without a medium) a calm textless texture. */
export function backgroundPrompt(concept, facts = {}) {
  if (MEDIUMS[concept.medium]) return artPrompt(concept, facts)
  const A = schemeRoles(concept.palette.a), B = schemeRoles(concept.palette.b)
  return [`Calm, simple background texture for a party poster: ${concept.bg.brief || 'soft abstract shapes'}.`,
    `Flat graphic print style, mostly empty, low detail, big quiet areas, subtle paper grain. Colours only: ${[A.bg, A.s1, A.accent, B.bg, B.accent].join(', ')}.`,
    'ABSOLUTELY NO text, letters, numbers, logos, signs, faces or people. No glow, no neon, no lens flare, no 3D render look.'].join(' ')
}
/** Strips a concept down to what the client may send back (the server re-validates it anyway). */
export function publicConcept(c) {
  const { name, pitch, template, medium, effect, fonts, palette, palette_key, motif, cta, checklist, kits, bg, seed, variant, source } = c
  return { name, pitch, template, medium, effect, fonts, palette, palette_key, motif, cta, checklist, kits, bg, seed, variant, source,
    labels: { template: TEMPLATES[template], medium: MEDIUMS[medium]?.label || null, effect: TITLE_EFFECTS[effect], palette: palette_key ? PALETTES[palette_key].label : 'custom', kits: (kits || []).filter(k => k !== 'party' && KITS[k]).map(k => KITS[k].label) } }
}
