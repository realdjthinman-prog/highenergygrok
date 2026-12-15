import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { parseAttribution, syncTouches } from '../lib/shareAttribution'
import { trackAction } from '../lib/trackAction'

// Two quiet jobs, no screen:
//  1. a visit that arrives on a page other than /e/<id> with ?utm_source= / ?ref= (a promoter page, a pass link, a genre page) is counted as a 'share_open'
//     (event links are counted in App.jsx ShareRedirect, which knows the event). Once per tab session per address.
//  2. once someone is signed in, the events they arrived from (kept on the device by rememberTouch) are handed to the database
//     (share_touch), so their RSVP / ticket / pass can be credited to the channel and the promoter. Silent until the SQL is applied.
export const seenThisSession = (key) => {
  try { const k = 'he-seen:' + key; if (sessionStorage.getItem(k)) return true; sessionStorage.setItem(k, '1'); return false } catch { return false }
}

export default function AttributionTracker() {
  const { pathname, search } = useLocation()
  const { user } = useAuth()
  const uid = user?.id || ''
  useEffect(() => {
    if (pathname.startsWith('/e/')) return
    const q = new URLSearchParams(search)
    if (q.get('focus')) return   // the swiper, after the /e/<id> redirect: ShareRedirect already counted it
    const att = parseAttribution(search)
    if (!att) return
    if (seenThisSession(pathname + '|' + att.source + '|' + att.ref)) return
    trackAction('share_open', { channel: att.source, ref: att.ref || pathname.slice(0, 60) })
  }, [pathname, search])
  useEffect(() => {
    if (!uid) return undefined
    const t = setTimeout(() => { syncTouches(supabase) }, 1500)
    return () => clearTimeout(t)
  }, [uid, pathname])
  return null
}
