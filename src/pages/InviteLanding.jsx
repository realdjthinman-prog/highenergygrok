// /i/<code>: a personal profile invite link. Greets the person by the name Thinman chose, right away, before sign-in.
// The preview never includes a phone number. Claiming only works for the account signed in with the invited phone number
// (the database matches on the confirmed phone), so a forwarded link can't take someone else's profile.
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useProfile, profileStore } from '../lib/profileApi'
import { getInvitePreview, getMyPendingInvite } from '../lib/profileInviteApi'
import { invitePath, rememberInviteCode } from '../lib/profileInvites'
import { InviteHero, InviteClaimStep, InviteClaimed } from '../components/profile/InviteWelcome'

export default function InviteLanding() {
  const { code } = useParams()
  const auth = useAuth()
  const st = useProfile()
  const [state, setState] = useState({ status: 'loading', invite: null })
  const [mine, setMine] = useState(undefined)
  const [claimed, setClaimed] = useState(null)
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
  if (auth.user && mine && !mine.claimed) {
    return wrap(<InviteClaimStep invite={{ ...state.invite, ...mine }} profile={st.profile} code={code} onClaimed={(r) => { setClaimed(r); profileStore.reload().catch(() => {}) }} onSkip={() => { window.location.assign('/') }} />)
  }
  if (auth.user && mine && mine.claimed) return wrap(<InviteClaimed result={mine} onDone={() => {}} />)

  return wrap(
    <>
      <InviteHero invite={state.invite} />
      {!auth.user ? (
        <Link to={'/signin?next=' + encodeURIComponent(invitePath(code))} className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg" data-testid="invite-signin">
          Claim with your phone number
        </Link>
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
