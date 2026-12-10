// <link rel="canonical"> for the app: always https://highenergy.app + the current path (no query), whichever host serves the
// app (www, *.vercel.app previews). Crawlers get server-rendered pages with the same canonical (middleware.js).
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { SITE_ORIGIN } from './eventSeo.js'

export const canonicalFor = (pathname) => SITE_ORIGIN + (pathname && pathname.startsWith('/') ? pathname : '/')

export function useCanonical() {
  const { pathname } = useLocation()
  useEffect(() => {
    let link = document.querySelector('link[rel="canonical"]')
    if (!link) { link = document.createElement('link'); link.rel = 'canonical'; document.head.appendChild(link) }
    link.href = canonicalFor(pathname)
  }, [pathname])
}
