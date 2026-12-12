// Theme kits for concept flyers (round 8, user on PR #128: "not sweater or christmas themed", "not even party themed", "not sexy",
// "not fun"). A kit is a small set of bold vector props + textures + a band pattern, picked from the event's own words (title, themes,
// vibe, genres, dress code, venue name). Every concept MUST use the kits its event matches (validateConcept rejects one without), and
// the party kit (crowd, DJ booth, disco ball, mic, bursts) is always layered in. Props are drawn in a 100-unit box and placed with
// place(); they are pure shapes (no letters), so they never affect the printed-text proof. Rich but calm: few big props, not many tiny.
// Extending: add a kit to KITS (words regex + props) and, if it needs new art, a drawer to PROPS.
const r1 = (n) => Math.round(n * 10) / 10

// ---------- detection ----------
export const KITS = {
  sweater: { label: 'Ugly Sweater', words: /\b(sweaters?|knits?|knitted|ugly|fair ?isle|cardigans?|jumpers?|pompoms?)\b/i, hero: ['sweaterUgly'], props: ['snowflake', 'reindeer', 'pompom'], band: 'knit', texture: 'knit', side: 'knit' },
  christmas: { label: 'Christmas', words: /\b(christmas|xmas|x-mas|holidays?|santa|jingle|mistletoe|noel|sleigh|elf|elves|snow|winter wonderland|tinsel|ornaments?|reindeer)\b/i, hero: ['ornaments'], props: ['ornament', 'gifttag', 'candycane'], band: 'lights', texture: 'tinsel', side: 'tinsel' },
  sexy: { label: 'Sexy', words: /\b(sexy|sultry|glam|glamou?r|lingerie|silk|satin|lipstick|heels|stilettos?|seduc\w*|naughty|all black|black tie|valentines?|date night|grown (and|&) sexy|red carpet|bad (and|&) boujee|boujee)\b/i, hero: ['heel', 'satinTop'], props: ['kiss', 'heel', 'sparkle'], band: 'satin', texture: 'satin', side: 'satin' },
  caribbean: { label: 'Caribbean', words: /\b(caribbean|dancehall|reggae|soca|calypso|island|islands|jerk|yard|riddim|kompa|zouk|bashment|jamaica\w*|trini\w*|haiti\w*|bajan|vincy|grenad\w*)\b/i, hero: ['speakers'], props: ['palm', 'speakers'], band: 'flag', texture: null, side: 'flag' },
  carnival: { label: 'Carnival', words: /\b(soca|carnival|fete|fetes|j'?ouvert|mas|feathers?|road march|wine and jam)\b/i, hero: ['feathers'], props: ['feather', 'sparkle'], band: 'sequin', texture: null, side: 'sequin' },
  afro: { label: 'Afro', words: /\b(amapiano|afro ?beats?|afrobeat|afro ?house|afro|gqom|log ?drum|naija|ghana\w*|kente|afropop|piano night)\b/i, hero: ['keys', 'logdrum'], props: ['shaker', 'logdrum'], band: 'geo', texture: null, side: 'geo' },
  party: { label: 'Party', words: /./, hero: ['disco', 'booth'], props: ['disco', 'mic', 'burst'], band: 'crowd', texture: 'glitter', side: 'disco' },
}
/** Side words in "A vs B" titles that map to a kit (so each side gets its own world). */
const SIDE_WORDS = [['sexy', /sexy|glam|naughty|satin|silk|classy|fancy|bougie|boujee|grown/i], ['sweater', /ugly|tacky|knit|cozy|sweater/i], ['christmas', /nice|jolly|merry|elf|santa/i], ['carnival', /soca|mas|feather/i], ['afro', /afro|amapiano|piano/i], ['caribbean', /dancehall|reggae|island|yard/i]]
export const sideKit = (word) => (SIDE_WORDS.find(([, rx]) => rx.test(String(word || ''))) || [null])[0]

/** Kits for an event (most specific first, 'party' always last). Words never get printed. */
export function detectKits(facts = {}, idea = {}) {
  const words = [facts.title, facts.dress_code, facts.venue?.name, idea.title, idea.vibe, idea.why, ...(idea.themes || []), ...(idea.inputs?.genres || []), ...(idea.genres || [])].filter(Boolean).join(' · ')
  const out = Object.keys(KITS).filter(k => k !== 'party' && KITS[k].words.test(words))
  if (out.includes('sweater') && !out.includes('christmas') && /\b(ugly|christmas|holiday|xmas)\b/i.test(words + ' ' + facts.date)) out.push('christmas')
  if (out.includes('sweater') && !out.includes('christmas')) { const m = +String(facts.date || '').slice(5, 7); if (m === 12 || m === 11 || m === 1) out.push('christmas') }
  if (!out.length) { const m = +String(facts.date || '').slice(5, 7), d = +String(facts.date || '').slice(8, 10); if (m === 12 && d >= 10 && d <= 31) out.push('christmas') }
  return [...new Set(out), 'party']
}

// ---------- defs (patterns, gradients, filters) ----------
export function themeDefs(seed = 7) {
  const glints = []
  return [
    // soft drop shadow for cards / props / stickers
    `<filter id="drop" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur in="SourceAlpha" stdDeviation="7"/><feOffset dx="8" dy="12" result="o"/><feFlood flood-color="#0E0B10" flood-opacity="0.45"/><feComposite in2="o" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`,
    `<filter id="dropS" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur in="SourceAlpha" stdDeviation="3.5"/><feOffset dx="4" dy="6" result="o"/><feFlood flood-color="#0E0B10" flood-opacity="0.5"/><feComposite in2="o" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`,
    // gold glitter: gradient + visible flakes (light and dark specks on a tile) + gloss band; sparkle glints are drawn as stars on top
    `<linearGradient id="goldG" x1="0" y1="0" x2="0.25" y2="1"><stop offset="0" stop-color="#FFF4B8"/><stop offset=".35" stop-color="#F7C531"/><stop offset=".55" stop-color="#C98A06"/><stop offset=".8" stop-color="#F2B705"/><stop offset="1" stop-color="#FFE27A"/></linearGradient>`,
    `<pattern id="flake" width="13" height="13" patternUnits="userSpaceOnUse"><circle cx="2" cy="3" r="1.6" fill="#FFFBE6"/><circle cx="8.5" cy="1.5" r="1.1" fill="#8A5600"/><circle cx="6" cy="8" r="1.5" fill="#FFF0A8"/><circle cx="11.5" cy="10" r="1.2" fill="#A86A00"/><circle cx="2.5" cy="11" r="0.9" fill="#FFFFFF"/><circle cx="11" cy="5.5" r="0.8" fill="#FFFFFF"/></pattern>`,
    `<linearGradient id="gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.55"/><stop offset="0.42" stop-color="#FFFFFF" stop-opacity="0.12"/><stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>`,
    // satin: deep wine -> lipstick -> pale highlight streak -> lipstick -> wine
    `<linearGradient id="satinG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A0718"/><stop offset=".28" stop-color="#B3122E"/><stop offset=".4" stop-color="#FF8FA3"/><stop offset=".47" stop-color="#D7263D"/><stop offset=".72" stop-color="#7A0C25"/><stop offset=".86" stop-color="#E0445C"/><stop offset="1" stop-color="#3A0718"/></linearGradient>`,
    `<linearGradient id="satinBlack" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0B0709"/><stop offset=".35" stop-color="#2A1A22"/><stop offset=".45" stop-color="#6E5560"/><stop offset=".55" stop-color="#2A1A22"/><stop offset="1" stop-color="#0B0709"/></linearGradient>`,
    // tinsel: silver-red metallic with fine streaks
    `<linearGradient id="tinselG" x1="0" y1="0" x2="1" y2="0.3"><stop offset="0" stop-color="#E9EEF5"/><stop offset=".2" stop-color="#9AA6B8"/><stop offset=".35" stop-color="#FFFFFF"/><stop offset=".55" stop-color="#B8C2D2"/><stop offset=".75" stop-color="#F4F7FB"/><stop offset="1" stop-color="#8E9AAE"/></linearGradient>`,
    `<pattern id="streak" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform="rotate(62)"><rect width="1.4" height="9" fill="#FFFFFF" opacity="0.8"/><rect x="4.5" width="1" height="9" fill="#5B6577" opacity="0.5"/></pattern>`,
    `<radialGradient id="silverBall" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".35" stop-color="#C9D1DD"/><stop offset="1" stop-color="#5E6878"/></radialGradient>`,
    `<pattern id="halftone" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(22)"><circle cx="7" cy="7" r="3.1" fill="#0E0B10"/></pattern>`,
    `<pattern id="halftoneW" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(22)"><circle cx="7" cy="7" r="2.6" fill="#FFFFFF"/></pattern>`,
    `<pattern id="perf" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="11" cy="11" r="5" fill="#0E0B10"/></pattern>`,
    `<linearGradient id="fadeDown" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.55"/></linearGradient>`,
    `<radialGradient id="spot" cx="0.5" cy="0" r="1"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.38"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></radialGradient>`,
    ...glints,
  ].join('')
}
/** Knit stitch pattern in two tones (V stitches like a real sweater); returns { id, def }. */
export function knitPattern(id, base, light, dark, size = 16) {
  const s = size, h = s * 1.1
  const v = (x, col) => `<ellipse cx="${r1(x + s * 0.27)}" cy="${r1(h * 0.5)}" rx="${r1(s * 0.2)}" ry="${r1(h * 0.42)}" transform="rotate(-28 ${r1(x + s * 0.27)} ${r1(h * 0.5)})" fill="${col}"/><ellipse cx="${r1(x + s * 0.73)}" cy="${r1(h * 0.5)}" rx="${r1(s * 0.2)}" ry="${r1(h * 0.42)}" transform="rotate(28 ${r1(x + s * 0.73)} ${r1(h * 0.5)})" fill="${col}"/>`
  return { id, def: `<pattern id="${id}" width="${r1(s)}" height="${r1(h)}" patternUnits="userSpaceOnUse"><rect width="${r1(s)}" height="${r1(h)}" fill="${dark}"/>${v(0, base)}<path d="M${r1(s * 0.27)},${r1(h * 0.18)} l0,${r1(h * 0.5)}" stroke="${light}" stroke-width="${r1(s * 0.06)}" opacity="0.6"/><path d="M${r1(s * 0.73)},${r1(h * 0.18)} l0,${r1(h * 0.5)}" stroke="${light}" stroke-width="${r1(s * 0.06)}" opacity="0.6"/></pattern>` }
}

// ---------- placement helpers ----------
/** Places 100-unit art at (cx, cy) with size px (width of the 100 box), rotation deg; shadow adds the drop filter. */
export function place(svg100, cx, cy, size, rot = 0, { shadow = false, flip = false } = {}) {
  const k = size / 100
  return `<g transform="translate(${r1(cx)},${r1(cy)}) rotate(${r1(rot)}) scale(${flip ? -k : k},${r1(k * 1000) / 1000}) translate(-50,-50)"${shadow ? ' filter="url(#dropS)"' : ''}>${svg100}</g>`
}
export function star4(cx, cy, r, fill = '#FFFFFF', thin = 0.22) {
  const t = r * thin
  return `<path d="M${r1(cx)},${r1(cy - r)} Q${r1(cx + t)},${r1(cy - t)} ${r1(cx + r)},${r1(cy)} Q${r1(cx + t)},${r1(cy + t)} ${r1(cx)},${r1(cy + r)} Q${r1(cx - t)},${r1(cy + t)} ${r1(cx - r)},${r1(cy)} Q${r1(cx - t)},${r1(cy - t)} ${r1(cx)},${r1(cy - r)}Z" fill="${fill}"/>`
}
/** Star glints scattered over a box (sparkle that reads as sparkle: a few big crisp stars, a few small, plus tiny dots). */
export function glints(rand, box, n = 8, color = '#FFFFFF') {
  const out = []
  for (let i = 0; i < n; i++) {
    const x = box.x + rand() * box.w, y = box.y + rand() * box.h
    const r = (i < 3 ? 0.24 : 0.1) * Math.min(box.h, 260) * (0.7 + rand() * 0.6)
    out.push(star4(x, y, r, color), `<circle cx="${r1(x)}" cy="${r1(y)}" r="${r1(r * 0.16)}" fill="${color}"/>`)
  }
  return out.join('')
}
export function burstPts(cx, cy, ro, ri, n, rot = 0, jag = null) {
  const pts = []
  for (let i = 0; i < n * 2; i++) { const a = rot + (Math.PI * i) / n; const r = i % 2 ? ri * (jag ? 0.85 + jag() * 0.3 : 1) : ro * (jag ? 0.85 + jag() * 0.3 : 1); pts.push(`${r1(cx + Math.cos(a) * r)},${r1(cy + Math.sin(a) * r)}`) }
  return pts.join(' ')
}
/** A strip of masking tape (semi-opaque, torn ends). */
export function tape(cx, cy, w, h, rot = 0, color = '#F3E9C8') {
  const zz = (x, up) => { let d = ''; const n = 5; for (let i = 0; i <= n; i++) d += ` L${r1(x + (i % 2 ? 3 : -3) * (up ? 1 : -1))},${r1(-h / 2 + (h * i) / n)}`; return d }
  return `<g transform="translate(${r1(cx)},${r1(cy)}) rotate(${r1(rot)})" opacity="0.88"><path d="M${r1(-w / 2)},${r1(-h / 2)} L${r1(w / 2)},${r1(-h / 2)}${zz(w / 2, true)} L${r1(-w / 2)},${r1(h / 2)}${zz(-w / 2, false).replace(/L([-\d.]+),([-\d.]+)/g, (m, a, b) => `L${a},${r1(-b)}`)}Z" fill="${color}"/><rect x="${r1(-w / 2)}" y="${r1(-h / 2)}" width="${r1(w)}" height="${r1(h * 0.18)}" fill="#FFFFFF" opacity="0.35"/></g>`
}
/** Clothes peg (wood) */
export function peg(cx, cy, s = 1, rot = 0) {
  return `<g transform="translate(${r1(cx)},${r1(cy)}) rotate(${r1(rot)}) scale(${s})" filter="url(#dropS)"><rect x="-9" y="-26" width="18" height="52" rx="4" fill="#C98F55" stroke="#5A3A1C" stroke-width="2"/><rect x="-9" y="-4" width="18" height="8" fill="#9C9EA6"/><line x1="0" y1="-24" x2="0" y2="24" stroke="#5A3A1C" stroke-width="1.6"/></g>`
}

// ---------- props (100-unit box, centred on 50,50) ----------
const PX = (bits, x0, y0, cell, col) => bits.flatMap((row, j) => [...row].map((c, i) => (c === '1' ? `<rect x="${r1(x0 + i * cell)}" y="${r1(y0 + j * cell)}" width="${r1(cell + 0.2)}" height="${r1(cell + 0.2)}" fill="${col}"/>` : ''))).join('')
const FLAKE = ['0001000', '0101010', '0011100', '1111111', '0011100', '0101010', '0001000']
const DEER = ['101000000', '010000000', '011000011', '001111110', '001111110', '001000010', '001000010']
const BODY = 'M22,12 L38,5 Q50,14 62,5 L78,12 L98,36 L85,47 L78,40 L78,96 L22,96 L22,40 L15,47 L2,36 Z'
const VBODY = 'M24,10 L40,5 L50,34 L60,5 L76,10 L96,38 L84,48 L76,40 L74,96 L26,96 L24,40 L16,48 L4,38 Z'
let UID = 0
const uid = (p) => `${p}${++UID}`
export const PROPS = {
  sweaterUgly: (c = {}) => {
    const red = c.red || '#C8102E', green = c.green || '#0B6B3A', cream = c.cream || '#F6EAD0', gold = c.gold || '#F4B41A', id = uid('sw'), kp = knitPattern(uid('kn'), red, '#FF6B7D', '#8E0B20', 5)
    return `<defs><clipPath id="${id}"><path d="${BODY}"/></clipPath>${kp.def}</defs><path d="${BODY}" fill="url(#${kp.id})" stroke="#140A0A" stroke-width="2.4" stroke-linejoin="round"/>` +
      `<g clip-path="url(#${id})"><rect x="0" y="26" width="100" height="12" fill="${green}"/>${[...Array(12)].map((_, i) => `<path d="M${i * 9 - 2},28 l4.5,4 l4.5,-4" fill="none" stroke="${cream}" stroke-width="2"/>`).join('')}` +
      `${[...Array(13)].map((_, i) => `<rect x="${i * 8}" y="40" width="3.5" height="3.5" fill="${cream}"/>`).join('')}${PX(FLAKE, 39, 52, 3.1, cream)}${PX(DEER, 6, 56, 2.2, cream)}${PX(DEER.map(r => [...r].reverse().join('')), 74, 56, 2.2, cream)}` +
      `<rect x="0" y="80" width="100" height="10" fill="${green}"/>${[...Array(14)].map((_, i) => `<rect x="${i * 7.5 + 1}" y="83" width="4" height="4" fill="${i % 2 ? gold : cream}" transform="rotate(45 ${i * 7.5 + 3} 85)"/>`).join('')}` +
      `<rect x="0" y="90" width="100" height="6" fill="${green}"/>${[...Array(25)].map((_, i) => `<line x1="${i * 4}" y1="90" x2="${i * 4}" y2="96" stroke="#062E19" stroke-width="1"/>`).join('')}</g>` +
      `<path d="M38,5 Q50,14 62,5" fill="none" stroke="${green}" stroke-width="5"/>` +
      [[30, 22, gold], [70, 22, '#2EC4B6'], [50, 47, '#FF3D7F']].map(([x, y, col]) => `<circle cx="${x}" cy="${y}" r="5" fill="${col}" stroke="#140A0A" stroke-width="1.6" stroke-dasharray="2 1.2"/>`).join('')
  },
  satinTop: (c = {}) => {
    const id = uid('st')
    return `<defs><clipPath id="${id}"><path d="${VBODY}"/></clipPath></defs><path d="${VBODY}" fill="url(#satinG)" stroke="#140A0A" stroke-width="2.4" stroke-linejoin="round"/>` +
      `<g clip-path="url(#${id})"><path d="M10,96 Q40,40 90,20" fill="none" stroke="#FFFFFF" stroke-width="5" opacity="0.18"/><path d="M30,96 Q55,55 96,46" fill="none" stroke="#FFFFFF" stroke-width="2.5" opacity="0.22"/>${[...Array(26)].map((_, i) => `<circle cx="${(i * 37) % 90 + 6}" cy="${(i * 53) % 55 + 40}" r="${i % 3 ? 0.9 : 1.6}" fill="#FFE27A"/>`).join('')}</g>` +
      `<path d="M40,5 L50,34 L60,5" fill="none" stroke="${c.gold || '#E9B10A'}" stroke-width="2.4"/>${star4(70, 30, 6, '#FFF6C8')}${star4(30, 66, 4, '#FFF6C8')}`
  },
  hanger: () => `<path d="M50,8 q0,-7 6,-7 q6,0 6,6 q0,5 -6,8 L50,20 L8,44 L92,44 Z" fill="none" stroke="#E9B10A" stroke-width="3.4" stroke-linejoin="round"/>`,
  snowflake: (c = {}) => `<rect x="10" y="10" width="80" height="80" rx="10" fill="${c.bg || '#0B6B3A'}" stroke="#140A0A" stroke-width="3"/>${PX(FLAKE, 22, 22, 8, c.fg || '#F6EAD0')}`,
  reindeer: (c = {}) => `<rect x="5" y="15" width="90" height="70" rx="10" fill="${c.bg || '#C8102E'}" stroke="#140A0A" stroke-width="3"/>${PX(DEER, 14, 25, 8, c.fg || '#F6EAD0')}`,
  pompom: (c = {}) => { const pts = []; for (let i = 0; i < 44; i++) { const a = (Math.PI * 2 * i) / 44, r = i % 2 ? 36 : 46; pts.push(`${r1(50 + Math.cos(a) * r)},${r1(50 + Math.sin(a) * r)}`) } return `<polygon points="${pts.join(' ')}" fill="${c.col || '#F6EAD0'}" stroke="#140A0A" stroke-width="2.4" stroke-linejoin="round"/>${[...Array(14)].map((_, i) => { const a = i * 2.4, r = 10 + (i % 4) * 7; return `<path d="M${r1(50 + Math.cos(a) * r)},${r1(50 + Math.sin(a) * r)} l${r1(Math.cos(a) * 8)},${r1(Math.sin(a) * 8)}" stroke="#140A0A" stroke-width="1.6" opacity="0.35"/>` }).join('')}` },
  ornament: (c = {}) => { const col = c.col || '#C8102E', id = uid('or'); return `<defs><clipPath id="${id}"><circle cx="50" cy="58" r="38"/></clipPath></defs><path d="M50,4 q-6,0 -6,6" fill="none" stroke="#E9B10A" stroke-width="3"/><rect x="40" y="10" width="20" height="12" rx="2" fill="#E9B10A" stroke="#140A0A" stroke-width="2.4"/><circle cx="50" cy="58" r="38" fill="${col}" stroke="#140A0A" stroke-width="3"/><g clip-path="url(#${id})"><rect x="0" y="48" width="100" height="10" fill="${c.band || '#F6EAD0'}"/>${[...Array(9)].map((_, i) => `<path d="M${i * 12 - 2},62 l6,6 l6,-6" fill="none" stroke="${c.band || '#F6EAD0'}" stroke-width="3"/>`).join('')}</g><ellipse cx="36" cy="40" rx="9" ry="5" fill="#FFFFFF" opacity="0.45" transform="rotate(-35 36 40)"/>` },
  ornaments: (c = {}) => PROPS.ornament({ col: c.col || '#C8102E' }).replace(/^/, `<g transform="translate(-20,6) scale(0.7)">`).replace(/$/, '</g>') + `<g transform="translate(36,18) scale(0.62)">${PROPS.ornament({ col: c.col2 || '#0B6B3A', band: '#E9B10A' })}</g>`,
  gifttag: (c = {}) => `<path d="M20,20 L70,20 L92,50 L70,80 L20,80 Z" fill="${c.col || '#F6EAD0'}" stroke="#140A0A" stroke-width="3" stroke-linejoin="round"/><circle cx="70" cy="50" r="6" fill="#140A0A"/><path d="M76,50 Q92,30 98,6" fill="none" stroke="${c.string || '#C8102E'}" stroke-width="3"/><rect x="20" y="44" width="50" height="12" fill="${c.stripe || '#C8102E'}"/>`,
  candycane: () => { const id = uid('cc'); return `<defs><clipPath id="${id}"><path d="M40,96 L40,34 A20,20 0 0 1 80,34 L80,44 L66,44 L66,34 A6,6 0 0 0 54,34 L54,96 Z"/></clipPath></defs><path d="M40,96 L40,34 A20,20 0 0 1 80,34 L80,44 L66,44 L66,34 A6,6 0 0 0 54,34 L54,96 Z" fill="#FFFFFF" stroke="#140A0A" stroke-width="3"/><g clip-path="url(#${id})">${[...Array(14)].map((_, i) => `<path d="M0,${i * 10} l100,-40 l0,6 l-100,40 Z" fill="#C8102E"/>`).join('')}</g><path d="M40,96 L40,34 A20,20 0 0 1 80,34 L80,44 L66,44 L66,34 A6,6 0 0 0 54,34 L54,96 Z" fill="none" stroke="#140A0A" stroke-width="3"/>` },
  kiss: (c = {}) => { const col = c.col || '#D7263D'; return `<g transform="rotate(-12 50 50)"><path d="M8,48 Q22,26 38,30 Q46,32 50,38 Q54,32 62,30 Q78,26 92,48 Q72,46 50,50 Q28,46 8,48 Z" fill="${col}"/><path d="M8,50 Q28,54 50,54 Q72,54 92,50 Q78,80 50,80 Q22,80 8,50 Z" fill="${col}"/>${[20, 30, 40, 60, 70, 80].map(x => `<path d="M${x},${x < 50 ? 58 : 58} q${x < 50 ? 2 : -2},10 ${x < 50 ? 6 : -6},16" fill="none" stroke="#7A0C25" stroke-width="1.6" opacity="0.6"/>`).join('')}${[28, 40, 62, 74].map(x => `<path d="M${x},34 l1,8" stroke="#7A0C25" stroke-width="1.4" opacity="0.5"/>`).join('')}<ellipse cx="38" cy="66" rx="10" ry="3" fill="#FFFFFF" opacity="0.3"/></g>` },
  heel: (c = {}) => `<path d="M14,26 C11,38 13,50 18,56 L20,95 L26,95 L30,58 C44,62 60,80 78,88 L94,90 C99,90 99,82 94,79 C80,72 66,66 56,60 C44,52 36,40 30,28 C26,22 17,20 14,26 Z" fill="${c.col || 'url(#satinG)'}" stroke="#140A0A" stroke-width="2.6" stroke-linejoin="round"/><path d="M30,28 C36,40 44,52 56,60 C66,66 80,72 94,79" fill="none" stroke="#E9B10A" stroke-width="3"/><path d="M20,40 C24,52 34,60 46,66" fill="none" stroke="#FFFFFF" stroke-width="2.6" opacity="0.4"/><path d="M78,88 L94,90" stroke="#E9B10A" stroke-width="2"/>`,
  sparkle: (c = {}) => star4(50, 50, 46, c.col || '#FFE27A', 0.18) + star4(80, 22, 12, c.col || '#FFE27A', 0.2) + star4(22, 80, 9, c.col || '#FFE27A', 0.2),
  disco: () => { const id = uid('db'); const tiles = []; for (let y = 0; y < 12; y++) for (let x = 0; x < 12; x++) { const v = (x * 7 + y * 13) % 5; tiles.push(`<rect x="${x * 8.4 + 0.6}" y="${y * 8.4 + 8.6}" width="7.4" height="7.4" fill="${['#E7ECF3', '#9AA6B8', '#C9D1DD', '#FFFFFF', '#6E7A8E'][v]}"/>`) } return `<defs><clipPath id="${id}"><circle cx="50" cy="58" r="40"/></clipPath></defs><line x1="50" y1="0" x2="50" y2="18" stroke="#140A0A" stroke-width="2"/><circle cx="50" cy="58" r="40" fill="url(#silverBall)"/><g clip-path="url(#${id})" opacity="0.92">${tiles.join('')}<circle cx="50" cy="58" r="40" fill="url(#silverBall)" opacity="0.35"/><path d="M50,18 A40,40 0 0 0 50,98 A22,40 0 0 1 50,18" fill="#0E0B10" opacity="0.18"/></g><circle cx="50" cy="58" r="40" fill="none" stroke="#140A0A" stroke-width="2.6"/>${star4(30, 38, 12)}${star4(66, 74, 7)}${star4(78, 30, 5)}` },
  mic: () => `<g transform="rotate(-24 50 50)"><rect x="42" y="44" width="16" height="52" rx="6" fill="#1A1A1F" stroke="#140A0A" stroke-width="2"/><rect x="40" y="40" width="20" height="8" rx="2" fill="#9AA6B8"/><circle cx="50" cy="24" r="20" fill="#C9D1DD" stroke="#140A0A" stroke-width="2.6"/>${[...Array(5)].map((_, i) => `<line x1="${34 + i * 8}" y1="8" x2="${34 + i * 8}" y2="40" stroke="#6E7A8E" stroke-width="1.4"/>`).join('')}${[...Array(4)].map((_, i) => `<line x1="30" y1="${14 + i * 7}" x2="70" y2="${14 + i * 7}" stroke="#6E7A8E" stroke-width="1.4"/>`).join('')}<circle cx="42" cy="16" r="5" fill="#FFFFFF" opacity="0.6"/></g>`,
  burst: (c = {}) => `<polygon points="${burstPts(50, 50, 48, 32, 14)}" fill="${c.col || '#FFD400'}" stroke="#140A0A" stroke-width="2.6" stroke-linejoin="round"/>`,
  speakers: (c = {}) => { const cab = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="#1A1A1F" stroke="#140A0A" stroke-width="2"/><circle cx="${x + w / 2}" cy="${y + h * 0.55}" r="${Math.min(w, h) * 0.34}" fill="#3A3A44" stroke="${c.ring || '#FCD116'}" stroke-width="2.4"/><circle cx="${x + w / 2}" cy="${y + h * 0.55}" r="${Math.min(w, h) * 0.12}" fill="#0E0B10"/><circle cx="${x + w / 2}" cy="${y + h * 0.16}" r="${Math.min(w, h) * 0.08}" fill="#6E7A8E"/>`; return cab(6, 40, 42, 56) + cab(52, 40, 42, 56) + cab(18, 4, 64, 36).replace(/r="[\d.]+" fill="#3A3A44"/, 'r="12" fill="#3A3A44"') },
  palm: (c = {}) => { const g = c.col || '#00A86B'; return `<path d="M50,96 Q46,70 52,40" fill="none" stroke="#6B4423" stroke-width="7" stroke-linecap="round"/>${[-150, -120, -90, -60, -30, -170, -10].map((a, i) => { const rad = (a * Math.PI) / 180, L = 40 - (i > 4 ? 10 : 0); const ex = 52 + Math.cos(rad) * L, ey = 40 + Math.sin(rad) * L * 0.7 + 14; return `<path d="M52,40 Q${r1(52 + Math.cos(rad) * L * 0.5)},${r1(40 + Math.sin(rad) * L * 0.5 - 10)} ${r1(ex)},${r1(ey)} Q${r1(52 + Math.cos(rad) * L * 0.55)},${r1(40 + Math.sin(rad) * L * 0.5 + 2)} 52,44 Z" fill="${i % 2 ? g : '#0B6B3A'}" stroke="#140A0A" stroke-width="1.6"/>` }).join('')}` },
  feathers: (c = {}) => { const cols = c.cols || ['#FF3D7F', '#FFD400', '#00BFB3', '#6A2CB8', '#FF8A00']; return [...Array(9)].map((_, i) => { const a = -160 + i * 17.5; return `<ellipse cx="50" cy="20" rx="9" ry="34" fill="${cols[i % cols.length]}" stroke="#140A0A" stroke-width="1.6" transform="rotate(${a + 90} 50 80) translate(0,-6)"/><line x1="50" y1="-12" x2="50" y2="54" stroke="#140A0A" stroke-width="1" opacity="0.5" transform="rotate(${a + 90} 50 80) translate(0,-6)"/>` }).join('') + `<path d="M24,82 Q50,66 76,82 L72,94 Q50,84 28,94 Z" fill="#E9B10A" stroke="#140A0A" stroke-width="2"/>${[30, 40, 50, 60, 70].map(x => `<circle cx="${x}" cy="${84 - Math.abs(50 - x) * -0.08}" r="2.6" fill="#FFFFFF"/>`).join('')}` },
  feather: (c = {}) => `<g transform="rotate(25 50 50)"><path d="M50,4 Q78,30 60,96 L50,96 Q22,40 50,4 Z" fill="${c.col || '#FF3D7F'}" stroke="#140A0A" stroke-width="2"/><path d="M50,8 Q54,50 54,96" fill="none" stroke="#140A0A" stroke-width="1.6"/>${[20, 32, 44, 56, 68].map(y => `<path d="M52,${y} l14,-8 M51,${y + 4} l-12,-9" stroke="#140A0A" stroke-width="1" opacity="0.4"/>`).join('')}</g>`,
  logdrum: (c = {}) => `<rect x="6" y="42" width="88" height="40" rx="18" fill="${c.col || '#A0522D'}" stroke="#140A0A" stroke-width="2.6"/><ellipse cx="88" cy="62" rx="7" ry="19" fill="#C98F55" stroke="#140A0A" stroke-width="2"/>${[50, 56, 70, 76].map(y => `<path d="M14,${y} Q48,${y - 3} 80,${y + 1}" fill="none" stroke="#5A2E14" stroke-width="1.4" opacity="0.6"/>`).join('')}<path d="M22,46 L46,46 L46,52 L22,52 Z M52,46 L76,46 L76,52 L52,52 Z" fill="#2A1508"/><rect x="34" y="44" width="4" height="10" fill="${c.col || '#A0522D'}"/><rect x="62" y="44" width="4" height="10" fill="${c.col || '#A0522D'}"/><line x1="30" y1="40" x2="16" y2="8" stroke="#6B4423" stroke-width="4" stroke-linecap="round"/><circle cx="15" cy="7" r="6" fill="${c.ball || '#F4B41A'}" stroke="#140A0A" stroke-width="1.8"/><line x1="66" y1="40" x2="82" y2="10" stroke="#6B4423" stroke-width="4" stroke-linecap="round"/><circle cx="83" cy="9" r="6" fill="${c.ball || '#F4B41A'}" stroke="#140A0A" stroke-width="1.8"/><path d="M4,26 l8,4 M2,36 l9,1 M90,26 l-6,5" stroke="#140A0A" stroke-width="2.4" stroke-linecap="round"/>`,
  keys: (c = {}) => { const wk = [...Array(8)].map((_, i) => `<rect x="${4 + i * 11.5}" y="30" width="11" height="52" rx="2" fill="#FBF8F1" stroke="#140A0A" stroke-width="1.8"/>`).join(''); const bk = [0, 1, 3, 4, 5].map(i => `<rect x="${12 + i * 11.5}" y="30" width="7" height="31" rx="1.5" fill="#140A0A"/>`).join(''); return `<g transform="rotate(-8 50 50)"><rect x="0" y="18" width="100" height="70" rx="6" fill="${c.col || '#2A1035'}" stroke="#140A0A" stroke-width="2.6"/><rect x="6" y="21" width="30" height="6" rx="2" fill="${c.acc || '#F4B41A'}"/><circle cx="84" cy="24" r="3" fill="${c.acc || '#F4B41A'}"/><circle cx="74" cy="24" r="3" fill="#3BCEAC"/>${wk}${bk}</g>` },
  shaker: (c = {}) => `<g transform="rotate(-30 50 50)"><ellipse cx="50" cy="34" rx="22" ry="28" fill="${c.col || '#F2CC8F'}" stroke="#140A0A" stroke-width="2.4"/><rect x="45" y="60" width="10" height="36" rx="3" fill="#6B4423"/>${[...Array(5)].map((_, i) => `<path d="M30,${22 + i * 6} Q50,${30 + i * 6} 70,${22 + i * 6}" fill="none" stroke="#140A0A" stroke-width="1.4" opacity="0.6"/>`).join('')}</g><path d="M80,18 l8,-6 M84,30 l10,0 M80,42 l8,6" stroke="#140A0A" stroke-width="2.4" stroke-linecap="round"/>`,
  booth: (c = {}) => {
    const acc = c.accent || '#FF3D7F', plat = (cx) => `<circle cx="${cx}" cy="40" r="17" fill="#1A1A1F" stroke="#140A0A" stroke-width="1.6"/>${[13, 9.5, 6].map(r => `<circle cx="${cx}" cy="40" r="${r}" fill="none" stroke="#3A3A44" stroke-width="0.9"/>`).join('')}<circle cx="${cx}" cy="40" r="4" fill="${acc}"/><path d="M${cx + 16},24 L${cx + 14},40 L${cx + 6},46" fill="none" stroke="#C9D1DD" stroke-width="1.8"/>`
    return `<path d="M0,52 L100,52 L94,100 L6,100 Z" fill="${c.front || '#1A1A1F'}" stroke="#140A0A" stroke-width="2"/><rect x="0" y="52" width="100" height="5" fill="${acc}"/>${[...Array(6)].map((_, i) => `<rect x="${10 + i * 14}" y="66" width="8" height="26" rx="2" fill="${['#FFD400', '#00BFB3', acc][i % 3]}" opacity="0.85"/>`).join('')}<rect x="2" y="20" width="96" height="34" rx="3" fill="#2A2A33" stroke="#140A0A" stroke-width="2"/>${plat(22)}${plat(78)}<rect x="40" y="24" width="20" height="28" rx="2" fill="#3A3A44"/>${[0, 1, 2].map(i => `<rect x="${43 + i * 5.5}" y="30" width="2.5" height="16" fill="#C9D1DD"/><rect x="${42 + i * 5.5}" y="${34 + (i % 2) * 6}" width="4.5" height="3" fill="${acc}"/>`).join('')}`
  },
}
/** Dancing crowd silhouette across a band (abstract heads, shoulders and raised arms; no realistic bodies). */
export function crowd(rand, x, y, w, h, color, { arms = 0.6 } = {}) {
  const out = []; const n = Math.max(7, Math.round(w / (h * 0.42)))
  for (let i = 0; i < n; i++) {
    const cx = x + (w * (i + 0.5)) / n + (rand() - 0.5) * (w / n) * 0.4
    const hh = h * (0.62 + rand() * 0.3), top = y + h - hh
    const hr = h * 0.085, sw = h * 0.2
    out.push(`<circle cx="${r1(cx)}" cy="${r1(top + hr)}" r="${r1(hr)}" fill="${color}"/>`)
    out.push(`<path d="M${r1(cx - sw * 0.9)},${r1(y + h + 2)} L${r1(cx - sw)},${r1(top + hr * 3.4)} Q${r1(cx - sw)},${r1(top + hr * 2.3)} ${r1(cx)},${r1(top + hr * 2.3)} Q${r1(cx + sw)},${r1(top + hr * 2.3)} ${r1(cx + sw)},${r1(top + hr * 3.4)} L${r1(cx + sw * 0.9)},${r1(y + h + 2)} Z" fill="${color}"/>`)
    if (rand() < arms) {
      const side = rand() < 0.5 ? -1 : 1, both = rand() < 0.45
      for (const s of both ? [-1, 1] : [side]) { const ax = cx + s * sw * 0.75, ay = top + hr * 2.9; const ex = ax + s * h * (0.1 + rand() * 0.12), ey = top - h * (0.08 + rand() * 0.16); out.push(`<path d="M${r1(ax)},${r1(ay)} Q${r1(ax + s * h * 0.12)},${r1((ay + ey) / 2)} ${r1(ex)},${r1(ey)}" fill="none" stroke="${color}" stroke-width="${r1(h * 0.07)}" stroke-linecap="round"/>`) }
    }
  }
  return `<g>${out.join('')}</g>`
}
/** Theme band patterns (a strip across a template edge). */
export function band(kind, rand, x, y, w, h, c = {}) {
  const out = [`<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="${c.bg || '#0B6B3A'}"/>`]
  if (kind === 'knit') {
    const cell = h / 5
    for (let i = 0; i * cell < w; i++) out.push(`<path d="M${r1(x + i * cell)},${r1(y + cell * 0.6)} l${r1(cell / 2)},${r1(cell * 0.7)} l${r1(cell / 2)},${r1(-cell * 0.7)}" fill="none" stroke="${c.fg || '#F6EAD0'}" stroke-width="${r1(cell * 0.28)}"/>`, `<path d="M${r1(x + i * cell)},${r1(y + h - cell * 1.3)} l${r1(cell / 2)},${r1(cell * 0.7)} l${r1(cell / 2)},${r1(-cell * 0.7)}" fill="none" stroke="${c.fg || '#F6EAD0'}" stroke-width="${r1(cell * 0.28)}"/>`)
    for (let i = 0; i * cell * 2 < w; i++) out.push(`<rect x="${r1(x + i * cell * 2 + cell * 0.6)}" y="${r1(y + h / 2 - cell * 0.4)}" width="${r1(cell * 0.8)}" height="${r1(cell * 0.8)}" fill="${i % 2 ? c.a2 || '#C8102E' : c.fg || '#F6EAD0'}" transform="rotate(45 ${r1(x + i * cell * 2 + cell)} ${r1(y + h / 2)})"/>`)
  } else if (kind === 'lights') {
    out.length = 0
    const n = Math.max(5, Math.round(w / (h * 2.4))), cols = c.cols || ['#C8102E', '#F4B41A', '#0B6B3A', '#2EC4B6', '#FF3D7F']
    let d = `M${r1(x)},${r1(y + h * 0.15)}`
    for (let i = 0; i < n; i++) d += ` Q${r1(x + (w * (i + 0.5)) / n)},${r1(y + h * 0.55)} ${r1(x + (w * (i + 1)) / n)},${r1(y + h * 0.15)}`
    out.push(`<path d="${d}" fill="none" stroke="#140A0A" stroke-width="${r1(h * 0.06)}"/>`)
    for (let i = 0; i < n; i++) { const bx = x + (w * (i + 0.5)) / n, by = y + h * 0.36; out.push(`<g transform="rotate(${r1((rand() - 0.5) * 30)} ${r1(bx)} ${r1(by)})"><rect x="${r1(bx - h * 0.09)}" y="${r1(by - h * 0.04)}" width="${r1(h * 0.18)}" height="${r1(h * 0.14)}" fill="#3A3A44"/><path d="M${r1(bx - h * 0.15)},${r1(by + h * 0.1)} Q${r1(bx - h * 0.17)},${r1(by + h * 0.5)} ${r1(bx)},${r1(by + h * 0.62)} Q${r1(bx + h * 0.17)},${r1(by + h * 0.5)} ${r1(bx + h * 0.15)},${r1(by + h * 0.1)} Z" fill="${cols[i % cols.length]}" stroke="#140A0A" stroke-width="${r1(h * 0.035)}"/><ellipse cx="${r1(bx - h * 0.05)}" cy="${r1(by + h * 0.28)}" rx="${r1(h * 0.035)}" ry="${r1(h * 0.08)}" fill="#FFFFFF" opacity="0.5"/></g>`) }
  } else if (kind === 'satin') {
    out[0] = `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="url(#satinG)"/>`
    for (let i = 0; i < 3; i++) out.push(`<path d="M${r1(x)},${r1(y + h * (0.3 + i * 0.2))} Q${r1(x + w * 0.3)},${r1(y + h * (0.1 + i * 0.25))} ${r1(x + w * 0.6)},${r1(y + h * (0.4 + i * 0.15))} T${r1(x + w)},${r1(y + h * (0.3 + i * 0.2))}" fill="none" stroke="#FFFFFF" stroke-width="${r1(h * 0.05)}" opacity="0.18"/>`)
    for (let i = 0; i < Math.round(w / 90); i++) out.push(star4(x + rand() * w, y + rand() * h, h * (0.08 + rand() * 0.1), '#FFE27A'))
  } else if (kind === 'flag') {
    const cols = c.cols || ['#007A5E', '#FCD116', '#CE1126', '#0E0B10']
    cols.forEach((col, i) => out.push(`<rect x="${r1(x)}" y="${r1(y + (h * i) / cols.length)}" width="${r1(w)}" height="${r1(h / cols.length + 0.5)}" fill="${col}"/>`))
  } else if (kind === 'sequin') {
    const cols = c.cols || ['#FF3D7F', '#FFD400', '#00BFB3', '#6A2CB8']; const s = h / 3
    for (let j = 0; j < 3; j++) for (let i = 0; i * s < w + s; i++) out.push(`<circle cx="${r1(x + i * s + (j % 2) * s * 0.5)}" cy="${r1(y + s * (j + 0.5))}" r="${r1(s * 0.44)}" fill="${cols[(i + j) % cols.length]}"/><circle cx="${r1(x + i * s + (j % 2) * s * 0.5 - s * 0.12)}" cy="${r1(y + s * (j + 0.35))}" r="${r1(s * 0.1)}" fill="#FFFFFF" opacity="0.7"/>`)
  } else if (kind === 'geo') {
    const cols = c.cols || ['#E07A5F', '#F2CC8F', '#1A1A1F', '#81B29A']; const s = h
    for (let i = 0; i * s < w; i++) { const xx = x + i * s; out.push(`<rect x="${r1(xx)}" y="${r1(y)}" width="${r1(s)}" height="${r1(h)}" fill="${cols[i % 2 ? 2 : 0]}"/><path d="M${r1(xx)},${r1(y + h)} L${r1(xx + s / 2)},${r1(y)} L${r1(xx + s)},${r1(y + h)} Z" fill="${cols[i % 2 ? 1 : 3]}"/><rect x="${r1(xx + s * 0.4)}" y="${r1(y + h * 0.55)}" width="${r1(s * 0.2)}" height="${r1(s * 0.2)}" fill="${cols[2]}"/>`) }
  } else if (kind === 'tinsel') {
    out.length = 0
    let d = `M${r1(x)},${r1(y + h / 2)}`; for (let i = 0; i < 6; i++) d += ` Q${r1(x + (w * (i + 0.5)) / 6)},${r1(y + h * (i % 2 ? 0.2 : 0.8))} ${r1(x + (w * (i + 1)) / 6)},${r1(y + h / 2)}`
    out.push(`<path d="${d}" fill="none" stroke="${c.col || '#C9D1DD'}" stroke-width="${r1(h * 0.55)}" stroke-dasharray="2 3" opacity="0.95"/><path d="${d}" fill="none" stroke="#FFFFFF" stroke-width="${r1(h * 0.12)}" opacity="0.6"/>`)
  } else if (kind === 'crowd') {
    out.length = 0; out.push(crowd(rand, x, y, w, h, c.fg || '#0E0B10'))
  } else if (kind === 'candy') {
    for (let i = -2; i * h * 0.7 < w + h; i++) out.push(`<path d="M${r1(x + i * h * 0.7)},${r1(y + h)} l${r1(h * 0.35)},0 l${r1(h * 0.6)},${r1(-h)} l${r1(-h * 0.35)},0 Z" fill="${c.fg || '#C8102E'}"/>`)
    out[0] = `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" fill="#FFFFFF"/>`
  }
  return `<g><clipPath id="bc${Math.round(x)}_${Math.round(y)}_${Math.round(w)}"><rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}"/></clipPath><g clip-path="url(#bc${Math.round(x)}_${Math.round(y)}_${Math.round(w)})">${out.join('')}</g></g>`
}
/** Stitched border (dashed running stitch) inside a rect. */
export const stitches = (x, y, w, h, col = '#F6EAD0', sw = 4, rx = 0) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${rx}" fill="none" stroke="${col}" stroke-width="${sw}" stroke-dasharray="${sw * 3} ${sw * 2}" stroke-linecap="round"/>`

/** Kit toolbox for a concept: hero / props / band / side worlds, with the kit order the concept chose. */
export function kitTools(kits = ['party']) {
  const ks = kits.filter(k => KITS[k]); if (!ks.includes('party')) ks.push('party')
  const theme = ks.filter(k => k !== 'party')
  const heroes = [...theme.flatMap(k => KITS[k].hero), ...KITS.party.hero]
  const props = [...theme.flatMap(k => KITS[k].props), ...KITS.party.props]
  const bands = [...theme.map(k => KITS[k].band), 'crowd']
  return { kits: ks, theme, heroes, props, bands, has: (k) => ks.includes(k) }
}
