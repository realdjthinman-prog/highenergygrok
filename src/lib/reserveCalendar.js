// Reserving a spot adds the event to the user's My Calendar on its own (user, 2026-12-11: "just add it to calendar by default").
// Same store as the calendars' save buttons (savedStore: this device when signed out, user_calendar_entries when signed in).
// Never un-saves: an event that is already in My Calendar stays there. The phone's own calendar (.ics) is NOT added here: a
// browser cannot add a calendar file without the user tapping a download / "Add" prompt. My Calendar offers the .ics per event.
import { savedStore } from './savedStore.js'

export async function saveOnReserve(client, eventId) {
  if (!eventId) return { saved: false, already: false, error: null }
  if (savedStore.get().ids.has(eventId)) return { saved: true, already: true, error: null }
  const r = await savedStore.toggle(client, eventId)
  return { saved: r.saved, already: false, error: r.error || null }
}
