import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useInstallState, promptInstall } from '../lib/install'
import { shareLink } from '../lib/share'
import { trackAction } from '../lib/trackAction'
import { UserIcon, ShareIcon, StarIcon } from '../components/Icons'
import { useFollows, nextEventFor, followStore } from '../lib/follow'
import { catSlugOf, catHref, CAT_KIND_LABEL } from '../lib/categoryFollow'
import { useCategoryMeta } from '../components/CategoryPicker'
import { loadEvents } from '../lib/events'
import { eventStatus, formatDateRange } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { useAuth } from '../lib/auth'
import { accountContactLine } from '../lib/phoneAuth'
import { userLabel } from '../lib/authCore'
import BadgeRow from '../components/BadgeRow'
import { VipBadge } from '../components/profile/InviteWelcome'
import ApprovalCard from '../components/ApprovalCard'
import { postingRow } from '../lib/creatorPolish'
import { canAccessDjFlyers, parseBatchIdFromNotification, cleanNotificationBody } from '../lib/djFlyers'
import { useNotifications } from '../components/OwnerMedia'
import { listRoleRequests } from '../lib/rolesApi'
import { adminModerationCounts } from '../lib/moderationApi'
import { blockedNotice } from '../lib/moderation'
import ConnectedAccounts from '../components/ConnectedAccounts'
import NotificationSettings from '../components/NotificationSettings'
import MarketingEmailSetting from '../components/MarketingEmailSetting'
import Avatar from '../components/Avatar'
import ProfileEditSheet from '../components/profile/ProfileEditSheet'
import { SocialLinks } from '../components/profile/SocialFields'
import { myPromoterRequest } from '../lib/profileApi'
import { useProfile } from '../lib/profileApi'
import { cityLabel, djRequestState } from '../lib/profile'
import { useGenres } from '../components/profile/ProfileFields'
import { PencilIcon, TicketIcon, CalendarIcon } from '../components/Icons'
import { usePhase2 } from '../lib/accountApi'
import { venueRequestState } from '../lib/account'
import { SignInMethods, YourVenues, AccountData, useMyVenues } from '../components/profile/AccountSections'

// "Detroit, MI · Afrobeats, Amapiano" under the name
function ProfileFacts({ p }) {
  const genres = useGenres()
  const names = (p.genres || []).map(s => genres?.find(g => g.slug === s)?.label || s)
  const line = [cityLabel(p), names.join(', ')].filter(Boolean).join(' · ')
  return line ? <p className="truncate text-[12px] text-gray-500" data-testid="profile-facts">{line}</p> : null
}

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
          <p className="mb-3 flex items-center gap-2 text-gray-200"><StarIcon width="16" height="16" className="text-brand" /> Follow an entertainer to see their next event here.</p>
          <Link to="/" className="flex min-h-[44px] items-center justify-center rounded-full bg-brand font-semibold text-brand-fg">Find events</Link>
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

