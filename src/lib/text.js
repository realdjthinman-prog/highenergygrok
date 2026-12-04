// "Calm case": flyers are often typed in ALL CAPS. We stop the shouting without touching anything the
// organizer deliberately mixed: fully-uppercase words become Capitalized, known acronyms and numbers stay.
const ACRONYMS = new Set(['DJ', 'MC', 'NYC', 'NYE', 'USA', 'VIP', 'ATL', 'DMV', 'DC', 'LA', 'UK', 'BBQ', 'EP', 'LP', 'TBA', 'AM', 'PM', 'II', 'III', 'IV', 'RNB', 'GVO', 'YBC', 'RSVP'])
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'vs', 'with'])

export function calmTitle(title) {
  const s = String(title ?? '').trim().replace(/\s+/g, ' ')
  if (!s) return ''
  let first = true
  return s.replace(/[A-Za-z][A-Za-z']*/g, (w, offset) => {
    const isFirst = first && offset === 0
    first = false
    if (w.length === 1) return isFirst ? w.toUpperCase() : w // "A", "X", "I"
    if (w !== w.toUpperCase()) return w // already mixed / lower: leave as typed
    if (ACRONYMS.has(w)) return w
    const lower = w.toLowerCase()
    if (!isFirst && SMALL.has(lower)) return lower
    return lower[0].toUpperCase() + lower.slice(1)
  })
}

// Imported flyers were often titled with the upload file name ("img 1845", a UUID, "IMG_2838").
export const JUNK_TITLE = /^(img|image|photo|pxl|dsc|screenshot|whatsapp(?:\s+image)?)[\s_-]*[\d\s_-]*(copy)?$|^[0-9a-f]{8}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{4}[\s-][0-9a-f]{6,12}$|^\d{8,}$/i

export function isJunkTitle(t) {
  const s = String(t ?? '').trim()
  return !s || JUNK_TITLE.test(s)
}

export function looksLikeAddress(s) {
  const v = String(s || '').trim()
  if (!v) return false
  if (/^\d/.test(v)) return true
  return /\d/.test(v) && /\b(st|street|ave|avenue|rd|road|blvd|drive|dr|ln|lane|way|pkwy|hwy)\b\.?/i.test(v)
}

// "15331 Fenkell St, Detroit, MI 48227, United States" → "Detroit"
export function cityFromAddress(address) {
  const s = String(address || '')
  const m = s.match(/,\s*([^,]+?),\s*([A-Z]{2})(?:\s+\d{5})?\b/)
  return m ? m[1].trim() : ''
}

function performerNames(p) {
  if (!p) return []
  const list = Array.isArray(p) ? p : String(p).split(/\s*,\s*/)
  return list.map(x => (typeof x === 'string' ? x : x?.name) || '').map(s => s.trim()).filter(Boolean)
}

function titleFromSlug(slug) {
  const s = String(slug || '').trim()
  if (!s) return ''
  const base = s.replace(/-?\d{4}-\d{2}-\d{2}$/, '').replace(/[-_]+/g, ' ').trim()
  if (!base || isJunkTitle(base)) return ''
  return base
}

