// Stable public page addresses for DJs / sound systems, venues, promoters, genres and this weekend. Use these anywhere a link
// to one of the pages is needed (share cards, QR codes, alerts, bios). Pure: no React, no Supabase.
//
// A page's slug comes from a name: lower case, "&" -> "and", anything else non-alphanumeric -> "-". Any spelling that belongs to
// the same person / venue (e.g. "High Energy Sounds") resolves to the same page and redirects to its preferred slug, so links
// made from any of their names keep working.
export const SITE_ORIGIN = 'https://highenergy.app'

export function slugify(name) {
  return String(name ?? '')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

const path = (prefix, nameOrSlug) => { const s = slugify(nameOrSlug); return s ? `/${prefix}/${s}` : '' }
const abs = (p) => (p ? SITE_ORIGIN + p : '')

export const djPath = (name) => path('dj', name)
export const venuePath = (name) => path('venue', name)
// promoters moved from /p/<slug> (shared with promoter pass links) to /promoter/<slug>; /p/<slug> still opens the page (it redirects)
export const promoterPath = (name) => path('promoter', name)
export const genrePath = (slug) => path('genre', slug)
export const THIS_WEEKEND_PATH = '/this-weekend'

// Absolute https://highenergy.app/... addresses (for sharing outside the app).
export const djUrl = (name) => abs(djPath(name))
export const venueUrl = (name) => abs(venuePath(name))
export const promoterUrl = (name) => abs(promoterPath(name))
export const genreUrl = (slug) => abs(genrePath(slug))
export const thisWeekendUrl = () => SITE_ORIGIN + THIS_WEEKEND_PATH

// kind (as used by follows / landing pages: 'dj' | 'venue' | 'promoter') -> path / url
export const pagePath = (kind, name) => (kind === 'venue' ? venuePath(name) : kind === 'promoter' ? promoterPath(name) : djPath(name))
export const pageUrl = (kind, name) => abs(pagePath(kind, name))
