import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useInstallState, promptInstall } from '../lib/install'
import { shareLink } from '../lib/share'
import { UserIcon, ShareIcon, StarIcon } from '../components/Icons'
import { useFollows, nextEventFor } from '../lib/follow'
import { loadEvents } from '../lib/events'
import { eventStatus, formatDateRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useAuth } from '../lib/auth'
import { userLabel } from '../lib/authCore'
import MediaMovePanel from '../components/MediaMovePanel'
import BadgeRow from '../components/BadgeRow'
import { listRoleRequests } from '../lib/rolesApi'
import { adminModerationCounts } from '../lib/moderationApi'
import { blockedNotice } from '../lib/moderation'
import ConnectedAccounts from '../components/ConnectedAccounts'

function Row({ children, ...p }) {
  return <div className="flex items-center justify-between gap-3 border-t border-white/10 first:border-t-0 px-4 py-3 min-h-[56px]" {...p}>{children}</div>
}

// "Your entertainers": who you follow and when you can next catch them. Tap a row to open that event in the swiper.
function Entertainers() {
  const follows = useFollows()
  const [events, setEvents] = useState(null)
  const hasAny = follows.items.length > 0

  useEffect(() => {
    if (!hasAny || events) return
    let live = true
    loadEvents().then(r => { if (live) setEvents(r.events) })
    return () => { live = false }
  }, [hasAny, events])

  return (
    <section aria-label="Your entertainers" data-testid="your-entertainers">
      <h2 className="mb-2 px-1 text-lg font-semibold">Your entertainers</h2>
      {!hasAny ? (
        <div className="card p-5 text-sm text-gray-400">
          <p className="mb-3 flex items-center gap-2 text-gray-200"><StarIcon width="16" height="16" className="text-brand" /> Follow the artists, DJs and sounds you like.</p>
          Tap a name on any event, or the Follow button, and their next event shows up here.
          <Link to="/" className="mt-3 flex min-h-[44px] items-center justify-center rounded-full bg-brand font-semibold text-brand-fg">Find events</Link>
        </div>
      ) : (
        <ul className="card overflow-hidden">
          {[...follows.items].sort((a, b) => a.name.localeCompare(b.name)).map(f => {
            const hit = events ? nextEventFor(f.key, events, eventStatus) : null
            const ev = hit?.event
            return (
              <li key={f.key} className="flex items-center gap-3 border-t border-white/10 px-4 py-3 first:border-t-0">
                <Link to={ev ? `/?focus=${encodeURIComponent(ev.id)}` : '/'} className="min-h-[44px] min-w-0 flex-1 py-0.5">
                  <p className="truncate font-medium">{f.name}</p>
                  <p className="line-clamp-2 text-sm text-gray-400">
                    {!events ? 'Looking for their next event…'
                      : !ev ? 'No events listed yet'
                      : hit.past ? `Last seen ${formatDateRange(ev)} · ${eventTitle(ev)}`
                      : `${eventStatus(ev) === 'live' ? 'On now' : `Next: ${formatDateRange(ev)}`} · ${ev.venue || eventTitle(ev)}`}
                  </p>
                </Link>
                <button type="button" onClick={() => follows.unfollow(f.key)} className="touch shrink-0 rounded-full bg-brand/15 px-4 text-sm font-medium text-brand ring-1 ring-brand/40" aria-label={`Unfollow ${f.name}`}>Following</button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

// Admins: pending access requests, for the small count on the Access requests row.
function usePendingCount(enabled) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!enabled) return
    let live = true
    listRoleRequests('pending', 100, 0).then(r => { if (live) setN(r.length) }, () => {})
    return () => { live = false }
  }, [enabled])
  return n
}

export default function Profile() {
  const install = useInstallState()
  const auth = useAuth()
  const [note, setNote] = useState('')
  const pendingN = usePendingCount(auth.isAdmin)
  const [modN, setModN] = useState(0)   // events waiting for approval (admins)
  useEffect(() => { if (auth.isAdmin) adminModerationCounts().then(c => setModN(c?.pending_events || 0), () => {}) }, [auth.isAdmin])
  const blocked = auth.isAdmin ? null : blockedNotice(auth.account)
  const latest = auth.access?.latest_request
  const pendingReq = auth.access?.pending_request || auth.access?.pending_requests?.[0]

  async function share() {
    const r = await shareLink({ title: 'High Energy Events', text: 'Detroit nightlife, past, now and next.', url: window.location.origin })
    if (r === 'copied') { setNote('Link copied'); setTimeout(() => setNote(''), 1800) }
  }

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Profile</h1>

      <section className="card p-5">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><UserIcon width="28" height="28" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-bold">{userLabel(auth.user)}</p>
            <p className="truncate text-sm text-gray-400">{auth.user ? (auth.user.email || 'Signed in') + (auth.isAdmin ? ' · admin' : '') : 'Sign in to save events and add your badges.'}</p>
          </div>
        </div>
        {auth.user && <BadgeRow roles={auth.roles} />}
      </section>
      {blocked && (
        <section className="card border border-amber-500/30 p-4 text-sm" role="status" data-testid="account-blocked">
          <p className="font-medium text-amber-300">{blocked.title}</p>
          <p className="mt-1 text-gray-300">{blocked.body}</p>
        </section>
      )}
      {auth.user ? (
        <div className="flex gap-2">
          <Link to="/me/events" className="flex flex-1 min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">My events</Link>
          <button type="button" onClick={() => auth.signOut()} className="min-h-[48px] rounded-control bg-raised px-4">Sign out</button>
        </div>
      ) : (
        <Link to="/signin?next=%2Fprofile" className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">Sign in</Link>
      )}

      <Entertainers />

      <ConnectedAccounts />

      {auth.isAdmin && <MediaMovePanel />}

      <section className="card overflow-hidden" aria-label="App">
        <Row>
          <div>
            <p className="font-medium">Install app</p>
            <p className="text-xs text-gray-400">
              {install === 'installed' && 'Installed. You’re using the app.'}
              {install === 'prompt' && 'Full-screen, instant launch, offline-ready.'}
              {install === 'ios' && 'Tap Share, then “Add to Home Screen”.'}
              {install === 'none' && 'Use your browser’s menu: “Install app” or “Add to Home Screen”.'}
            </p>
          </div>
          {install === 'prompt' && (
            <button type="button" onClick={promptInstall} className="min-h-[44px] rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">Install</button>
          )}
          {install === 'ios' && <ShareIcon className="text-brand" />}
        </Row>
        <Row>
          <p className="font-medium">Share this app</p>
          <button type="button" onClick={share} className="touch gap-2 rounded-control bg-raised px-4 text-sm"><ShareIcon width="18" height="18" /> {note || 'Share'}</button>
        </Row>
        {auth.canCreate && (
        <Row>
          <p className="font-medium">Post an event</p>
          <Link to="/create" className="touch rounded-control bg-raised px-4 text-sm">Create</Link>
        </Row>
        )}
        {auth.user && auth.accessReady && !auth.canCreate && (
        <Row data-testid="request-access-row">
          <div className="min-w-0">
            <p className="font-medium">Post events?</p>
            <p className="text-xs text-gray-400">{pendingReq ? 'Your request is being reviewed.' : latest?.status === 'denied' ? 'You can request again anytime.' : 'For promoters and venues.'}</p>
          </div>
          <Link to="/create" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{pendingReq ? 'View request' : 'Request access'}</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Moderation</p>
          <Link to="/admin/moderation" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-moderation-link">
            Review{modN > 0 && <span className="min-w-[20px] rounded-full bg-primary px-1.5 text-center text-[11px] font-bold leading-5 text-primary-foreground" aria-label={`${modN} events waiting`}>{modN}</span>}
          </Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Access requests</p>
          <Link to="/admin/access" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-access-link">
            Review{pendingN > 0 && <span className="min-w-[20px] rounded-full bg-primary px-1.5 text-center text-[11px] font-bold leading-5 text-primary-foreground" aria-label={`${pendingN} pending`}>{pendingN}</span>}
          </Link>
        </Row>
        )}
      </section>
    </div>
  )
}