// Pull a short event name out of a generated description. These descriptions usually lead with the name
// ("Higher Energy Fridays ignite Detroit…") or mention it after "presents" / "after party for".
const MARKETING = /^(?:ignite|blending|join|come(?:\s+out)?|experience|enjoy|don'?t miss|get ready|step into|welcome to|throwback|this\s+(?:monthly|weekly|annual)|a\s+(?:vibrant|high-energy|night)|high[\s-]?energy(?:\s+sound)?(?:\s+brings|\s+ignites|\s+presents|\s+returns)|high-energy\s+fusion|hosted\s+by|free\s+entry|featuring|caribbean\s+vibes|casual\s+caribbean)\b/i
const STOP = /\s+(?:ignites?|igniting|fuses?|unites?|blending|blends|featuring|hosted\s+by|celebrating|pumping|unleashing|popping|connecting|bringing|offering|complete\s+with|spinning|meets)\b/i
const EVENT_WORD = /\b(?:party|bash|affair|edition|extravaganza|clash|takeover|takeova|fest|festival|fridays?|saturdays?|sundays?|thursdays?|carnival|concert|showcase|brunch|invasion|kickoff|after\s+party)\b/i
const GENERIC = /^(the\s+)?(event|party|bash|night|nights|affair|edition|festival|fest|official after party|after party)$/i

function tidy(t) {
  let s = String(t || '').replace(/\s+/g, ' ').trim().replace(/^[\s,.:;–-]+|[\s,.:;–-]+$/g, '')
  s = s.replace(/\s+at\s+(?:the\s+)?[A-Z0-9].{0,48}$/i, '').trim()
  s = s.replace(/^(?:the\s+ultimate|annual|this|a\s+vibrant|fundraising)\s+/i, '').trim()
  return s
}

function usable(t) {
  const s = tidy(t)
  if (!s || s.length < 3 || s.length > 62) return ''
  if (MARKETING.test(s)) return ''
  if (/^(hosted by|free entry|featuring|complete with|caribbean vibes|celebrate|event starts)\b/i.test(s)) return ''
  if (GENERIC.test(s)) return ''
  if (s.split(/\s+/).length > 10) return ''
  if (/^high energy(?: sound)?$/i.test(s)) return ''
  if (/,/.test(s)) return ''
  return s
}

function score(t, source) {
  let n = source === 'named' ? 6 : source === 'lead' ? 4 : 2
  const wc = t.split(/\s+/).length
  if (EVENT_WORD.test(t) && wc >= 2) n += 2
  if (wc >= 2 && wc <= 7) n += 2
  if (wc === 1) n -= 1
  if (GENERIC.test(t)) n -= 10
  if (t.length > 48) n -= 2
  if (/\bevery\b/i.test(t)) n -= 4
  return n
}

export function titleFromDescription(desc) {
  const text = String(desc || '').replace(/\s+/g, ' ').trim()
  if (!text) return ''
  const sentences = text.split(/(?<=\w)[.!?]\s+/)
  const cands = []
  const add = (t, source) => { const v = usable(t); if (v) cands.push({ t: v, n: score(v, source) }) }

  for (const raw of sentences.slice(0, 2)) {
    const s = raw.trim()
    if (!s) continue

    const presents = s.match(/\bpresents?\s+(?:a\s+)?(?:vibrant\s+)?(?:fundraising\s+)?(.+?)(?=\s+(?:blending|with|featuring|igniting|resetting|at)\b|,|$)/i)
    if (presents) add(presents[1].replace(/^gvo\s*[-–:]\s*/i, ''), 'named')

    const after = s.match(/(?:official\s+)?after\s+part(?:y|ies)\s+for\s+(.+?)(?:,|\.|$)/i)
    if (after) add(after[1], 'named')

    const anniversary = s.match(/\b(?:the\s+)?(?:\d+(?:st|nd|rd|th)\s+)?anniversary\s+of\s+(.+?)(?=\s+with\b|,|\.|$)/i)
    if (anniversary) add(anniversary[1], 'named')

    const celebOf = s.match(/\bcelebration of\s+(.+?)(?=\s+with\b|,|\.|$)/i)
    if (celebOf) add(celebOf[1], 'named')

    const celeb = s.match(/^celebrate(?:\s+the)?\s+(.+?)(?=\s+with\b|,|\.|$)/i)
    if (celeb) add(celeb[1], 'named')

    const fusionOf = s.match(/\bfusion of ([A-Za-z0-9+&'’-]+(?:\s+(?:and|vs|&|x|plus)\s+[A-Za-z0-9+&'’-]+)?)/i)
    if (fusionOf) add(fusionOf[1], 'named')
    const fusion = s.match(/(?:\b(?:an|a)\s+)?(?:explosive\s+)?([A-Za-z0-9+&'’-]+(?:\s+(?:and|vs|&|x|plus)\s+[A-Za-z0-9+&'’-]+)?)\s+fusion\b/i)
    if (fusion) add(fusion[1], 'hint')

    if (!MARKETING.test(s) && !/^(?:official\s+)?after\s+party\s+for\b/i.test(s) && !/\bpresents?\b/i.test(s) && !/\bcelebration of\b/i.test(s)) {
      const stop = STOP.exec(s)
      if (stop && stop.index > 2) add(s.slice(0, stop.index), 'lead')
    } else {
      const vibes = s.match(/\bwith\s+([A-Za-z0-9&+'’-][A-Za-z0-9&+'’\s-]{0,40}?)\s+vibes\b/i)
      if (vibes && !/,/.test(vibes[1]) && vibes[1].split(/\s+/).length <= 6) add(vibes[1], 'hint')
      const gvo = s.match(/\b(good\s+vybz\s+only|good\s+vibes\s+only)\b/i)
      if (gvo) add(gvo[1], 'named')
      const forA = s.match(/\bfor\s+a\s+(.+?\b(?:party|bash|affair|event|edition|takeover|takeova|fest|night|invasion))\b/i)
      if (forA) add(forA[1], 'hint')
      const thisX = s.match(/\bat this\s+(.+?\b(?:party|bash|affair|event|edition|takeover|fest|night))\b/i)
      if (thisX) add(thisX[1], 'hint')
    }
  }

  if (!cands.length) return ''
  cands.sort((a, b) => b.n - a.n || a.t.length - b.t.length)
  return cands[0].t
}

// Recovered phrases from a description are often all-lowercase; run them through calmTitle as if they were shouted.
function asTitle(s) {
  return calmTitle(String(s).toUpperCase()).replace(/(\d)(St|Nd|Rd|Th)\b/g, (_, n, o) => n + o.toLowerCase())
}

// Never show "Event at …". Prefer a recovered name from the description, a human slug, or the lineup;
// only then a real venue name (not a street address). Last resort: "Untitled event".
export function eventTitle(ev) {
  const t = String(ev?.title ?? '').trim()
  if (t && !isJunkTitle(t)) return calmTitle(t)
  const fromDesc = titleFromDescription(ev?.description) || titleFromDescription(ev?.special_details)
  if (fromDesc) return asTitle(fromDesc)
  const fromSlug = titleFromSlug(ev?.slug)
  if (fromSlug) return asTitle(fromSlug)
  const lineup = performerNames(ev?.performers)
  if (lineup.length) return lineup.slice(0, 3).join(' & ')
  const venue = String(ev?.venue || '').trim()
  if (venue && !looksLikeAddress(venue)) return calmTitle(venue)
  return 'Untitled event'
}
