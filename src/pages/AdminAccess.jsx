import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listRoleRequests, reviewRoleRequest, setUserRole, isMockMode } from '../lib/rolesApi'
import { ROLES, ROLE_LABEL, roleErrorText, igUrl, when } from '../lib/roles'
import { CheckIcon, CloseIcon } from '../components/Icons'
import VerifiedMark from '../components/VerifiedMark'
import Avatar from '../components/Avatar'
import { useProfile } from '../lib/profileApi'
import { djPath, venuePath, promoterPath } from '../lib/pageUrls'
import { socialUrl } from '../lib/socialHandles'
import { usePhase2 } from '../lib/accountApi'

const TABS = [['pending', 'Pending'], ['dj', 'DJs'], ['promoter', 'Promoters'], ['venue', 'Venues'], ['approved', 'Approved'], ['denied', 'Denied']]
// The DJ tab (user profiles phase 1) lists pending DJ claims; the Venues tab (phase 2) lists pending venue-page claims; Pending keeps
// promoter / venue posting-access requests. Each shows once its migration is live.
const isVenueClaim = (r) => r.role === 'venue' && (!!r.venue_id || !!r.new_venue)
// verified promoter page requests (from /profile/promoter) carry the claimed page or the new page name
const isPromoterClaim = (r) => r.role === 'promoter' && (!!r.person_id || !!r.new_name)
const statusOf = (tab) => (tab === 'dj' || tab === 'venue' || tab === 'promoter' ? 'pending' : tab)
const forTab = (tab, rows) => (tab === 'dj' ? rows.filter(r => r.role === 'dj') : tab === 'venue' ? rows.filter(isVenueClaim)
  : tab === 'promoter' ? rows.filter(isPromoterClaim)
  : tab === 'pending' ? rows.filter(r => r.role !== 'dj' && !isVenueClaim(r)) : rows)
const tabCounts = (all) => ({ pending: forTab('pending', all).length, dj: forTab('dj', all).length, venue: forTab('venue', all).length, promoter: forTab('promoter', all).length })

// Admin "Access requests": promoter / venue requests from request_role. Approve grants the role in the same
// transaction (admin_review_role_request); the role toggles call admin_set_user_role with a reason. Admins only
// (the database refuses everyone else with 'Admins only').
export default function AdminAccess() {
  const auth = useAuth()
  const [tab, setTab] = useState('pending')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const [counts, setCounts] = useState({})
  const djLive = useProfile().available === true
  const venueLive = usePhase2() === true
  const tabs = TABS.filter(([k]) => (k !== 'dj' || djLive) && (k !== 'venue' || venueLive) && (k !== 'promoter' || djLive))
  const load = useCallback(async () => {
    setError('')
    try {
      const all = await listRoleRequests(statusOf(tab), 100, 0)
      setRows(forTab(tab, all))
      if (statusOf(tab) === 'pending') setCounts(c => ({ ...c, ...tabCounts(all) }))
    } catch (e) { setError(roleErrorText(e)); setRows([]) }
  }, [tab])
  useEffect(() => { if (auth.isAdmin) { setRows(null); load() } }, [load, auth.isAdmin])
  // Pending counts for the tab labels even while another tab is open.
  useEffect(() => { if (auth.isAdmin && statusOf(tab) !== 'pending') listRoleRequests('pending', 100, 0).then(r => setCounts(c => ({ ...c, ...tabCounts(r) })), () => {}) }, [tab, auth.isAdmin])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-access">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <div className="mt-1 flex items-center justify-between gap-3"><h1 className="text-2xl font-semibold tracking-tight">Access requests</h1>
          <Link to="/admin/flags" className="touch rounded-control bg-raised px-3 text-sm" data-testid="flags-link">Flags</Link></div>
        <p className="text-sm text-gray-400">{tab === 'dj' ? 'DJs claiming their page. Approve adds the DJ mark and links the page.' : tab === 'venue' ? 'Venues claiming their page. Approve makes them its manager (and adds the venue if it’s new).' : tab === 'promoter' ? 'Promoters claiming their page. Approve adds the promoter mark and links the page.' : 'Promoters and venues asking to post events.'}</p>
      </div>
      <div className="flex gap-1 overflow-x-auto rounded-full bg-raised p-1" role="tablist">
        {tabs.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2 text-sm font-semibold transition-colors ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>
            {label}
            {statusOf(k) === 'pending' && counts[k] > 0 && <span className={`min-w-[20px] rounded-full px-1.5 text-[11px] leading-5 ${tab === k ? 'bg-black/20' : 'bg-primary/20 text-primary'}`}>{counts[k]}</span>}
          </button>
        ))}
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">{tab === 'pending' ? 'All caught up. No requests waiting.' : tab === 'dj' ? 'No DJ claims waiting.' : tab === 'venue' ? 'No venue claims waiting.' : tab === 'promoter' ? 'No promoter claims waiting.' : `No ${tab} requests yet.`}</div>
        : <ul className="space-y-3 xl:grid xl:grid-cols-2 xl:items-start xl:gap-3 xl:space-y-0">{rows.map(r => <RequestCard key={r.id} r={r} onDone={load} djLive={djLive} />)}</ul>}
      {isMockMode() && <p className="text-center text-[11px] text-gray-500">Preview data. Nothing is saved.</p>}
    </div>
  )
}

