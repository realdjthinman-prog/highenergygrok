// Convert a venue-local date + time to a UTC ISO string without extra dependencies.
// localToUtcIso('2026-12-11', '22:00', 'America/Chicago') -> '2026-12-12T04:00:00.000Z'

// A missing or unparseable time is date-only: do not invent midnight.
export function localToUtcIso(dateStr, timeStr, tz) {
  if (!dateStr || !tz || !timeStr || !String(timeStr).trim()) return null
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm] = String(timeStr).trim().split(':').map(Number)
  if ([y, m, d, hh, mm].some(Number.isNaN)) return null
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    })
    const wall = Date.UTC(y, m - 1, d, hh, mm)
    const offsetAt = (ms) => {
      const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]))
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - ms
    }
    let utc = wall - offsetAt(wall)
    utc = wall - offsetAt(utc) // second pass settles DST edges
    return new Date(utc).toISOString()
  } catch {
    return null // invalid timezone
  }
}

// Start/end instants for the form's single date; an end time at/before the start rolls to the next day.
export function formInstants(eventDate, startTime, endTime, tz) {
  const startsAt = localToUtcIso(eventDate, startTime, tz)
  let endsAt = null
  if (startsAt && endTime) {
    endsAt = localToUtcIso(eventDate, endTime, tz)
    if (endsAt && endsAt <= startsAt) {
      const [y, m, d] = eventDate.split('-').map(Number)
      const next = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10)
      endsAt = localToUtcIso(next, endTime, tz)
    }
  }
  return { startsAt, endsAt }
}
