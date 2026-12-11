// Openly licensed pictures for idea flyers, from the Openverse API (api.openverse.org, no key needed; it indexes Flickr,
// Wikimedia Commons and other CC sources). Only CC0, Public Domain Mark and CC BY with commercial use allowed. Every picture
// keeps its title, creator, license and landing page so the attribution can be shown with the flyer.
//   photos:  real scene photos related to the idea (genre, crowd, venue type, city, season) -> content / background input
//   posters: other gig posters, STYLE TIPS ONLY (used when the idea has fewer than 3 reference flyers)
export const OPENVERSE = 'https://api.openverse.org/v1/images/'
export const OPEN_HOSTS = ['api.openverse.org', 'live.staticflickr.com', 'upload.wikimedia.org']
export const OPEN_LICENSES = ['cc0', 'pdm', 'by']
// Results that are never right for a party flyer (Openverse search is loose: "nightclub" also finds news photos).
const BLOCK = /\b(shoot|shooting|police|protest|riot|funeral|memorial|vigil|accident|crash|fire department|war|military|victim|death|dead|injur|arrest|court|ai art|prompt|midjourney|stable diffusion|dall-?e|generated|nude|naked|lingerie|sexy|sex|amateur|model shoot)\b/i

// Search phrases checked against Openverse on 2026-12-11 (e.g. "dancehall party" finds nothing, "dancehall" finds real dancehall photos).
const GENRE_Q = { dancehall: 'dancehall', reggae: 'reggae concert', soca: 'caribbean carnival', afrobeats: 'afrobeat', afrobeat: 'afrobeat',
  amapiano: 'concert crowd', hiphop: 'hip hop concert', 'hip hop': 'hip hop concert', caribbean: 'caribbean carnival', carnival: 'caribbean carnival' }
const SEASON_Q = [[/christmas|holiday|xmas|sweater|santa/i, 'christmas lights night'], [/halloween/i, 'halloween party'], [/valentine/i, 'valentine roses'],
  [/summer|beach|pool|tropical|island/i, 'palm trees night'], [/new year|nye/i, 'new year fireworks city'], [/brunch|day party|daytime/i, 'rooftop party day']]

/** idea -> photo search phrases, most specific first (season / theme, genre, generic nightlife, city). */
export function photoQueries(idea) {
  const words = [idea?.title, ...(idea?.themes || []), ...(idea?.vibe || [])].filter(Boolean).join(' ')
  const out = []
  for (const [re, q] of SEASON_Q) if (re.test(words)) { out.push(q); break }
  for (const t of idea?.themes || []) { const q = GENRE_Q[String(t).toLowerCase()]; if (q && !out.includes(q)) { out.push(q); break } }
  out.push('nightclub crowd', 'concert crowd')
  if (/detroit/i.test(`${idea?.venue_city || ''} ${idea?.venue || ''}`) || !idea?.venue_city) out.push('detroit night')
  return [...new Set(out)].slice(0, 4)
}
export function posterQueries() {
  return ['concert poster', 'gig poster']
}

// Openverse ranks loosely ("christmas lights night" also returns birds and frozen lakes): keep results whose title or tags carry at
// least half of the query words (tags are often joined, e.g. "christmaslights", so substring match).
export function relevance(r, q) {
  const words = String(q).toLowerCase().split(/\s+/).filter(w => w.length > 2 && !['the', 'and'].includes(w))
  const title = String(r.title || '').toLowerCase(), tags = (r.tags || []).map(t => String(t?.name || '').toLowerCase()).join(' ')
  const hit = words.filter(w => title.includes(w) || tags.includes(w)).length
  if (hit < Math.ceil(words.length / 2)) return 0
  return hit / words.length + (words.some(w => title.includes(w)) ? 0.5 : 0)   // title matches rank first
}
export const relevant = (r, q) => relevance(r, q) > 0
// Old postcards and archive scans match words like "dancehall" but are not a party scene.
const HISTORIC = /\b1[789]\d\d\b|\b(postcard|archive|antique|vintage photo|historic)\b/i
const pick = (r) => ({ id: r.id, title: String(r.title || 'Untitled').slice(0, 120), creator: String(r.creator || 'unknown').slice(0, 80),
  license: String(r.license || ''), license_version: String(r.license_version || ''), license_url: String(r.license_url || ''),
  landing: String(r.foreign_landing_url || ''), url: String(r.url || ''), thumb: String(r.thumbnail || ''), source: String(r.source || ''), width: r.width || 0, height: r.height || 0 })
