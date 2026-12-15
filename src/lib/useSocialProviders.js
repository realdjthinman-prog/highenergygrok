import { useEffect, useMemo, useState } from 'react'
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './supabase'
import { createProviderSettings, cameFromMeta, orderProviders, captureMetaVisit } from './socialAuth'

// One shared, briefly cached read of Supabase's public auth settings (which providers are switched on in the dashboard).
// Buttons appear on their own once a provider is enabled there: no redeploy. A failed read means no social buttons.
const settings = createProviderSettings({
  fetchFn: (url, init) => fetch(url, init),
  url: SUPABASE_URL + '/auth/v1/settings',
  anonKey: SUPABASE_ANON_KEY,
})

export const prefetchSocialProviders = () => { settings.get() }

// Call once at start-up: remembers (for this tab) that the visitor came from Facebook / Instagram.
export function captureAcquisition() {
  if (typeof window === 'undefined') return false
  let storage = null
  try { storage = window.sessionStorage } catch { /* blocked */ }
  return captureMetaVisit({ search: window.location.search, referrer: document.referrer, userAgent: navigator.userAgent, storage })
}

export function useSocialProviders() {
  const [list, setList] = useState(() => settings.peek() || [])
  useEffect(() => {
    let live = true
    settings.get().then(l => { if (live) setList(l) })
    return () => { live = false }
  }, [])
  return useMemo(() => {
    let storage = null
    try { storage = window.sessionStorage } catch { /* blocked */ }
    return orderProviders(list, { meta: cameFromMeta(storage), userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent })
  }, [list])
}
