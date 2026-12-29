import { useLayoutEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { cityStore } from '../lib/selectedCityStore.js'

// Handles ?city= on client-side navigation. The first page load is handled in main.jsx before rendering.
export default function CityParamTracker() {
  const location = useLocation()
  const navigate = useNavigate()
  useLayoutEffect(() => {
    if (!new URLSearchParams(location.search).has('city')) return
    // Only consume the parameter if it is still in the address bar (not a stale router entry).
    if (!new URLSearchParams(window.location.search).has('city')) return
    const search = cityStore.consumeUrl(window.location.search)
    if (search !== null) {
      navigate({ pathname: location.pathname, search, hash: location.hash }, { replace: true, state: location.state, preventScrollReset: true })
    }
  }, [location, navigate])
  return null
}