export const licenseLabel = (x) => (x.license === 'cc0' ? 'CC0' : x.license === 'pdm' ? 'Public Domain' : `CC ${x.license.toUpperCase()}${x.license_version ? ' ' + x.license_version : ''}`)

/** One Openverse search -> safe, openly licensed results (normalised). Fails soft (returns []). */
export async function searchOpenverse(q, { fetchImpl = fetch, kind = 'photo', n = 20, timeoutMs = 4000 } = {}) {
  const u = new URL(OPENVERSE)
  u.searchParams.set('q', q); u.searchParams.set('license', OPEN_LICENSES.join(',')); u.searchParams.set('license_type', 'commercial')
  u.searchParams.set('mature', 'false'); u.searchParams.set('page_size', String(n))
  if (kind === 'photo') u.searchParams.set('category', 'photograph')
  try {
    const r = await fetchImpl(u.href, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', 'user-agent': 'HighEnergyIdeaFlyer/1.0 (+https://highenergy.app)' } })
    if (!r?.ok) return []
    const j = await r.json()
    return (j?.results || []).map(r => ({ r, score: relevance(r, q) })).filter(x => x.score > 0 && (kind !== 'photo' || !HISTORIC.test(x.r.title || '')))
      .sort((a, b) => b.score - a.score).slice(0, 8).map(x => pick(x.r)).filter(x => OPEN_LICENSES.includes(x.license) && !BLOCK.test(`${x.title} ${x.creator}`) && (x.width || 0) >= 500
      && [x.url, x.thumb].some(v => { try { return OPEN_HOSTS.includes(new URL(v).hostname) } catch { return false } }))
  } catch { return [] }
}

// Stable pick per idea so Regenerate tries a different photo each time (seed = idea id + run number).
export function seededPick(list, seed, n) {
  let h = 2166136261
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0
  const arr = [...list]; const out = []
  while (arr.length && out.length < n) { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; out.push(arr.splice(h % arr.length, 1)[0]) }
  return out
}

/** -> { photos: [result], posters: [result] } (not yet downloaded). Different searches run in parallel. */
export async function findOpenImages(idea, { fetchImpl = fetch, photos = 2, posters = 0, seed = '' } = {}) {
  const pq = photos > 0 ? photoQueries(idea).slice(0, 3) : []
  const sq = posters > 0 ? posterQueries(idea).slice(0, 1) : []
  const [pr, sr] = await Promise.all([
    Promise.all(pq.map(q => searchOpenverse(q, { fetchImpl, kind: 'photo' }).then(rs => rs.map(r => ({ ...r, query: q }))))),
    Promise.all(sq.map(q => searchOpenverse(q, { fetchImpl, kind: 'poster' }).then(rs => rs.map(r => ({ ...r, query: q }))))),
  ])
  // one photo from each query first (variety), then fill
  const chosen = []
  pr.forEach((rs, i) => { const p = seededPick(rs.filter(x => !chosen.some(c => c.id === x.id)), `${seed}:${i}`, 1)[0]; if (p && chosen.length < photos) chosen.push(p) })
  for (const p of seededPick(pr.flat().filter(x => !chosen.some(c => c.id === x.id)), `${seed}:fill`, photos)) if (chosen.length < photos) chosen.push(p)
  return { photos: chosen, posters: seededPick(sr.flat(), `${seed}:poster`, posters) }
}

export const attribution = (x, role) => ({ role, title: x.title, creator: x.creator, license: licenseLabel(x), license_url: x.license_url, url: x.landing, source: x.source, query: x.query })
