import { useCallback, useEffect, useRef, useState } from 'react'
import { importStatus, myConnections } from './socialImportApi'
import { importErrorText } from './socialImport'

// GET /status once per page: null while loading, { enabled } after. Off (or no backend yet) -> hide the entry points.
// A failed check (no token yet, network, 5xx) is marked `unavailable` and is NOT cached, so the next mount asks again
// instead of hiding Connected accounts / Import for the rest of the visit.
let statusCache = null
export function useImportStatus(enabled = true) {
  const [s, setS] = useState(statusCache)
  useEffect(() => {
    if (!enabled || statusCache) return
    let live = true
    importStatus().then(r => { if (!r?.unavailable) statusCache = r; if (live) setS(r) })
    return () => { live = false }
  }, [enabled])
  return s
}

// my_social_connections(): { conns: null (loading) | [], error: '' | message, reload }.
export function useConnections(enabled) {
  const [conns, setConns] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try { setConns(await myConnections()); setError('') }
    catch (e) { setError(importErrorText(e)); setConns(c => c || []) }
  }, [])
  const wasEnabled = useRef(false)
  useEffect(() => {
    if (enabled && !wasEnabled.current) reload()
    wasEnabled.current = !!enabled
  }, [enabled, reload])
  return { conns, error, reload }
}

// True when the status check itself failed (not "switched off"). Callers that list the user's own connections still try
// the RPC in that case: it only needs sign-in.
export const statusUnavailable = (s) => !!s && s.unavailable === true
