import { useCallback, useEffect, useState } from 'react'
import { importStatus, myConnections } from './socialImportApi'
import { importErrorText } from './socialImport'

// GET /status once per page: null while loading, { enabled } after. Off (or no backend yet) -> hide the entry points.
let statusCache = null
export function useImportStatus(enabled = true) {
  const [s, setS] = useState(statusCache)
  useEffect(() => {
    if (!enabled || statusCache) return
    let live = true
    importStatus().then(r => { statusCache = r; if (live) setS(r) }, () => { if (live) setS({ enabled: false }) })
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
  useEffect(() => { if (enabled) reload() }, [enabled, reload])
  return { conns, error, reload }
}
