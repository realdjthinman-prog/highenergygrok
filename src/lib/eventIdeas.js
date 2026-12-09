// Pure helpers for the admin "Ideas" page (concept events, stage 2 of event generation). No React, no Supabase.
export const IDEA_TABS = [['new', 'New'], ['saved', 'Saved'], ['dismissed', 'Dismissed']]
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

// people picker: match by name, skip people already in the lineup
export function searchPeople(people, q, exclude = [], n = 8) {
  const t = String(q || '').trim().toLowerCase()
  if (t.length < 2) return []
  const ex = new Set(exclude)
  return (people || []).filter(p => !ex.has(p.id) && String(p.name || '').toLowerCase().includes(t)).slice(0, n)
}
