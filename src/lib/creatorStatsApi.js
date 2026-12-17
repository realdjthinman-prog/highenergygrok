// Creator stats for /me/events: GET /api/rsvp/event-stats?ids=... (api/_lib/ticketActions.js). Counts only, for events the caller manages.
// Never throws: if the API or its SQL is not there (or the answer is bad) the rows simply show no numbers.
import { useEffect, useMemo, useState } from 'react'
import { call } from './rsvpApi'
import { statIds } from './creatorPolish'

export async function getEventStats(ids) {
  if (!ids?.length) return {}
  try {
    const r = await call('event-stats', { query: '?ids=' + ids.map(encodeURIComponent).join(','), auth: true })
    return r && typeof r.stats === 'object' && r.stats ? r.stats : {}
  } catch { return {} }
}

/** { [eventId]: stat } for the events worth asking about; {} until it lands or when unavailable. */
export function useEventStats(events, on = true) {
  const ids = useMemo(() => (on ? statIds(events) : []), [events, on])
  const key = ids.join(',')
  const [stats, setStats] = useState({})
  useEffect(() => {
    if (!ids.length) { setStats({}); return undefined }
    let live = true
    getEventStats(ids).then((s) => { if (live) setStats(s) })
    return () => { live = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  return stats
}
