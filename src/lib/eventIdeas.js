// Pure helpers for the admin "Ideas" page (concept events, stage 2 of event generation). No React, no Supabase.
export const IDEA_TABS = [['new', 'New'], ['saved', 'Saved'], ['published', 'Drafted'], ['dismissed', 'Dismissed']]
export const SOURCE_LABEL = { lineup_pair: 'Lineup pair', venue_fit: 'Venue fit', recurring: 'Due again', seasonal: 'Season', mixed: 'Mixed' }
export const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function ideaDateLabel(idea) {
  const d = idea?.idea_date
  if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) {
    const dt = new Date(d + 'T12:00:00Z')
    return dt.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  }
  return Number.isInteger(idea?.day_of_week) ? `Any ${DOW_SHORT[idea.day_of_week]}` : 'Date to pick'
}

export const ideaErrorText = (e) => /admins only/i.test(String(e?.message || '')) ? 'Only an admin can do that.'
  : /validation: (.*)/i.exec(String(e?.message || ''))?.[1] || (e?.message ? 'Something went wrong. Refresh and try again.' : 'Network problem. Try again.')

// Patch for admin_update_event_idea from the edit form: only fields that changed.
export function ideaPatch(idea, form) {
  const p = {}
  if ((form.title || '').trim() && form.title.trim() !== idea.title) p.title = form.title.trim()
  if ((form.idea_date || '') !== (idea.idea_date || '')) p.idea_date = form.idea_date || ''
  if ((form.venue_id || '') !== (idea.venue_id || '')) p.venue_id = form.venue_id || ''
  const ids = (form.lineup || []).map(x => x.id)
  if (ids.join(',') !== (idea.lineup || []).map(x => x.id).join(',')) p.lineup = ids
  const themes = splitTags(form.themes)
  if (themes.join(',') !== (idea.themes || []).join(',')) p.themes = themes
  return p
}

export const splitTags = (s) => [...new Set((Array.isArray(s) ? s : String(s || '').split(',')).map(t => String(t).trim().toLowerCase()).filter(Boolean))].slice(0, 6)

// people picker: match by name or alias, skip people already in the lineup
export function searchPeople(people, q, exclude = [], n = 8) {
  const t = String(q || '').trim().toLowerCase()
  if (t.length < 2) return []
  const ex = new Set(exclude)
  const hit = (p) => String(p.name || '').toLowerCase().includes(t) || (p.aliases || []).some(a => String(a).toLowerCase().includes(t))
  return (people || []).filter(p => !ex.has(p.id) && hit(p)).slice(0, n)
}

export const PERSON_TYPES = [['dj', 'DJ'], ['mc', 'MC'], ['singer', 'Singer'], ['rapper', 'Rapper'], ['live_band', 'Live band'], ['sound_system', 'Sound system'], ['artist', 'Artist'], ['host', 'Host']]

// Seed form -> the body for /api/admin/ideas?action=seed. Every field is optional; empty ones are left out so Grok fills them.
export function seedBody(form) {
  const f = form || {}
  const b = {}
  if ((f.description || '').trim()) b.description = f.description.trim().slice(0, 600)
  if ((f.title || '').trim()) b.title = f.title.trim().slice(0, 140)
  if (f.dateMode === 'exact' && f.date) b.date = f.date
  if (f.dateMode === 'range' && (f.date_from || f.date_to)) { if (f.date_from) b.date_from = f.date_from; if (f.date_to) b.date_to = f.date_to }
  if (f.dateMode === 'weekday' && f.weekday !== '' && f.weekday != null) b.weekday = Number(f.weekday)
  if (f.venue_id) b.venue_id = f.venue_id
  if ((f.people || []).length) b.people = f.people.map(p => p.id)
  const themes = splitTags(f.themes)
  if (themes.length) b.themes = themes
  return b
}

export function seedErrorText(e) {
  if (e?.status === 401) return 'Sign in again, then retry.'
  if (e?.status === 403) return 'Only an admin can do that.'
  if (e?.code === 'not_configured') return 'Idea generation is not set up on the server yet (XAI_API_KEY).'
  if (e?.code === 'network') return 'Network problem. Try again.'
  if (e?.status === 504 || e?.status === 502) return 'Grok did not answer in time. Try again.'
  if (e?.message && (e.status === 400 || e.status === 422)) return e.message
  return 'Something went wrong. Try again.'
}

// Human text for the add-person / add-venue result.
export const nearText = (cands) => (cands || []).slice(0, 3).map(c => c.name + (c.city ? ` (${c.city})` : '')).join(', ')

