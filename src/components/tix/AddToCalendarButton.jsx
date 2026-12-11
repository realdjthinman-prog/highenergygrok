import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { savedStore, useSaved } from '../../lib/savedStore'
import { downloadIcs } from '../../lib/calendar'
import { CalendarPlusIcon, CalendarCheckIcon } from '../Icons'

// Add to calendar, offered ONLY on the reserve confirmation (user, 2026-12-11: "Only after reserving; drop it elsewhere").
// One tap does both (user: "Both phone calendar and My Calendar"):
//   - saves the event to the in-app My Calendar (savedStore: this device when signed out, user_calendar_entries when signed in),
//     never un-saving it if it was already there;
//   - hands the phone the event's .ics (lib/calendar.js), which the phone offers to add to its own calendar.
// `onUse` lets the confirmation stop its auto-close once the guest interacts. Icon only; the state is the icon and the label.
export default function AddToCalendarButton({ ev, onUse, className = '' }) {
  const { ids } = useSaved()
  const [added, setAdded] = useState(false)
  const done = added || ids.has(ev?.id)
  const add = () => {
    if (!ev?.id) return
    onUse?.()
    if (!savedStore.get().ids.has(ev.id)) savedStore.toggle(supabase, ev.id)
    try { downloadIcs(ev) } catch { /* the in-app save still happened */ }
    setAdded(true)
  }
  return (
    <button type="button" onClick={add} aria-label={done ? 'Added to your calendar. Add to phone calendar again' : 'Add to calendar'} data-testid="reserved-calendar" data-added={done || undefined}
      className={`flex h-14 w-16 shrink-0 items-center justify-center rounded-2xl ring-1 transition active:scale-[0.98] ${done ? 'bg-brand/25 text-brand ring-brand' : 'bg-brand/[0.06] text-brand ring-brand/55'} ${className}`}>
      {done ? <CalendarCheckIcon width="22" height="22" /> : <CalendarPlusIcon width="22" height="22" />}
    </button>
  )
}
