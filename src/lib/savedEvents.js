// Personal calendar: the events a signed-in user saved with the card's Calendar button.
// Table public.user_calendar_entries (supabase/migrations/20261210010000_user_calendar_entries.sql); RLS limits every
// read and write to the user's own rows, so the queries below never filter by user for safety, only for clarity.

export const CALENDAR_TABLE = 'user_calendar_entries'

// The saved event ids for this user, as a Set.
export async function loadSavedIds(client, userId) {
  if (!client || !userId) return { ids: new Set(), error: null }
  const { data, error } = await client.from(CALENDAR_TABLE).select('event_id').eq('user_id', userId)
  if (error) return { ids: new Set(), error }
  return { ids: new Set((data || []).map(r => r.event_id)), error: null }
}

// Save or un-save one event. `saved` is the state BEFORE the tap. Saving twice is harmless (unique user + event,
// upsert ignores the duplicate); un-saving a row that is gone is harmless too.
export async function toggleSaved(client, { userId, eventId, saved }) {
  if (!client || !userId || !eventId) return { saved, error: new Error('not signed in') }
  if (saved) {
    const { error } = await client.from(CALENDAR_TABLE).delete().eq('user_id', userId).eq('event_id', eventId)
    return { saved: error ? true : false, error: error || null }
  }
  const { error } = await client.from(CALENDAR_TABLE).upsert({ user_id: userId, event_id: eventId }, { onConflict: 'user_id,event_id', ignoreDuplicates: true })
  return { saved: error ? false : true, error: error || null }
}

// Immutable Set update for optimistic UI.
export function withSaved(ids, eventId, on) {
  const next = new Set(ids)
  if (on) next.add(eventId); else next.delete(eventId)
  return next
}

// The table is not there yet (migration not run): PostgREST says PGRST205 / Postgres 42P01.
export const missingTable = (error) => !!error && (error.code === 'PGRST205' || error.code === '42P01' || /user_calendar_entries/.test(error.message || '') && /not find|does not exist/i.test(error.message || ''))

// Save several at once (the signed-out saves, when the user signs in). Duplicates are ignored.
export async function saveMany(client, userId, eventIds) {
  const ids = [...new Set(eventIds || [])].filter(Boolean)
  if (!client || !userId || !ids.length) return { error: null }
  const { error } = await client.from(CALENDAR_TABLE).upsert(ids.map(event_id => ({ user_id: userId, event_id })), { onConflict: 'user_id,event_id', ignoreDuplicates: true })
  return { error: error || null }
}

// Signed-out saves that the account does not have yet.
export const toPush = (localIds, remoteIds) => [...localIds].filter(id => !remoteIds.has(id))
