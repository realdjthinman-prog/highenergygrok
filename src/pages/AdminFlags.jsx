import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listFlags, reviewFlag, setPosting } from '../lib/contentFlagsApi'
import { listRecapMediaReports, resolveRecapMediaReport } from '../lib/recapApi'
import { RECAP_REPORT_REASON_LABELS } from '../lib/recap'
import { groupFlags, flagLabels, STRIKE_LIMIT } from '../lib/contentFlags'
import { flyerSrc } from '../lib/flyer'
import { when } from '../lib/roles'
import { parseErrorCode } from '../lib/errorCodes'
import { CheckIcon, CloseIcon } from '../components/Icons'
import { FlagIcon, ShieldAlertIcon, PauseCircleIcon } from '../components/FlagSheet'

const TABS = [['open', 'Open'], ['all', 'All']]
const PlayIcon = (p) => (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}><circle cx="12" cy="12" r="8.5" /><path d="m10 8.5 5 3.5-5 3.5Z" /></svg>)
const SparkIcon = (p) => (<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></svg>)

// Admin "Flags": AI flags from the flyer read, user reports (grouped per event) and warnings, with the flyer, the reason, the
// uploader and their strikes. Approve (unhide + clear), Remove event, Warn (a strike), Suspend / Restore posting.
// Admins only (every RPC refuses everyone else).
export default function AdminFlags() {
  const auth = useAuth()
  const [tab, setTab] = useState('open')
  const [rows, setRows] = useState(null)
  const [recapReports, setRecapReports] = useState([])
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    setError('')
    try {
      const [flags, repRes] = await Promise.all([
        listFlags(tab),
        listRecapMediaReports(tab).catch(() => ({ reports: [] })),
      ])
      setRows(groupFlags(flags))
      setRecapReports(repRes.reports || [])
    } catch (e) { setError(e?.message || 'Could not load flags'); setRows([]) }
  }, [tab])
  const admin = auth.isAdmin
  useEffect(() => { if (admin) { setRows(null); load() } }, [load, admin])

  if (!auth.ready || (auth.user && !auth.accessReady)) return <p className="p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!admin) return <div className="page-content mx-auto card p-5 text-sm text-gray-400">Admins only. <Link to="/" className="text-primary">Back to events</Link></div>
  const open = (rows?.filter(r => r.status === 'open').length || 0) + recapReports.filter(r => r.status === 'open').length

  return (
    <div className="page-content mx-auto space-y-4" data-testid="admin-flags">
      <div>
        <Link to="/profile" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight"><FlagIcon width="22" height="22" className="text-primary" /> Flags</h1>
      </div>
      <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-full text-sm font-semibold ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>
            {label}{k === 'open' && tab === 'open' && open > 0 && <span className="min-w-[20px] rounded-full bg-black/20 px-1.5 text-[11px] leading-5">{open}</span>}
          </button>
        ))}
      </div>
      {error && <p className="card p-3 text-sm text-red-400" role="alert">{error}</p>}
      {recapReports.length > 0 && (
        <section className="space-y-2.5" aria-label="Recap media reports" data-testid="admin-recap-reports">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-brand">
            Recap Media Reports ({recapReports.length})
          </h2>
          <ul className="space-y-3">
            {recapReports.map(r => <RecapReportCard key={r.id} r={r} onDone={load} />)}
          </ul>
        </section>
      )}
      {rows === null ? <p className="text-sm text-gray-400" role="status">Loading…</p>
        : rows.length === 0 && recapReports.length === 0 ? <div className="card p-5 text-center text-sm text-gray-400">All clear.</div>
        : rows.length > 0 ? <ul className="space-y-3">{rows.map(g => <FlagCard key={g.key} g={g} onDone={load} />)}</ul> : null}
    </div>
  )
}

