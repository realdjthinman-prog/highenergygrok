import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { adminListPendingEvents, adminReviewEvent, adminSearchUsers, adminSetUserStatus, adminModerationCounts } from '../lib/moderationApi'
import { ACTION_CONFIRM, ACTION_LABEL, NOTE_MAX, REASON_MAX, STATUS_LABEL, STATUS_TONE, moderationErrorText, shortDate, userActions } from '../lib/moderation'
import { flyerSrc } from '../lib/flyer'
import { eventTitle } from '../lib/text'
import { CheckIcon, CloseIcon } from '../components/Icons'

const TABS = [['pending', 'Approvals'], ['rejected', 'Rejected'], ['users', 'Users']]
const USER_VIEWS = [['new', 'Newest'], ['restricted', 'Restricted'], ['banned', 'Banned']]

// Admin "Moderation": the approval queue for new accounts' first events, and restrict / ban / unban for users.
// Admins only (the database refuses everyone else with 'Admins only').
export default function AdminModeration() {
  const auth = useAuth()
  const [tab, setTab] = useState('pending')
  const [counts, setCounts] = useState(null)
  const loadCounts = useCallback(() => { if (auth.isAdmin) adminModerationCounts().then(setCounts, () => {}) }, [auth.isAdmin])
  useEffect(() => { loadCounts() }, [loadCounts])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!auth.isAdmin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>

  const badge = { pending: counts?.pending_events, rejected: counts?.rejected_events, users: (counts?.restricted_users || 0) + (counts?.banned_users || 0) }
  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-moderation">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Moderation</h1>
        <p className="text-sm text-gray-400">Approve new accounts’ first events, and restrict or ban accounts that post spam.</p>
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-colors ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>
            {label}
            {badge[k] > 0 && <span className={`min-w-[20px] rounded-full px-1.5 text-[11px] leading-5 ${tab === k ? 'bg-black/20' : 'bg-primary/20 text-primary'}`}>{badge[k]}</span>}
          </button>
        ))}
      </div>
      {tab === 'users' ? <Users onChanged={loadCounts} /> : <Queue key={tab} status={tab} onChanged={loadCounts} />}
    </div>
  )
}

// ---- approval queue ------------------------------------------------------------------------------------------
function Queue({ status, onChanged }) {
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    try { setRows(await adminListPendingEvents(status, 50, 0)) } catch (e) { setError(moderationErrorText(e)); setRows([]) }
  }, [status])
  useEffect(() => { setRows(null); load() }, [load])
  const done = () => { load(); onChanged() }
  return (
    <>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">{status === 'pending' ? 'All caught up. Nothing is waiting for approval.' : 'No rejected events.'}</div>
        : <ul className="space-y-3">{rows.map(r => <EventCard key={r.event_id} r={r} onDone={done} />)}</ul>}
    </>
  )
}

function EventCard({ r, onDone }) {
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const pending = r.moderation_status === 'pending'
  async function decide(decision) {
    setBusy(decision); setError('')
    try { await adminReviewEvent(r.event_id, decision, note.trim()); onDone() }
    catch (e) { setError(moderationErrorText(e)); if (e?.code === 'not_pending') onDone() }
    finally { setBusy('') }
  }
  return (
    <li className="card p-4" data-testid="pending-event">
      <div className="flex gap-3">
        {r.flyer_url && <img src={flyerSrc(r.flyer_url, { w: 320 })} alt="" className="h-28 w-20 shrink-0 rounded-md object-cover" loading="lazy" />}
        <div className="min-w-0 flex-1">
          <p className="font-display text-base font-bold leading-snug">{eventTitle({ title: r.title })}</p>
          {(r.submitted_by_dj_user_id || r.inserted_via === 'dj_submission') && (
            <div className="mt-1 flex flex-wrap gap-1.5">
              <span className="rounded-full bg-brand/15 px-2 py-0.5 text-[11px] font-semibold text-brand">
                DJ submission{r.submitted_by_dj_name ? ` · ${r.submitted_by_dj_name}` : ''}
              </span>
              {r.dj_name_on_flyer === false && (
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300" data-testid="dj-name-missing-flag">
                  DJ name not detected on flyer
                </span>
              )}
            </div>
          )}
          <p className="text-[13px] text-gray-400">{[r.event_day, r.venue].filter(Boolean).join(' · ')}</p>
          {r.description && <p className="mt-1 line-clamp-3 text-[13px] text-foreground/80">{r.description}</p>}
          <p className="mt-2 text-[12px] text-gray-400">
            by <span className="text-foreground">{r.owner_name || r.owner_email || 'unknown'}</span>
            {r.owner_name && r.owner_email ? ` (${r.owner_email})` : ''} · {r.owner_events_approved} approved of {r.owner_events_total} · {shortDate(r.created_at)}
            {r.owner_status !== 'active' && <span className={`ml-1.5 rounded-full px-2 py-0.5 text-[11px] ${STATUS_TONE[r.owner_status]}`}>{STATUS_LABEL[r.owner_status]}</span>}
          </p>
          <Link to={`/?focus=${encodeURIComponent(r.event_id)}`} className="mt-1 inline-flex min-h-[32px] items-center text-[13px] font-semibold text-primary">View the full event</Link>
        </div>
      </div>
      {!pending && r.moderation_reason && <p className="mt-2 text-[12px] text-gray-400">Rejected: “{r.moderation_reason}”</p>}
      <div className="mt-3 space-y-2">
        {noteOpen ? (
          <input value={note} onChange={e => setNote(e.target.value.slice(0, NOTE_MAX))} placeholder="Note to the poster (optional)" aria-label="Review note" autoFocus
            className="min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
        ) : (
          <button type="button" onClick={() => setNoteOpen(true)} className="min-h-[32px] text-[12px] text-gray-400 underline-offset-2 hover:underline">+ Add a note</button>
        )}
        <div className="flex gap-2">
          {pending && (
            <button type="button" onClick={() => decide('rejected')} disabled={!!busy} className="flex min-h-[48px] flex-1 items-center justify-center gap-1.5 rounded-control bg-raised font-semibold disabled:opacity-50" data-testid="reject">
              <CloseIcon width="16" height="16" /> {busy === 'rejected' ? 'Rejecting…' : 'Reject'}
            </button>
          )}
          <button type="button" onClick={() => decide('approved')} disabled={!!busy} className="flex min-h-[48px] flex-[1.4] items-center justify-center gap-1.5 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="approve-event">
            <CheckIcon width="16" height="16" /> {busy === 'approved' ? 'Approving…' : 'Approve'}
          </button>
        </div>
      </div>
      {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
    </li>
  )
}

// ---- users ---------------------------------------------------------------------------------------------------
function Users({ onChanged }) {
  const [view, setView] = useState('new')
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState(null)
  const [error, setError] = useState('')
  const q = query.trim()
  const load = useCallback(async () => {
    setError('')
    if (q.length === 1) { setRows([]); return }
    try { setRows(await adminSearchUsers(q, q ? null : (view === 'new' ? null : view), 20)) } catch (e) { setError(moderationErrorText(e)); setRows([]) }
  }, [q, view])
  useEffect(() => { setRows(null); const t = setTimeout(load, q ? 250 : 0); return () => clearTimeout(t) }, [load, q])
  const done = () => { load(); onChanged() }
  return (
    <div className="space-y-3">
      <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a user by email or name" aria-label="Find a user" type="search" autoComplete="off"
        className="min-h-[48px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
      {!q && (
        <div className="flex gap-2 text-sm" role="tablist" aria-label="Which users">
          {USER_VIEWS.map(([k, label]) => (
            <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)}
              className={`min-h-[40px] flex-1 rounded-control px-3 ${view === k ? 'bg-brand font-semibold text-brand-fg' : 'bg-raised'}`}>{label}</button>
          ))}
        </div>
      )}
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : q.length === 1 ? <p className="text-sm text-gray-400">Type at least 2 letters.</p>
        : rows.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">{q ? 'No one matches that.' : view === 'new' ? 'No users yet.' : `No ${view} users.`}</div>
        : <ul className="space-y-3">{rows.map(u => <UserCard key={u.user_id} u={u} onDone={done} />)}</ul>}
    </div>
  )
}

