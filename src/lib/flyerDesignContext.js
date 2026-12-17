// "Use AI to help design a flyer": the event details the designer is given (no typing twice). Pure functions, tested in
// src/lib/flyerDesignContext.test.mjs; the request itself is src/lib/flyerDesignApi.js and the server side api/_lib/flyerDesigner.js.
const words = (slug) => String(slug || '').replace(/[-_]+/g, ' ').trim()
const nameOf = (p) => String((p && typeof p === 'object' ? p.name : p) ?? '').trim()
const labelsOf = (slugs, list) => (Array.isArray(slugs) ? slugs : []).map(s => (Array.isArray(list) ? list.find(x => x?.slug === s)?.label : null) || words(s)).filter(Boolean)

/** form (Create / Edit fields), cats ({ genres, occasions, themes } slugs), catMeta (labels), lineup (people or names), genreTags (free text) -> the POST body. */
export function designContext({ form = {}, cats = null, catMeta = null, lineup = [], genreTags = [], preset = '', note = '', eventId = null } = {}) {
  const genres = labelsOf(cats?.genres, catMeta?.genres)
  const tagGenres = (Array.isArray(genreTags) ? genreTags : []).map(nameOf).filter(Boolean)
  return {
    title: String(form.title || '').trim(),
    event_date: String(form.event_date || '').trim().slice(0, 10), // events.event_date may come back as a timestamp
    start_time: String(form.start_time || '').trim(),
    venue: String(form.venue || '').trim(),
    city: String(form.city || '').trim(),
    dress_code: String(form.dress_code || '').trim(),
    lineup: (Array.isArray(lineup) ? lineup : []).map(nameOf).filter(Boolean).slice(0, 8),
    genres: (genres.length ? genres : tagGenres).slice(0, 6),
    occasions: labelsOf(cats?.occasions, catMeta?.occasions).slice(0, 3),
    themes: labelsOf(cats?.themes, catMeta?.themes).slice(0, 4),
    preset: preset || undefined,
    note: String(note || '').trim().slice(0, 200) || undefined,
    ...(eventId ? { event_id: eventId } : {}),
  }
}

/** What the designer will use, for the "Using: ..." line. */
export function designSummary(ctx) {
  const bits = []
  if (ctx.title) bits.push(ctx.title)
  if (ctx.event_date) bits.push(ctx.start_time ? 'date & time' : 'date')
  if (ctx.venue) bits.push(ctx.venue)
  if (ctx.lineup?.length) bits.push(ctx.lineup.length === 1 ? ctx.lineup[0] : ctx.lineup.length + ' names in the lineup')
  if (ctx.genres?.length) bits.push(ctx.genres.slice(0, 3).join(', '))
  if (ctx.occasions?.length) bits.push(ctx.occasions[0])
  return bits
}

/** The one thing that blocks a design: the title (the flyer is built around it). '' when ready. */
export function designBlocker(ctx) {
  return String(ctx?.title || '').trim().length < 2 ? 'Add the event title first. The flyer is built around it.' : ''
}