function RequestCard({ r, onDone, djLive }) {
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [manage, setManage] = useState(false)
  const pending = r.status === 'pending'
  const roles = r.current_roles || []

  async function decide(decision) {
    setBusy(decision); setError('')
    try { await reviewRoleRequest(r.id, decision, note.trim()); onDone() }
    catch (e) { setError(roleErrorText(e)); if (e?.code === 'not_pending') onDone() }
    finally { setBusy('') }
  }

  return (
    <li className="card p-4" data-testid="request-card">
      <div className="flex items-start justify-between gap-3">
        {djLive && <Avatar url={r.avatar_url} name={r.name || r.email || '?'} size={40} />}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate font-display text-base font-bold">
            <span className="truncate">{r.name || r.email || 'Unknown user'}</span>
            {roles.length > 0 && <VerifiedMark roles={roles} size={14} />}
          </p>
          {r.name && r.email && <p className="truncate text-[12px] text-gray-400">{r.email}</p>}
        </div>
        <span className="shrink-0 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary ring-1 ring-primary/35">{ROLE_LABEL[r.role] || r.role}</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
        {r.ig_handle && <a href={igUrl(r.ig_handle)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[32px] items-center font-semibold text-primary">@{r.ig_handle}</a>}
        {r.facebook && <a href={socialUrl('facebook', r.facebook)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[32px] items-center font-semibold text-primary">FB {r.facebook}</a>}
        {r.tiktok && <a href={socialUrl('tiktok', r.tiktok)} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[32px] items-center font-semibold text-primary">TikTok @{r.tiktok}</a>}
        {r.home_city && <span className="text-gray-400">{r.home_city}</span>}
        <span className="text-gray-400">{r.events_posted || 0} event{r.events_posted === 1 ? '' : 's'} posted</span>
        {r.earlier_requests > 0 && <span className="text-gray-400">{r.earlier_requests} earlier request{r.earlier_requests === 1 ? '' : 's'}</span>}
        <span className="text-gray-500">{when(r.created_at)}</span>
      </div>
      {r.role === 'dj' && (
        <div className="mt-2 rounded-control bg-raised/60 px-3 py-2 text-sm" data-testid="dj-claim">
          {r.person_id
            ? <p>Claims <Link to={djPath(r.person_name || '')} className="font-semibold text-primary">{r.person_name || 'a page'}</Link> <span className="text-gray-400">· {r.person_events || 0} event{r.person_events === 1 ? '' : 's'}</span></p>
            : <p>New page: <span className="font-semibold">{r.new_name || '(no name)'}</span></p>}
          {r.person_taken && <p className="mt-1 text-[12px] text-amber-300" data-testid="dj-taken">Another account already manages this page. Approving will be refused until that’s sorted.</p>}
        </div>
      )}
      {isPromoterClaim(r) && (
        <div className="mt-2 rounded-control bg-raised/60 px-3 py-2 text-sm" data-testid="promoter-claim-card">
          {r.person_id
            ? <p>Claims <Link to={promoterPath(r.person_name || '')} className="font-semibold text-primary">{r.person_name || 'a page'}</Link> <span className="text-gray-400">· {r.person_events || 0} event{r.person_events === 1 ? '' : 's'}</span></p>
            : <p>New page: <span className="font-semibold">{r.new_name || '(no name)'}</span></p>}
          {r.person_taken && <p className="mt-1 text-[12px] text-amber-300">Another account already manages this page. Approving adds this person as a manager.</p>}
        </div>
      )}
      {isVenueClaim(r) && (
        <div className="mt-2 rounded-control bg-raised/60 px-3 py-2 text-sm" data-testid="venue-claim-card">
          {r.venue_id
            ? <p>Claims <Link to={venuePath(r.venue_name || '')} className="font-semibold text-primary">{r.venue_name || 'a venue'}</Link>{r.venue_address && <span className="text-gray-400"> · {r.venue_address}</span>}</p>
            : <><p>New venue: <span className="font-semibold">{r.new_venue?.name || '(no name)'}</span></p>
                <p className="text-[12px] text-gray-400">{[r.new_venue?.address, r.new_venue?.city, r.new_venue?.state, r.new_venue?.zip].filter(Boolean).join(', ')}{r.new_venue?.website ? ' · ' + r.new_venue.website.replace(/^https:\/\//, '') : ''}</p></>}
          {r.venue_managers > 0 && <p className="mt-1 text-[12px] text-amber-300" data-testid="venue-has-managers">{r.venue_managers === 1 ? 'Another account already manages' : r.venue_managers + ' other accounts already manage'} this venue. Approving adds this person too.</p>}
        </div>
      )}
      {r.note && <p className="mt-2 whitespace-pre-line rounded-control bg-raised/60 px-3 py-2 text-sm text-foreground/90">{r.note}</p>}
      <p className="mt-2 text-[12px] text-gray-400">Current roles: {roles.length ? roles.map(x => ROLE_LABEL[x] || x).join(', ') : 'none'}</p>

      {!pending && (
        <p className="mt-2 text-[12px] text-gray-400">
          {r.status === 'approved' ? 'Approved' : r.status === 'denied' ? 'Denied' : r.status} {when(r.reviewed_at)}{r.reviewer_email ? ` by ${r.reviewer_email}` : ''}
          {r.review_note ? <span className="block text-foreground/80">“{r.review_note}”</span> : null}
        </p>
      )}

      {pending && (
        <div className="mt-3 space-y-2">
          {noteOpen ? (
            <input value={note} onChange={e => setNote(e.target.value.slice(0, 500))} placeholder="Note to the requester (optional)" aria-label="Review note" autoFocus
              className="min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
          ) : (
            <button type="button" onClick={() => setNoteOpen(true)} className="min-h-[32px] text-[12px] text-gray-400 underline-offset-2 hover:underline">+ Add a note</button>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => decide('denied')} disabled={!!busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised font-semibold disabled:opacity-50" data-testid="deny">
              <CloseIcon width="16" height="16" /> {busy === 'denied' ? 'Denying…' : 'Deny'}
            </button>
            <button type="button" onClick={() => decide('approved')} disabled={!!busy} className="flex min-h-[48px] flex-[1.4] items-center justify-center gap-1.5 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="approve">
              <CheckIcon width="16" height="16" /> {busy === 'approved' ? 'Approving…' : r.role === 'dj' || isVenueClaim(r) || isPromoterClaim(r) ? 'Approve and link' : 'Approve'}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}

      <button type="button" onClick={() => setManage(v => !v)} aria-expanded={manage} className="mt-2 min-h-[36px] text-[12px] text-gray-400">{manage ? 'Hide roles' : 'Manage roles'}</button>
      {manage && <RoleToggles userId={r.user_id} roles={roles} onDone={onDone} list={djLive ? [...ROLES, 'dj'] : ROLES} />}
    </li>
  )
}

// Grant / revoke a role directly (admin_set_user_role). A reason is asked for and lands in the audit log.
function RoleToggles({ userId, roles, onDone, list = ROLES }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  async function toggle(role) {
    const grant = !roles.includes(role)
    setBusy(role); setError('')
    try { await setUserRole(userId, role, grant, reason.trim()); onDone() }
    catch (e) { setError(roleErrorText(e)) }
    finally { setBusy('') }
  }
  return (
    <div className="mt-1 space-y-2 rounded-control border border-white/10 p-3" data-testid="role-toggles">
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Reason (saved in the audit log)" aria-label="Reason"
        className="min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
      <div className="flex gap-2">
        {list.map(role => {
          const on = roles.includes(role)
          return (
            <button key={role} type="button" role="switch" aria-checked={on} onClick={() => toggle(role)} disabled={!!busy}
              className={`flex min-h-[44px] flex-1 items-center justify-between gap-2 rounded-control px-3 text-sm font-semibold ring-1 disabled:opacity-50 ${on ? 'bg-primary/15 text-primary ring-primary/45' : 'bg-raised text-gray-300 ring-white/10'}`}>
              {ROLE_LABEL[role]}
              <span className={`relative h-5 w-9 rounded-full transition-colors ${on ? 'bg-primary' : 'bg-white/15'}`} aria-hidden="true">
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
              </span>
            </button>
          )
        })}
      </div>
      <p className="text-[11px] text-gray-500">Revoking only stops new posts. Their existing events stay.</p>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
    </div>
  )
}
