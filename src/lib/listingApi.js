// Listing kit storage: this browser (always) + the optional event_listings table (when the migration is applied).
import { supabase } from './supabase'
import { readLocal, writeLocal, fromRows, mergeStatus } from './listingStatus.js'

// -> { status, remote: boolean }  remote = true when the table answered (so the page can say where it is saved)
export async function loadListingStatus(eventId) {
  const local = readLocal(eventId)
  try {
    const { data, error } = await supabase.rpc('admin_event_listings', { p_event_id: eventId })
    if (error) return { status: local, remote: false }
    const merged = mergeStatus(local, fromRows(data))
    writeLocal(eventId, merged)
    return { status: merged, remote: true }
  } catch { return { status: local, remote: false } }
}

// Saves ONE site's row (status = the whole status after the change): the browser first (never fails the checkbox), then the table when it
// exists. -> true when the table took it.
export async function persistListingSite(eventId, status, siteId) {
  writeLocal(eventId, status)
  const row = status[siteId]
  if (!row) return false
  try {
    const { error } = await supabase.rpc('admin_set_event_listing', { p_event_id: eventId, p_site: siteId, p_posted: row.posted, p_url: row.url || '' })
    return !error
  } catch { return false }
}
