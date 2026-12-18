import { useEffect, useState } from 'react'
import { recapSocialOn, formatGoingCount } from '../lib/recapSocial'
import { listEventGoingCounts } from '../lib/recapSocialApi'

// "N going" on an event (hidden behind the recap social flag). Renders nothing while the flag is off,
// while loading, when nobody is going yet, or when the staged SQL is not applied.
const cache = new Map()

export function useGoingCount(eventId, enabled = recapSocialOn()) {
  const [n, setN] = useState(() => (eventId && cache.has(eventId) ? cache.get(eventId) : null))
  useEffect(() => {
    if (!enabled || !eventId) { setN(null); return }
    if (cache.has(eventId)) { setN(cache.get(eventId)); return }
    let live = true
    listEventGoingCounts([eventId]).then(map => {
      const v = Number(map[eventId] || 0)
      cache.set(eventId, v)
      if (live) setN(v)
    }, () => { if (live) setN(null) })
    return () => { live = false }
  }, [eventId, enabled])
  return enabled ? n : null
}

export default function GoingCount({ eventId, count, className = '', testid = 'going-count' }) {
  const fetched = useGoingCount(count === undefined ? eventId : null)
  const label = formatGoingCount(count === undefined ? fetched : count)
  if (!label) return null
  return (
    <span data-testid={testid} className={'inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2 py-0.5 text-[11px] font-semibold text-foreground/85 ' + className}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></svg>
      {label}
    </span>
  )
}