// "Sounds & holidays": the genres, holidays, event types and themes you follow (they lead your "For you" rows).
function CategoryFollows() {
  const { catItems } = useFollows()
  const meta = useCategoryMeta()
  if (!catItems.length) return null
  const list = [...catItems].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name))
  return (
    <section aria-label="Sounds and holidays you follow" data-testid="your-categories">
      <h2 className="px-1 text-lg font-semibold">Sounds & holidays</h2>
      <p className="mb-2 px-1 text-sm text-gray-400">They lead your “For you” rows on the events page. No emails or alerts.</p>
      <ul className="card overflow-hidden">
        {list.map(f => {
          const slug = catSlugOf(meta, f.kind, f.key)
          return (
            <li key={f.kind + ':' + f.key} className="flex items-center gap-3 border-t border-white/10 px-4 py-3 first:border-t-0">
              <Link to={catHref(slug)} className="min-h-[44px] min-w-0 flex-1 py-0.5">
                <p className="truncate font-medium">{f.name}</p>
                <p className="text-sm text-gray-400">{CAT_KIND_LABEL[f.kind] || ''}</p>
              </Link>
              <button type="button" onClick={() => followStore.unfollow(f.key, f.kind)} className="touch shrink-0 rounded-full bg-brand/15 px-4 text-sm font-medium text-brand ring-1 ring-brand/40" aria-label={`Unfollow ${f.name}`}>Following</button>
            </li>
          )
        })}
      </ul>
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
  const { unread: djNotes, markRead: markDjNotesRead } = useNotifications(auth.user?.id)
  const djBatchNotes = (djNotes || []).filter(n => n.kind === 'dj_batch_ready')
  const [note, setNote] = useState('')
  const pendingN = usePendingCount(auth.isAdmin)
  const [modN, setModN] = useState(0)   // events waiting for approval (admins)
  useEffect(() => { if (auth.isAdmin) adminModerationCounts().then(c => setModN(c?.pending_events || 0), () => {}) }, [auth.isAdmin])
  const blocked = auth.isAdmin ? null : blockedNotice(auth.account)
  const latest = auth.access?.latest_request
  const pendingReq = auth.access?.pending_request || auth.access?.pending_requests?.[0]
  // user profiles phase 1: with the migration live the page leads with the picture and name (Edit), then Your night, then Settings.
  // Without it (profileStore.available false) everything below renders exactly as before.
  const prof = useProfile()
  const live = !!auth.user && prof.available === true && !!prof.profile && prof.uid === auth.user.id
  // user profiles phase 2 (sign-in methods, venues, download, delete): only once its SQL answers
  const phase2 = usePhase2() === true && live
  const [venues, reloadVenues] = useMyVenues(live)
  const venueState = venueRequestState(venues?.request)
  const p = live ? prof.profile : null
  const [editing, setEditing] = useState(false)
  const creator = auth.canCreate || auth.isAdmin || ['promoter', 'venue', 'dj'].includes(p?.intent) || (auth.roles || []).length > 0
  const djState = djRequestState(p)
  // verified promoter: undefined = still loading / not available, null = no migration, else { request, is_promoter, page }
  const [promo, setPromo] = useState(undefined)
  useEffect(() => {
    if (!auth.user || !live) { setPromo(undefined); return }
    let on = true
    myPromoterRequest().then(r => { if (on) setPromo(r) }, () => { if (on) setPromo(null) })
    return () => { on = false }
  }, [auth.user?.id, live]) // eslint-disable-line react-hooks/exhaustive-deps
  const promoState = promo?.is_promoter ? 'approved' : promo?.request?.status === 'pending' ? 'pending' : promo?.request?.status === 'denied' ? 'denied' : 'none'

  async function share() {
    const r = await shareLink({ title: 'High Energy Events', text: 'Detroit nightlife, past, now and next.', url: window.location.origin })
    if (r === 'shared' || r === 'copied') trackAction('share', { channel: r === 'shared' ? 'native' : 'copy', ref: 'site' })
    if (r === 'copied') { setNote('Link copied'); setTimeout(() => setNote(''), 1800) }
  }

  return (
    <div className="page-content mx-auto space-y-4">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Profile</h1>

      <section className="card p-5" data-testid="profile-card">
        <div className="flex items-center gap-4">
          {live
            ? <Avatar url={p.avatar_url} name={p.display_name || userLabel(auth.user)} size={56} />
            : <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><UserIcon width="28" height="28" /></span>}
          <div className="min-w-0 flex-1">
            <p className="truncate font-display text-lg font-bold">{(live && p.display_name) || userLabel(auth.user)}</p>
            <p className="truncate text-sm text-gray-400">{auth.user ? (accountContactLine(auth.user) || 'Signed in') + (auth.isAdmin ? ' · admin' : '') : 'Sign in to save events and add your badges.'}</p>
            {live && <ProfileFacts p={p} />}
          </div>
          {live && (
            <button type="button" onClick={() => setEditing(true)} className="touch shrink-0 gap-1.5 rounded-control bg-raised px-3 text-sm font-medium" data-testid="profile-edit-open">
              <PencilIcon width="15" height="15" /> Edit
            </button>
          )}
        </div>
        {auth.user && <BadgeRow roles={auth.roles} />}
        {live && p.vip_badge && <div className="mt-2"><VipBadge /></div>}
        {live && <SocialLinks profile={p} className="mt-3" />}
        {live && p.avatar_status === 'pending' && <p className="mt-2 text-[12px] text-gray-500">Your picture is being checked. Others see your initials for now.</p>}
      </section>
      {auth.user && <ApprovalCard />}
      {editing && live && <ProfileEditSheet user={auth.user} profile={p} saveContact={auth.saveContact} onClose={() => setEditing(false)} />}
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

      {live && (
        <section aria-label="Your night" data-testid="your-night">
          <h2 className="mb-2 px-1 text-lg font-semibold">Your night</h2>
          <div className="card overflow-hidden">
            <Row><span className="flex items-center gap-2 font-medium"><TicketIcon width="18" height="18" className="text-brand" /> Tickets and RSVPs</span><Link to="/tickets" className="touch rounded-control bg-raised px-4 text-sm">Open</Link></Row>
            <Row><span className="flex items-center gap-2 font-medium"><CalendarIcon width="18" height="18" className="text-brand" /> My calendar</span><Link to="/me/calendar" className="touch rounded-control bg-raised px-4 text-sm">Open</Link></Row>
          </div>
        </section>
      )}

      <Entertainers />
      <CategoryFollows />

      {live && <h2 className="px-1 pt-1 text-lg font-semibold">Settings</h2>}
      {auth.user && <NotificationSettings />}
      {auth.user && <MarketingEmailSetting />}

      {(!live || creator) && <ConnectedAccounts />}

      {phase2 && <YourVenues mine={venues} onChanged={reloadVenues} />}
      {phase2 && <SignInMethods user={auth.user} />}
      {phase2 && <AccountData user={auth.user} />}

      <section className="card overflow-hidden" aria-label="App">
        <Row>
          <div>
            <p className="font-medium">Install app</p>
            {install === 'installed' && <p className="text-xs text-gray-400">Installed</p>}
            {install === 'ios' && <p className="text-xs text-gray-400">Share → Add to Home Screen</p>}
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
        {canAccessDjFlyers(auth) && (
        <>
        {djBatchNotes.length > 0 && (
        <div className="mx-4 my-2 rounded-control border border-brand/40 bg-brand/10 p-3 space-y-1.5" data-testid="dj-batch-notif-banner">
          {djBatchNotes.slice(0, 2).map(n => {
            const bid = parseBatchIdFromNotification(n.body)
            return (
              <div key={n.id} className="flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-semibold text-foreground">{n.title}</p>
                  <p className="text-gray-300">{cleanNotificationBody(n.body)}</p>
                </div>
                <Link
                  to={bid ? `/dj/flyers?batch=${encodeURIComponent(bid)}` : '/dj/flyers'}
                  onClick={() => markDjNotesRead()}
                  className="shrink-0 rounded-full bg-brand px-3 py-1.5 font-bold text-brand-fg"
                >
                  Review
                </Link>
              </div>
            )
          })}
        </div>
        )}
        <Row data-testid="dj-flyers-row">
          <div className="min-w-0">
            <p className="font-medium">Share DJ flyers &amp; past events</p>
            <p className="text-xs text-gray-400">Submit flyers you’re booked on or bulk-upload past flyers</p>
          </div>
          <Link to="/dj/flyers" className="touch shrink-0 rounded-control bg-raised px-4 text-sm font-medium text-brand">Upload</Link>
        </Row>
        </>
        )}
        {live && djState !== 'approved' && (
        <Row data-testid="become-dj-row">
          <div className="min-w-0"><p className="font-medium">Become a verified DJ</p><p className="text-xs text-gray-400">Claim your DJ page and get the verified mark</p></div>
          <Link to="/profile/dj" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{djState === 'pending' ? 'Pending' : djState === 'denied' ? 'Try again' : 'Start'}</Link>
        </Row>
        )}
        {live && promo && promoState !== 'approved' && (
        <Row data-testid="become-promoter-row">
          <div className="min-w-0"><p className="font-medium">Become a verified promoter</p><p className="text-xs text-gray-400">Post events at any venue and get the verified mark</p></div>
          <Link to="/profile/promoter" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{promoState === 'pending' ? 'Pending' : promoState === 'denied' ? 'Try again' : 'Start'}</Link>
        </Row>
        )}
        {phase2 && !venues?.venues?.length && (
        <Row data-testid="claim-venue-row">
          <div className="min-w-0"><p className="font-medium">Become a verified venue</p><p className="text-xs text-gray-400">Claim its page and keep the details right</p></div>
          <Link to="/profile/venue" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{venueState === 'pending' ? 'Pending' : venueState === 'denied' ? 'Try again' : 'Claim'}</Link>
        </Row>
        )}
        {auth.user && auth.accessReady && !auth.canCreate && (!live || creator) && (() => {
          // a verified DJ cannot post yet: say so plainly instead of a bare "Posting access"
          const pr = postingRow({ roles: auth.roles, canCreate: auth.canCreate, pending: !!pendingReq, denied: latest?.status === 'denied' })
          return (
        <Row data-testid="request-access-row">
          <div className="min-w-0"><p className="font-medium">{pr.title}</p>{pr.hint && <p className="text-xs text-gray-400" data-testid="request-access-hint">{pr.hint}</p>}</div>
          <Link to="/create" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{pr.link}</Link>
        </Row>
          )
        })()}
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
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Flags</p>
          <Link to="/admin/flags" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-flags-link">Review</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Event discovery</p>
          <Link to="/admin/discovery" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-discovery-link">Open</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Create IG post</p>
          <Link to="/admin/share" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-share-link">Open</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Weekly roundup</p>
          <Link to="/admin/share?tab=roundup" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-roundup-link">Approve</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Event ideas</p>
          <Link to="/admin/ideas" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-ideas-link">Open</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Email reminders and promos</p>
          <Link to="/admin/email" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-email-link">Open</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Analytics</p>
          <Link to="/admin/analytics" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-analytics-link">Open</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Posting accounts</p>
          <Link to="/admin/social" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-posting-link">Manage</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Featured events</p>
          <Link to="/admin/featured" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-featured-link">Manage</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Profile invites</p>
          <Link to="/admin/invites" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-invites-link">Manage</Link>
        </Row>
        )}
        {auth.isAdmin && (
        <Row>
          <p className="font-medium">Sign-ups</p>
          <Link to="/admin/signups" className="touch gap-2 rounded-control bg-raised px-4 text-sm" data-testid="admin-signups-link">View</Link>
        </Row>
        )}
      </section>
    </div>
  )
}