function Act({ icon, label, onClick, busy, tone = 'plain', testId }) {
  const cls = tone === 'gold' ? 'bg-brand text-brand-fg font-bold' : tone === 'red' ? 'bg-raised text-red-300' : 'bg-raised text-gray-200'
  return (
    <button type="button" onClick={onClick} disabled={busy} data-testid={testId}
      className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-control px-1 text-[11px] disabled:opacity-50 ${cls}`}>
      {icon}<span>{label}</span>
    </button>
  )
}

function FlagCard({ g, onDone }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const high = g.severity === 'high'
  const isOpen = g.status === 'open'
  async function run(kind, fn) {
    setBusy(kind); setError('')
    try { await fn(); onDone() } catch (e) { setError(parseErrorCode(e) === 'not_found' ? 'Already handled.' : (e?.message || 'Something went wrong')) } finally { setBusy('') }
  }
  const review = (a) => run(a, () => reviewFlag(g.id, a))
  const posting = () => {
    const suspend = !g.suspended
    if (suspend && !window.confirm(`Pause posting for ${g.user_name || g.user_email || 'this user'}?`)) return
    run('posting', () => setPosting(g.user_id, suspend, suspend ? 'Content rules' : null))
  }
  // a profile picture (user profiles phase 1): round, Keep / Remove (remove swaps in initials and counts as a strike)
  const avatar = g.subject === 'avatar'
  return (
    <li className="card overflow-hidden" data-testid="flag-card" data-source={g.source} data-severity={g.severity} data-subject={g.subject || 'event'}>
      <div className="flex gap-3 p-3">
        {avatar ? (g.flyer_url
          ? <img src={g.flyer_url} alt="" className="h-[72px] w-[72px] shrink-0 rounded-full object-cover" loading="lazy" data-testid="flag-avatar" />
          : <span className="flex h-[72px] w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-full bg-raised text-center text-[10px] text-gray-500"><ShieldAlertIcon width="20" height="20" />Not kept</span>)
        : g.flyer_url
          ? <img src={flyerSrc(g.flyer_url, { w: 320 })} alt="" className="h-24 w-[72px] shrink-0 rounded-md object-cover" loading="lazy" />
          : <span className="flex h-24 w-[72px] shrink-0 flex-col items-center justify-center gap-1 rounded-md bg-raised text-center text-[10px] text-gray-500"><ShieldAlertIcon width="20" height="20" />Not kept</span>}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${high ? 'bg-red-500/15 text-red-300' : 'bg-amber-500/15 text-amber-300'}`}>
              {g.source === 'report' ? <FlagIcon width="12" height="12" /> : <SparkIcon width="12" height="12" />}
              {g.source === 'report' ? `${g.count} report${g.count === 1 ? '' : 's'}` : g.source === 'admin' ? 'Warning' : high ? 'Blocked' : 'Review'}
            </span>
            {flagLabels(g).map(l => (avatar && /flyer/i.test(l) ? 'Not a profile picture' : l)).map(l => <span key={l} className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-gray-200">{l}</span>)}
            {!isOpen && <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-gray-400">{g.status}</span>}
          </div>
          <p className="mt-1 truncate text-sm font-semibold">{avatar ? (g.flyer_url ? 'Profile picture' : 'Refused profile picture') : g.event_title || (g.event_id ? 'Event' : 'Refused upload')}</p>
          {g.reason && g.source !== 'report' && <p className="line-clamp-2 text-[12px] text-gray-400">{g.reason}</p>}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-gray-400">
            <span className="truncate text-foreground/85">{g.user_name || g.user_email || 'Unknown'}</span>
            <span className={g.strikes >= STRIKE_LIMIT ? 'text-red-300' : g.strikes > 0 ? 'text-amber-300' : ''} data-testid="strikes">{g.strikes || 0}/{STRIKE_LIMIT}</span>
            {g.suspended && <span className="text-red-300">Paused</span>}
            <span className="text-gray-500">{when(g.created_at)}</span>
          </p>
        </div>
      </div>
      {isOpen && (
        <div className="flex gap-2 px-3 pb-3">
          <Act testId="flag-approve" tone="gold" icon={<CheckIcon width="16" height="16" />} label={avatar ? (g.flyer_url ? 'Keep' : 'Dismiss') : 'Approve'} busy={!!busy} onClick={() => review('approve')} />
          {avatar && g.flyer_url && <Act testId="flag-remove-avatar" tone="red" icon={<CloseIcon width="16" height="16" />} label="Remove" busy={!!busy}
            onClick={() => window.confirm('Remove this picture? Their initials show instead, and it counts as a strike.') && review('remove')} />}
          {g.event_id && !g.event_removed && <Act testId="flag-remove" tone="red" icon={<CloseIcon width="16" height="16" />} label="Remove" busy={!!busy}
            onClick={() => window.confirm('Remove this event?') && review('remove')} />}
          {g.user_id && <Act testId="flag-warn" icon={<ShieldAlertIcon width="16" height="16" />} label="Warn" busy={!!busy} onClick={() => review('warn')} />}
          {g.user_id && <Act testId="flag-posting" icon={g.suspended ? <PlayIcon width="16" height="16" /> : <PauseCircleIcon width="16" height="16" />} label={g.suspended ? 'Restore' : 'Suspend'} busy={!!busy} onClick={posting} />}
        </div>
      )}
      {!isOpen && g.user_id && g.suspended && (
        <div className="px-3 pb-3"><Act testId="flag-posting" icon={<PlayIcon width="16" height="16" />} label="Restore posting" busy={!!busy} onClick={posting} /></div>
      )}
      {error && <p className="px-3 pb-3 text-sm text-red-400" role="alert">{error}</p>}
    </li>
  )
}

function RecapReportCard({ r, onDone }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const isOpen = r.status === 'open'
  async function handle(action) {
    if (action === 'remove' && !window.confirm('Remove this recap photo/video from the event?')) return
    setBusy(action); setError('')
    try {
      await resolveRecapMediaReport({ reportId: r.id, action })
      onDone()
    } catch (e) {
      setError(e?.message || 'Could not update report')
    } finally {
      setBusy('')
    }
  }
  return (
    <li className="card overflow-hidden" data-testid="recap-report-card">
      <div className="flex gap-3 p-3">
        {r.thumbnail_url ? (
          <img src={r.thumbnail_url} alt="" className="h-24 w-[72px] shrink-0 rounded-md object-cover bg-black/40" loading="lazy" />
        ) : (
          <span className="flex h-24 w-[72px] shrink-0 items-center justify-center rounded-md bg-raised text-[10px] text-gray-500">Removed</span>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[11px] font-semibold text-red-300">
              <FlagIcon width="12" height="12" /> {RECAP_REPORT_REASON_LABELS[r.reason] || r.reason}
            </span>
            {!isOpen && <span className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-gray-400">{r.status}</span>}
          </div>
          {r.event_id && (
            <Link to={`/events/${encodeURIComponent(r.event_id)}/recap`} className="mt-1 block truncate text-sm font-semibold text-foreground hover:text-brand">
              {r.event_title || 'Event recap'} →
            </Link>
          )}
          {r.details && <p className="mt-0.5 line-clamp-2 text-xs text-gray-300">“{r.details}”</p>}
          <p className="mt-1 text-[12px] text-gray-400">
            Reported by <span className="text-foreground/85">{r.reporter_name || 'Member'}</span>
            {r.uploader_name && <> · Uploaded by <span className="text-foreground/85">{r.uploader_name}</span></>}
            {r.created_at && <> · <span className="text-gray-500">{when(r.created_at)}</span></>}
          </p>
        </div>
      </div>
      {error && <p className="px-3 pb-2 text-xs text-red-400" role="alert">{error}</p>}
      {isOpen && (
        <div className="flex gap-2 px-3 pb-3">
          <Act testId="recap-report-dismiss" tone="gold" icon={<CheckIcon width="16" height="16" />} label="Dismiss" busy={!!busy} onClick={() => handle('dismiss')} />
          <Act testId="recap-report-remove" tone="red" icon={<CloseIcon width="16" height="16" />} label="Remove media" busy={!!busy} onClick={() => handle('remove')} />
        </div>
      )}
    </li>
  )
}
