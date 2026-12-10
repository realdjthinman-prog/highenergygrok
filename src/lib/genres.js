// Music genres an event is about, from the words on the event itself. ONE shared module: the event pages' titles, the
// /genre/<slug> landing pages (crawler HTML in middleware.js and the app pages) and the sitemap all use it.
//
// Keyword detection only (there is no genre column yet). It reads the title, the description, the category and the special
// details, NOT the lineup: DJ names like "Dancehall Diamond" or "Roots Rock Intl." would otherwise tag every event they play.
// Pure: no React, no Supabase, so the middleware can import it.

export const GENRES = [
  { slug: 'afrobeats', name: 'Afrobeats', match: /\bafro[\s-]*beats?\b|\bafro[\s-]*(?:fusion|pop|swing)\b|\bnaija\b/i,
    intro: 'Afrobeats parties, Afro-fusion nights and Naija vibes in Detroit and nearby: every upcoming date in order, with past events below.' },
  { slug: 'dancehall', name: 'Dancehall', match: /\bdance[\s-]*hall\b|\bbashment\b/i,
    intro: 'Dancehall and bashment parties in Detroit and nearby, from sound clashes to weekly lounge nights: every upcoming date in order.' },
  { slug: 'soca', name: 'Soca', match: /\bsoca\b|\bcalypso\b/i,
    intro: 'Soca and calypso fetes, carnival parties and Caribbean day parties in Detroit and nearby: every upcoming date in order.' },
  { slug: 'reggae', name: 'Reggae', match: /\breggae\b|\blovers[\s-]+rock\b|\broots[\s-]+(?:and|&|n)[\s-]+culture\b/i,
    intro: 'Reggae nights, lovers rock and roots & culture sessions in Detroit and nearby: every upcoming date in order.' },
  { slug: 'amapiano', name: 'Amapiano', match: /\bama[\s-]*piano\b/i,
    intro: 'Amapiano parties in Detroit and nearby: every upcoming date in order.' },
]

// A genre landing page needs at least this many public events (past + upcoming) to exist; thinner genres would be thin pages.
export const MIN_GENRE_EVENTS = 10

export const genreBySlug = (slug) => GENRES.find(g => g.slug === String(slug || '').toLowerCase()) || null

function textOf(ev) {
  // title first so a genre named in the title wins the "primary" spot
  return [ev?.title, ev?.category, ev?.special_details, ev?.description].map(s => String(s ?? '')).join(' \n ')
}

// Genres on an event, primary first (the one mentioned earliest, title before description). [] when none.
export function genresOf(ev) {
  const text = textOf(ev)
  const hits = []
  for (const g of GENRES) {
    const m = g.match.exec(text)
    if (m) hits.push({ g, at: m.index })
  }
  return hits.sort((a, b) => a.at - b.at).map(h => h.g)
}

export const primaryGenre = (ev) => genresOf(ev)[0] || null
export const hasGenre = (ev, slug) => genresOf(ev).some(g => g.slug === slug)
