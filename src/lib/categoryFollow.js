// Follow a category: a genre, a holiday (occasion), an event type or a theme. Same store and table as artist follows
// (lib/follow.js -> public.user_follows, kinds genre / occasion / event_type / theme added by the categories SQL).
// user_follows.target_key only allows [a-z0-9], so the key is the slug without its dashes ("hip-hop" -> "hiphop");
// the slug itself comes back from the category lists (catSlugOf). Pure: no React, no Supabase.
export const CAT_FOLLOW_KINDS = ['genre', 'occasion', 'event_type', 'theme']
export const FILTER_TO_KIND = { g: 'genre', o: 'occasion', t: 'event_type', th: 'theme' }
export const isCatKind = (k) => CAT_FOLLOW_KINDS.includes(k)

export const catFollowKey = (slug) => String(slug || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 120)
export const catFollowItem = (kind, slug, label) => ({ kind, key: catFollowKey(slug), name: String(label || slug || '').trim().slice(0, 200) || String(slug) })

const listFor = (meta, kind) => (kind === 'genre' ? meta?.genres : kind === 'occasion' ? meta?.occasions : kind === 'event_type' ? meta?.types : meta?.themes) || []
// follow key -> slug (from the category lists); '' when the category is not known (any more).
export function catSlugOf(meta, kind, key) {
  return listFor(meta, kind).find(x => catFollowKey(x.slug) === key)?.slug || ''
}
// The slugs of one kind that a set of follow keys covers, in the lists' order.
export function followedSlugs(meta, kind, keys) {
  if (!keys?.size) return []
  return listFor(meta, kind).filter(x => keys.has(catFollowKey(x.slug))).map(x => x.slug)
}
// Where a followed category opens. /c/<slug> picks the right page (genre page when it exists, holiday / type page, or
// the filtered feed for a theme).
export const catHref = (slug) => (slug ? '/c/' + slug : '/')
export const CAT_KIND_LABEL = { genre: 'Genre', occasion: 'Holiday', event_type: 'Event type', theme: 'Theme' }

// The one category a filter names, when exactly one is set: { kind, slug } or null.
export function singleFilter(f) {
  const set = Object.keys(FILTER_TO_KIND).filter(k => f?.[k])
  return set.length === 1 ? { kind: FILTER_TO_KIND[set[0]], slug: f[set[0]] } : null
}
