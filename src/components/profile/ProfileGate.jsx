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
import { getMyPendingInvite } from '../../lib/profileInviteApi'
import { invitePending, rememberedInviteCode, forgetInviteCode } from '../../lib/profileInvites'
import { InviteClaimStep, InviteClaimed } from './InviteWelcome'
import { useSheetPresence } from '../../lib/sheetPresence'

// Personal invite welcome: shown while the signed-in person's invite (matched by their confirmed phone) is unclaimed, on the pages
// where the welcome sheet may open, and also on /profile once onboarded. Before the invite migration getMyPendingInvite answers null.
function InviteGate({ user, profile, onDone }) {
  useSheetPresence()
  const [result, setResult] = useState(null)
  const [invite, setInvite] = useState(null)
  useEffect(() => { let live = true; getMyPendingInvite().then(r => { if (live) setInvite(r) }); return () => { live = false } }, [user.id])
  if (!result && !invitePending(invite)) return null
  const done = () => { forgetInviteCode(); profileStore.reload().catch(() => {}); onDone() }
  return (
    <>
      <div className="badge-sheet-dim" onClick={done} aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-label="Your invite" tabIndex={-1} className="badge-sheet animate-sheet-in max-h-[92vh] overflow-y-auto" data-testid="invite-welcome">
        <div className="px-1 pb-2 pt-3">
          {result
            ? <InviteClaimed result={result} onDone={done} />
            : <InviteClaimStep invite={invite} profile={profile} code={rememberedInviteCode()} onClaimed={setResult} onSkip={done} />}
        </div>
      </div>
    </>
  )
}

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
  if (!closed && !forced && !pathname.startsWith('/i/') && (welcomeMayOpenOn(pathname, search) || /^\/profile\/?$/.test(pathname)) && pathname !== '/welcome') {
    return <InviteOrWelcome user={user} profile={st.profile} closed={closed} closeForVisit={closeForVisit} pathname={pathname} search={search} saveContact={saveContact} />
  }
  if (!st.profile.onboarded && !closed && welcomeMayOpenOn(pathname, search) && pathname !== '/welcome') {
    return <WelcomeSheet mode="welcome" user={user} profile={st.profile} saveContact={saveContact}
      onClose={(why) => { if (why === 'dismiss') saveMyProfile({ skip_welcome: true }).catch(() => {}); closeForVisit() }} />
  }
  return null
}

function InviteOrWelcome({ user, profile, closeForVisit, pathname, search, saveContact }) {
  const [checked, setChecked] = useState(false)
  const [has, setHas] = useState(false)
  const [doneInvite, setDoneInvite] = useState(false)
  useEffect(() => {
    let live = true
    getMyPendingInvite().then(r => { if (live) { setHas(invitePending(r)); setChecked(true) } }, () => { if (live) setChecked(true) })
    return () => { live = false }
  }, [user.id])
  if (!checked) return null
  if (has && !doneInvite) return <InviteGate user={user} profile={profile} onDone={() => { setDoneInvite(true); closeForVisit() }} />
  if (!profile.onboarded && welcomeMayOpenOn(pathname, search)) {
    return <WelcomeSheet mode="welcome" user={user} profile={profile} saveContact={saveContact}
      onClose={(why) => { if (why === 'dismiss') saveMyProfile({ skip_welcome: true }).catch(() => {}); closeForVisit() }} />
  }
  return null
}
