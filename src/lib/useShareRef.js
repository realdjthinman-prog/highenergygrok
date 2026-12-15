import { useEffect, useState } from 'react'
import { useAuth } from './auth'
import { myBadges } from './rolesApi'
import { userRef } from './shareAttribution'

// The sharer's own ref code (shareAttribution.js userRef), only for a signed-in promoter, venue, admin or DJ. Everyone else: '' (their links carry no ref).
// "DJ" is a badge, not a role, so it is asked once per account (my_badges) and remembered for the page's life.
const djCache = new Map()
export function useShareRef() {
  const { user, isAdmin, roles } = useAuth()
  const uid = user?.id || ''
  const byRole = !!uid && (isAdmin === true || (Array.isArray(roles) && roles.length > 0))
  const [dj, setDj] = useState(() => (uid ? djCache.get(uid) === true : false))
  useEffect(() => {
    if (!uid || byRole) return undefined
    if (djCache.has(uid)) { setDj(djCache.get(uid) === true); return undefined }
    let live = true
    myBadges().then(list => {
      const is = Array.isArray(list) && list.some(b => /^dj$/i.test(String(b?.label || '').trim()))
      djCache.set(uid, is); if (live) setDj(is)
    }, () => {})
    return () => { live = false }
  }, [uid, byRole])
  return byRole || dj ? userRef(uid) : ''
}
