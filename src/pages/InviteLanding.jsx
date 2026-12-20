// /i/<code>: a personal profile invite link. Greets the person by the name Thinman chose, right away, before sign-in.
// The preview never includes a phone number. Claiming only works for the account signed in with the invited phone number
// (the database matches on the confirmed phone), so a forwarded link can't take someone else's profile.
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useProfile, profileStore } from '../lib/profileApi'
import { getInvitePreview, getMyPendingInvite } from '../lib/profileInviteApi'
import { invitePath, rememberInviteCode } from '../lib/profileInvites'
import { InviteHero, InviteClaimStep, InviteClaimed } from '../components/profile/InviteWelcome'
import { InvitePageHero, InvitePageCard } from '../components/profile/InvitePagePreview'
import { invitePage } from '../lib/profileInvites'
import { claimMyProfileInvite } from '../lib/profileInviteApi'

export default function InviteLanding() {
  const { code } = useParams()
  const auth = useAuth()
  const st = useProfile()
  const [state, setState] = useState({ status: 'loading', invite: null })
  const [mine, setMine] = useState(undefined)
  const [claimed, setClaimed] = useState(null)
  const [autoErr, setAutoErr] = useState('')
  const autoTried = useRef(false)
  const page = invitePage(state.invite) || invitePage(mine)
  // An invite that carries a page claims itself once the invited phone number is signed in (the name is the invited name).
  useEffect(() => {
    if (!page || !auth.user || !mine || mine.claimed || claimed || autoTried.current) return
    autoTried.current = true
    claimMyProfileInvite(code, null).then(r => { setClaimed(r); profileStore.reload().catch(() => {}) }, e => setAutoErr(e?.message || 'Could not claim. Try again.'))
  }, [page, auth.user, mine, claimed, code]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rememberInviteCode(code) }, [code])
  useEffect(() => { let live = true; getInvitePreview(code).then(r => { if (live) setState(r) }); return () => { live = false } }, [code])
  useEffect(() => {
    if (!auth.user) { setMine(undefined); return }
    let live = true
    getMyPendingInvite().then(r => { if (live) setMine(r) })
    return () => { live = false }
  }, [auth.user?.id, claimed]) // eslint-disable-line react-hooks/exhaustive-deps

  const wrap = (children) => <div className="page-content mx-auto max-w-md space-y-4 py-6" data-testid="invite-landing">{children}</div>
  if (state.status === 'loading') return wrap(<p className="text-sm text-gray-400" role="status">Loading…</p>)
  if (state.status === 'missing') return wrap(<p className="text-sm text-gray-400">Invites aren’t open yet. <Link to="/" className="text-primary">Go to High Energy</Link></p>)
  if (state.status !== 'ok') return wrap(<p className="text-sm text-gray-400">This invite link isn’t valid. <Link to="/" className="text-primary">Go to High Energy</Link></p>)

  if (claimed) return wrap(<InviteClaimed result={claimed} onDone={() => { profileStore.reload().catch(() => {}) }} />)
  if (page && auth.user && mine && !mine.claimed && !autoErr) {
    return wrap(<><InvitePageHero invite={state.invite} /><InvitePageCard page={page} /><p className="text-center text-sm text-gray-400" role="status">Claiming your page…</p></>)
  }
  if (auth.user && mine && !mine.claimed) {
    return wrap(<InviteClaimStep invite={{ ...state.invite, ...mine }} profile={st.profile} code={code} onClaimed={(r) => { setClaimed(r); profileStore.reload().catch(() => {}) }} onSkip={() => { window.location.assign('/') }} />)
  }
  if (auth.user && mine && mine.claimed) return wrap(<InviteClaimed result={mine} onDone={() => {}} />)

  return wrap(
    <>
      {page ? <><InvitePageHero invite={state.invite} /><InvitePageCard page={page} /></> : <InviteHero invite={state.invite} />}
      {autoErr && <p className="text-center text-sm text-red-400" role="alert">{autoErr}</p>}
      {!auth.user ? (
        <>
          <Link to={'/signin?next=' + encodeURIComponent(invitePath(code))} className="flex min-h-[52px] items-center justify-center rounded-2xl bg-brand text-lg font-bold text-brand-fg" data-testid="invite-signin">
            {page ? 'Claim my page' : 'Claim with your phone number'}
          </Link>
          {page && <p className="text-center text-sm text-gray-500">Sign in with the phone number this invite was sent to.</p>}
        </>
      ) : mine === undefined ? (
        <p className="text-center text-sm text-gray-400" role="status">Checking your invite…</p>
      ) : (
        <div className="space-y-2 text-center text-sm text-gray-300" data-testid="invite-other-account">
          <p>This invite is for the phone number it was sent to. Sign in with that phone number to claim it.</p>
          <Link to="/" className="text-primary underline">Go to High Energy</Link>
        </div>
      )}
    </>,
  )
}
