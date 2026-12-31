import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { featuredPastMap } from './pastFeatured.js'

// Loads public.list_featured_past_events() once per page load (shared by every past-events surface).
// -> Map(event_id -> stats) when loaded; null while loading or if the call failed (callers then show no past events,
// never all of them).
let cache = null
let inflight = null

export function loadFeaturedPast() {
  if (cache) return Promise.resolve(cache)
  if (!inflight) {
    inflight = Promise.resolve(supabase.rpc('list_featured_past_events'))
      .then(({ data, error }) => {
        inflight = null
        if (error) return null
        cache = featuredPastMap(data)
        return cache
      }, () => { inflight = null; return null })
  }
  return inflight
}

export function useFeaturedPast() {
  const [stats, setStats] = useState(() => cache)
  useEffect(() => {
    if (stats) return undefined
    let live = true
    loadFeaturedPast().then(m => { if (live && m) setStats(m) })
    return () => { live = false }
  }, [stats])
  return stats
}