// Error line for the Generate flyer step (codes from /api/admin/ideas?action=flyer).
export function flyerErrorText(e) {
  const code = e?.code && e.code !== 'error' ? e.code : ''
  const tag = [code, e?.status ? `HTTP ${e.status}` : ''].filter(Boolean).join(', ')
  const with_ = (text) => (tag ? `${text} (${tag})` : text)
  // The server's own message says what failed (it never contains a key); show it, with the code and status, instead of a generic line.
  const detail = (lead) => { const m = String(e?.message || '').trim(); return with_(m && m !== code ? `${lead} ${m}` : lead) }
  if (e?.status === 401) return 'Sign in again, then retry.'
  if (e?.status === 403) return 'Only an admin can do that.'
  if (e?.code === 'not_configured') return 'Flyer generation is not set up on the server yet (XAI_API_KEY).'
  if (e?.code === 'storage_not_configured') return 'Flyer storage is not set up on the server yet (R2).'
  if (e?.code === 'image_auth') return 'The xAI key was refused for images. Check XAI_API_KEY in Vercel.'
  if (e?.code === 'rate_limited') return `Too many flyer requests right now. Try again in ${e.retryAfter > 0 ? `${Math.min(e.retryAfter, 600)} s` : 'a minute'}.`
  if (e?.code === 'image_rejected') return with_(String(e.message || '').trim() || 'The image generator refused this one. Try another style or edit the idea.')
  if (e?.code === 'client_timeout' || (e?.status === 504 && e?.code !== 'image_timeout')) return with_('This is taking longer than expected. The flyer may still finish and be saved on the idea, so wait a minute and reopen this card before generating again.')
  if (e?.code === 'network') return 'Network problem. The flyer may still have been saved: wait a minute and reopen this card before trying again.'
  if (e?.code === 'image_timeout') return with_('The image generator took too long. Nothing was lost: try Generate flyer again.')
  if (e?.code === 'storage_error') return detail('The flyer was made but could not be saved.')
  if (e?.status === 502) return detail('The image generator had a problem.')
  if (e?.message && (e.status === 400 || e.status === 404)) return e.message
  return detail('Something went wrong.')
}

// One line under a new flyer: how the reference flyers were used (refs from /api/admin/ideas?action=flyer).
export function refsNote(refs) {
  if (!refs) return ''
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  if (refs.mode === 'images') {
    const parts = []
    if (refs.sent) parts.push(`${pl(refs.sent, 'reference flyer')} as style tips`)
    if (refs.photos) parts.push(pl(refs.photos, 'related public photo'))
    if (refs.posters) parts.push(`${pl(refs.posters, 'public poster')} as a style tip`)
    if (!parts.length) return ''
    return `Made from ${parts.join(' + ')}${refs.failed ? `; ${pl(refs.failed, 'reference')} could not be loaded` : ''}.`
  }
  if (!(refs.total > 0)) return ''
  if (refs.fallback) return 'The image service did not accept the pictures, so the reference style was described in words instead.'
  return 'The reference pictures could not be loaded, so their style was described in words instead.'
}

