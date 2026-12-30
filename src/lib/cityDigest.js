// Weekly Thursday city digest email mechanism (feature-flagged behind CITY_DIGEST_ENABLED; not scheduled or sending yet).
import { cityFromAddress } from './text.js'
import { dateKey, todayKey, dayDiff } from './eventTime.js'

const slugify = (raw) =>
  String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\./g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

function eventCitySlug(ev) {
  const rawCity = String(ev?.venue_info?.city || '').trim() || String(cityFromAddress(ev?.venue_address || '') || '').trim()
  const rawState = String(ev?.venue_info?.state || '').trim().toUpperCase()
  const s = slugify(rawCity)
  if (!s) return ''
  if ((s === 'washington' && (!rawState || rawState === 'DC')) || s === 'dc') return 'washington-dc'
  return s
}

export function cityDigestEnabled(env = {}) {
  const v = String(env?.CITY_DIGEST_ENABLED || '').trim().toLowerCase()
  return v === '1' || v === 'true' || v === 'yes'
}

export function isThursdayDigestDay(now = new Date(), tz = 'America/Detroit') {
  try {
    const weekday = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now)
    return weekday === 'Thu'
  } catch {
    return now.getUTCDay() === 4
  }
}

export function selectWeekendEventsForCity(events = [], citySlug = '', now = new Date(), tz = 'America/Detroit') {
  const target = slugify(citySlug)
  if (!target) return []
  const today = todayKey(tz, now)
  return (Array.isArray(events) ? events : [])
    .filter((ev) => {
      if (!ev || ev.status === 'cancelled' || ev.status === 'postponed') return false
      if (eventCitySlug(ev) !== target) return false
      const dk = dateKey(ev.event_date)
      if (!dk) return false
      const diff = dayDiff(today, dk)
      return diff >= 0 && diff <= 3
    })
    .sort((a, b) => String(dateKey(a.event_date)).localeCompare(String(dateKey(b.event_date))))
}
