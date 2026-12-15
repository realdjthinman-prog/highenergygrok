import { useEffect, useState } from 'react'

// Live matchMedia: true while the query matches. Server / no matchMedia: false.
export function useMedia(query) {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  const [on, setOn] = useState(get)
  useEffect(() => {
    const mq = window.matchMedia?.(query)
    if (!mq) return undefined
    const f = () => setOn(mq.matches)
    f()
    mq.addEventListener?.('change', f)
    return () => mq.removeEventListener?.('change', f)
  }, [query])
  return on
}

// The desktop layouts (home grid, two-column event page) start here. Phones and tablets keep the swiper.
export const DESKTOP_QUERY = '(min-width: 1024px)'
export const useDesktop = () => useMedia(DESKTOP_QUERY)