// Swatches for the colour scheme a flyer was made with (response.palette): [{ role, label, hex }] in display order, hex checked.
const swatchRow = (colors) => (colors || []).filter(c => /^#[0-9a-f]{6}$/i.test(c?.hex || ''))
  .map(c => ({ role: c.role, label: `${c.role}: ${c.name || ''} ${c.hex}`.replace(/\s+/g, ' ').trim(), hex: c.hex.toUpperCase() }))
export function paletteSwatches(palette) { return swatchRow(palette?.colors) }
/** Round 5: the two schemes -> [{ label, name, swatches }] (falls back to the single round-4 colour list). */
export function paletteGroups(palette) {
  const groups = (palette?.schemes || []).map(g => ({ label: g.label || '', name: g.name || '', swatches: swatchRow(g.colors) })).filter(g => g.swatches.length)
  return groups.length ? groups : (swatchRow(palette?.colors).length ? [{ label: '', name: palette?.name || '', swatches: swatchRow(palette.colors) }] : [])
}
export const paletteTitle = (palette) => (palette?.name ? `Palette: ${palette.name}` : '')

// Credit line for the openly licensed pictures a flyer used (sources from /api/admin/ideas?action=flyer): [{ text, url }].
export function sourceCredits(sources) {
  return (sources || []).filter(s => s?.title).slice(0, 4).map(s => ({
    text: `${s.role === 'photo' ? 'Photo' : 'Style poster'}: “${s.title}” by ${s.creator || 'unknown'} (${s.license})`,
    url: /^https:\/\//.test(s.url || '') ? s.url : '',
  }))
}

// Error line for "Publish as draft" (codes from /api/admin/ideas?action=publish and the create path's gates).
export function publishErrorText(e) {
  if (e?.status === 401) return 'Sign in again, then retry.'
  if (e?.code === 'not_installed') return 'Publish is not switched on yet (its database step still needs applying).'
  if (e?.code === 'match') return e.message || 'An event that looks the same is already posted.'
  if (e?.code === 'he_cannot_create') return 'Your account cannot create events right now.'
  if (e?.code === 'network') return 'Network problem. Try again.'
  if (e?.status === 403) return e?.message && e.code !== 'forbidden' ? e.message : 'Only an admin can do that.'
  if (e?.message && [400, 404, 409, 429].includes(e.status)) return e.message
  return 'Something went wrong. Try again.'
}

// Publish as draft is offered once the idea has a saved flyer and a date, and is not drafted yet.
export function publishState(idea, flyerUrl, flyerSaved = true) {
  if (idea?.published_event_id) return { show: false, drafted: true }
  if (!flyerUrl) return { show: false }
  if (!flyerSaved) return { show: true, disabled: true, hint: 'Saving this flyer on the idea failed, so it cannot be published. Generate it again.' }
  if (!idea?.idea_date) return { show: true, disabled: true, hint: 'Add a date to the idea first (Edit).' }
  return { show: true, disabled: false }
}

// Art directions already used on an idea (most recent first, max 2), kept in this browser so Regenerate never repeats the last two looks.
const dirKey = (id) => `he-idea-dirs:${id}`
export function recentDirections(id, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try { const v = JSON.parse(storage?.getItem(dirKey(id)) || '[]'); return Array.isArray(v) ? v.filter(k => typeof k === 'string' && /^[a-z0-9-]{1,30}$/.test(k)).slice(0, 2) : [] } catch { return [] }
}
export function rememberDirection(id, key, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!key || !/^[a-z0-9-]{1,30}$/.test(key)) return []
  const next = [key, ...recentDirections(id, storage).filter(k => k !== key)].slice(0, 2)
  try { storage?.setItem(dirKey(id), JSON.stringify(next)) } catch { /* private mode: fine */ }
  return next
}
export const directionLine = (direction, details) => [direction?.label ? `Style: ${direction.label}` : '', details?.label ? `Details: ${details.label}` : ''].filter(Boolean).join(' · ')

// ---- concept flyers (round 7) ----
// The facts form for a concept flyer, prefilled from the idea. Only what the admin sees here is printed on the flyer.
export function conceptForm(idea = {}) {
  return { title: idea.title || '', date: idea.idea_date || '', start_time: '', end_time: '', venue_id: idea.venue_id || '', venue_mode: 'name',
    lineup: (idea.lineup || []).filter(p => p?.name).map(p => ({ id: p.id, name: p.name })), tickets: '', dress_code: '' }
}
/** The idea's venue (options list first, then the idea's own name / city). */
export function conceptVenue(form, options, idea = {}) {
  const v = (options?.venues || []).find(x => x.id === form.venue_id)
  if (v) return { name: v.name || '', address: v.address || '', city: v.city || '' }
  if (form.venue_id && form.venue_id === idea.venue_id) return { name: idea.venue || '', address: '', city: idea.venue_city || '' }
  return { name: '', address: '', city: '' }
}
/** Request body facts (server re-validates). */
export function conceptFacts(form, venue) {
  const full = form.venue_mode === 'full' && !!(venue.address || venue.city)
  return { title: form.title.trim(), date: form.date, start_time: form.start_time || '', end_time: form.end_time || '', venue, venue_mode: full ? 'full' : 'name',
    lineup: form.lineup.map(p => p.name), tickets: form.tickets.trim(), dress_code: form.dress_code.trim() }
}
/** Missing required facts, in words (empty = ready). */
export function conceptMissing(form, venue) {
  return [form.title.trim().length < 2 && 'a title', !/^\d{4}-\d{2}-\d{2}$/.test(form.date || '') && 'a date', !venue.name && 'a venue'].filter(Boolean)
}
// Last concepts used per idea in this browser (fallback until the concept history SQL is applied): never the same template twice in a row.
const conceptKey = (id) => `he-idea-concepts:${id}`
export function recentConcepts(id, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  try { const v = JSON.parse(storage?.getItem(conceptKey(id)) || '[]'); return Array.isArray(v) ? v.filter(e => e && /^[a-z]{2,20}$/.test(e.template || '')).map(e => ({ template: e.template, name: String(e.name || '').slice(0, 40) })).slice(0, 2) : [] } catch { return [] }
}
export function rememberConcept(id, c, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
  if (!c || !/^[a-z]{2,20}$/.test(c.template || '')) return recentConcepts(id, storage)
  const next = [{ template: c.template, name: String(c.name || '').slice(0, 40), ...(/^[a-z0-9]{2,20}$/.test(c.medium || '') ? { medium: c.medium } : {}) }, ...recentConcepts(id, storage)].slice(0, 2)
  try { storage?.setItem(conceptKey(id), JSON.stringify(next)) } catch { /* private mode: fine */ }
  return next
}
export const conceptSourceNote = (source) => source === 'local' ? 'Pitched by the built-in concept engine (Grok was not available).' : source === 'mixed' ? 'Some concepts from Grok, the rest from the built-in engine.' : ''