function UserCard({ u, onDone }) {
  const [action, setAction] = useState(null)   // restricted | banned | active: waiting for the confirm
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    setBusy(true); setError('')
    try { await adminSetUserStatus(u.user_id, action, reason.trim()); setAction(null); setReason(''); onDone() }
    catch (e) { setError(moderationErrorText(e)) }
    finally { setBusy(false) }
  }
  return (
    <li className="card p-4" data-testid="user-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-display text-base font-bold">{u.name || u.email || 'Unknown user'}</p>
          {u.name && u.email && <p className="truncate text-[12px] text-gray-400">{u.email}</p>}
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${u.is_admin ? 'bg-primary/15 text-primary' : STATUS_TONE[u.status]}`}>{u.is_admin ? 'Admin' : STATUS_LABEL[u.status]}</span>
      </div>
      <p className="mt-2 text-[12px] text-gray-400">
        Joined {shortDate(u.created_at)} · {u.events_total} event{u.events_total === 1 ? '' : 's'} ({u.events_approved} live{u.events_pending > 0 ? `, ${u.events_pending} waiting` : ''})
      </p>
      {u.status !== 'active' && (
        <p className="mt-1 text-[12px] text-gray-400">Since {shortDate(u.status_set_at)}{u.reason ? <span className="block text-foreground/80">“{u.reason}”</span> : null}</p>
      )}
      {!action && userActions(u).length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {userActions(u).map(a => (
            <button key={a} type="button" onClick={() => { setAction(a); setError('') }} data-testid={`user-${a}`}
              className={`min-h-[44px] flex-1 rounded-control px-3 text-sm font-semibold ${a === 'banned' ? 'bg-red-500/15 text-red-300' : a === 'restricted' ? 'bg-amber-500/15 text-amber-300' : 'bg-brand text-brand-fg'}`}>{ACTION_LABEL[a]}</button>
          ))}
        </div>
      )}
      {action && (
        <div className="mt-3 space-y-2" data-testid="user-confirm">
          <p className="text-sm text-foreground/90">{ACTION_CONFIRM[action]}</p>
          {action !== 'active' && (
            <input value={reason} onChange={e => setReason(e.target.value.slice(0, REASON_MAX))} placeholder="Reason (optional, only admins see it)" aria-label="Reason" autoFocus
              className="min-h-[44px] w-full rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
          )}
          <div className="flex gap-2">
            <button type="button" onClick={() => setAction(null)} disabled={busy} className="min-h-[44px] flex-1 rounded-control bg-raised font-semibold disabled:opacity-50">Cancel</button>
            <button type="button" onClick={confirm} disabled={busy} className="min-h-[44px] flex-[1.4] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-50" data-testid="user-confirm-go">{busy ? 'Saving…' : `Yes, ${action === 'active' ? 'restore' : action === 'banned' ? 'ban' : 'restrict'}`}</button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-sm text-red-400" role="alert">{error}</p>}
    </li>
  )
}
