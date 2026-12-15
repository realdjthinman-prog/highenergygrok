// Mounted once in the app shell. Loads the signed-in person's profile (profileStore) and opens:
//   - the booking check when a booking flow asked for it (requireContact -> CONTACT_EVENT) and something is missing
//   - the welcome sheet on a safe page while the profile isn't onboarded (never over sign-in, a claim, checkout or a ticket)
// Renders nothing until the profile migration is live (profileStore.available === true); ContactPrompt covers that case.
import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { CONTACT_EVENT } from '../../lib/phoneAuth'
import { profileStore, useProfile, saveMyProfile } from '../../lib/profileApi'
import { welcomeMayOpenOn, bookingCheckMayOpenOn } from '../../lib/profile'
import WelcomeSheet from './WelcomeSheet'

const CLOSED_KEY = (uid) => 'he_welcome_closed_' + uid

export default function ProfileGate() {
  const { ready, user, saveContact } = useAuth()
  const { pathname, search } = useLocation()
  const st = useProfile()
  const [forced, setForced] = useState(false)
  const [closed, setClosed] = useState(false)
  useEffect(() => { if (ready) profileStore.attach(user?.id || null) }, [ready, user?.id])
  useEffect(() => {
    const on = () => setForced(true)
    window.addEventListener(CONTACT_EVENT, on)
    return () => window.removeEventListener(CONTACT_EVENT, on)
  }, [])
  useEffect(() => {
    try { setClosed(!!user && window.sessionStorage.getItem(CLOSED_KEY(user.id)) === '1') } catch { setClosed(false) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!ready || !user || st.available !== true || !st.profile || st.uid !== user.id) return null
  const closeForVisit = () => { try { window.sessionStorage.setItem(CLOSED_KEY(user.id), '1') } catch { /* private mode */ } setClosed(true) }
  if (forced && bookingCheckMayOpenOn(pathname)) {
    return <WelcomeSheet mode="booking" user={user} profile={st.profile} saveContact={saveContact} onClose={() => setForced(false)} />
  }
  if (!st.profile.onboarded && !closed && welcomeMayOpenOn(pathname, search) && pathname !== '/welcome') {
    return <WelcomeSheet mode="welcome" user={user} profile={st.profile} saveContact={saveContact}
      onClose={(why) => { if (why === 'dismiss') saveMyProfile({ skip_welcome: true }).catch(() => {}); closeForVisit() }} />
  }
  return null
}