// ----- entertainer media (round 10): text name / logo / photo per lineup person, the venue's logo or photo, a custom background -----
export const MEDIA_CHOICES = [['text', 'Name'], ['logo', 'Logo'], ['photo', 'Photo']]
/**
 * Request body `media` for the concept flyer, or null when every name stays text and there is no custom background.
 * choices: { [personId|name]: { mode, src: 'saved' | 'upload', data?, url?, save?, named? } }, venueChoice same shape, bg: { data, kind } | null.
 */
export function mediaBody(form, choices = {}, venueChoice = null, bg = null) {
  const one = (c, extra = {}) => {
    if (!c || c.mode === 'text' || !c.mode) return { mode: 'text', ...extra }
    const pic = c.src === 'saved' && c.url ? { url: c.url } : c.data ? { data: c.data } : null
    if (!pic) return { mode: 'text', ...extra }
    return { mode: c.mode, ...pic, save: !!(c.save && pic.data), named: !!(c.named && c.mode === 'logo'), ...extra }
  }
  const lineup = form.lineup.map(p => one(choices[p.id || p.name], { name: p.name, ...(p.id ? { person_id: p.id } : {}) }))
  const venue = one(venueChoice, form.venue_id ? { venue_id: form.venue_id } : {})
  const background = bg?.data ? { data: bg.data, kind: bg.kind === 'texture' ? 'texture' : 'photo' } : null
  if (!lineup.some(x => x.mode !== 'text') && venue.mode === 'text' && !background) return null
  return { lineup, venue, ...(background ? { background } : {}) }
}
/** Approximate decoded bytes of a data URI (the server caps one picture at 3 MB, all together at 4 MB). */
export const dataUriBytes = (s) => { const b = String(s || '').split(',')[1] || ''; return Math.floor(b.length * 3 / 4) }
export function mediaTooBig(body) {
  if (!body) return ''
  const all = [...body.lineup, body.venue, body.background].filter(x => x?.data)
  if (all.some(x => dataUriBytes(x.data) > 3 * 1024 * 1024)) return 'One picture is larger than 3 MB'
  if (all.reduce((t, x) => t + dataUriBytes(x.data), 0) > 4 * 1024 * 1024) return 'All pictures together must stay under 4 MB'
  return ''
}
/**
 * Browser: a picked file -> data URI small enough to send. SVG stays vector (the server sanitises + rasterises it);
 * PNG keeps transparency; everything else becomes JPEG. Longest side <= maxSide.
 */
export async function shrinkImage(file, { maxSide = 1600, quality = 0.86 } = {}) {
  if (!file) throw new Error('No file')
  if (!/^image\/(png|jpeg|webp|svg\+xml)$/.test(file.type)) throw new Error('Use a PNG, JPEG, WebP or SVG picture')
  const asDataUri = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Could not read that file')); r.readAsDataURL(blob) })
  if (file.type === 'image/svg+xml') { if (file.size > 400 * 1024) throw new Error('That SVG is larger than 400 KB'); return asDataUri(file) }
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
  return c.toDataURL(type, quality)
}
/** Words for what happened to the pictures (shown under the result). */
export function mediaNote(m) {
  if (!m) return ''
  const parts = []
  if (m.saved?.length) parts.push(`Saved for next time: ${m.saved.map(s => `${s.who} (${s.kind})`).join(', ')}`)
  if (m.kept_on_flyer?.length) parts.push(`On this flyer only: ${m.kept_on_flyer.map(k => `${k.who} - ${k.why}`).join('; ')}`)
  if (m.warnings?.length) parts.push(m.warnings.join('; '))
  return parts.join('. ')
}
