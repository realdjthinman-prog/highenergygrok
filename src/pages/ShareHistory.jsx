import { useCallback, useEffect, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useShareStatus } from '../lib/shareStore'
import { myShares, eventsByIds, shareImg, SHARE_MOCK } from '../lib/socialShareApi'
import { groupShares, STATUS_LABEL, UNKNOWN_COPY, shareErrorText, kindLabel, sharePlatformName, platformKey } from '../lib/socialShare'
import { when } from '../lib/roles'
import { eventTitle } from '../lib/text'
import { Hero } from './CreateGate'
import { InstagramIcon, FacebookIcon, ExternalIcon, ShareIcon, CheckIcon } from '../components/Icons'

const TONE = { posted: 'bg-primary/15 text-primary ring-primary/35', failed: 'bg-red-500/15 text-red-300 ring-red-400/40', unknown: 'bg-orange-500/15 text-orange-300 ring-orange-400/45', posting: 'bg-white/5 text-gray-300 ring-white/15' }
const PAGE = 50

function Row({ r }) {
  const Icon = platformKey(r.platform) === 'instagram' ? InstagramIcon : FacebookIcon
  const name = r.platform === 'instagram' ? `@${String(r.username || '').replace(/^@/, '')}` : r.username
  return (
    <li className="border-t border-white/10 px-3.5 py-3 first:border-t-0" data-testid="history-post" data-status={r.status}>
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="18" height="18" /></span>
        <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{name}</span><span className="block text-xs text-gray-400">{kindLabel(r.kind, r.item_count)}</span></span>
        <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${TONE[r.status] || TONE.posting}`}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />{r.dry_run && r.status === 'posted' ? 'Test only' : STATUS_LABEL[r.status] || r.status}</span>
      </div>
      {r.status === 'posted' && r.permalink && <a href={r.permalink} target="_blank" rel="noopener noreferrer" className="mt-2.5 inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-primary">Open on {sharePlatformName(r.platform)} <ExternalIcon width="13" height="13" /></a>}
      {r.status === 'failed' && <p className="mt-2 text-[13px] leading-snug text-red-200">{shareErrorText(r.error_code, { fallback: 'This one didn’t post.' })}</p>}
      {r.status === 'unknown' && <p className="mt-2 text-[13px] leading-snug text-orange-200">{UNKNOWN_COPY}</p>}
    </li>
  )
}

function Group({ g, events }) {
  const [open, setOpen] = useState(false)
  const evs = g.event_ids.map(id => events[id]).filter(Boolean)
  const upload = g.item_count - g.event_ids.length
  return (
    <li className="card overflow-hidden" data-testid="history-group">
      <div className="flex items-center gap-3 p-3">
        <div className="flex -space-x-3" aria-hidden="true">
          {evs.slice(0, 4).map((e, i) => <span key={e.id} className="h-14 w-11 overflow-hidden rounded-md bg-raised ring-2 ring-surface" style={{ zIndex: 10 - i }}>{e.flyer_url && <img src={shareImg(e.flyer_url, 160)} alt="" className="h-full w-full object-cover" loading="lazy" />}</span>)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{evs.length ? evs.map(eventTitle).join(' · ') : `${g.item_count} flyer${g.item_count === 1 ? '' : 's'}`}{upload > 0 && evs.length ? ` + ${upload} upload${upload === 1 ? '' : 's'}` : ''}</p>
          <p className="text-xs text-gray-400">{when(g.created_at)} · {g.item_count} {g.item_count === 1 ? 'flyer' : 'flyers'}{g.dry_run ? ' · test' : ''}</p>
        </div>
      </div>
      <ul className="border-t border-white/10 bg-black/20">{g.rows.map(r => <Row key={r.id} r={r} />)}</ul>
      {g.caption ? (
        <div className="border-t border-white/10">
          <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="flex min-h-[44px] w-full items-center justify-between px-3.5 text-left text-xs font-medium text-gray-300">Caption <span className="text-gray-500">{open ? 'Hide' : 'Show'}</span></button>
          {open && <p className="whitespace-pre-line px-3.5 pb-3 text-[13px] leading-snug text-gray-300">{g.caption}</p>}
        </div>
      ) : null}
    </li>
  )
}

// /shares: everything you've shared out (rpc my_shares). Sign-in only (no can_create), so someone whose access lapsed
// still sees what they posted. Hidden only while the share feature is off. Admins can switch to everyone's.
export default function ShareHistory() {
  const auth = useAuth()
  const status = useShareStatus(!!auth.user)
  const [all, setAll] = useState(false)
  const [rows, setRows] = useState(null)
  const [events, setEvents] = useState({})
  const [more, setMore] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async (before = null) => {
    setError('')
    try {
      const d = await myShares({ limit: PAGE, before, all })
      setEvents(prev => ({ ...prev })) // keep what we have while the next lookup runs
      eventsByIds(d.flatMap(r => r.event_ids || [])).then(m => setEvents(prev => ({ ...prev, ...m })))
      setMore(d.length === PAGE)
      setRows(prev => (before && prev ? [...prev, ...d] : d))
    } catch (e) { setError(e?.code || 'network'); setRows(prev => prev || []) }
  }, [all])
  useEffect(() => { if (status?.enabled) { setRows(null); load() } }, [status?.enabled, load])

  if (!auth.ready || !status) return <p className="page-content mx-auto p-6 text-sm text-gray-400" role="status">Loading…</p>
  if (!status.enabled) return (
    <div className="mx-auto max-w-md space-y-5" data-testid="shares-off">
      <Hero title="Sharing is coming soon">Sharing your events to Instagram and Facebook isn’t switched on yet.</Hero>
      <Link to="/me/events" className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">My events</Link>
    </div>
  )
  const groups = groupShares(rows)
  return (
    <div className="page-content mx-auto space-y-4" data-testid="share-history">
      <div>
        <Link to="/profile#accounts" className="text-sm text-gray-400">← Profile</Link>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Shares</h1>
        <p className="text-sm text-gray-400">Posts you sent to your Instagram and Facebook. They stay on Instagram and Facebook until you delete them there.</p>
      </div>
      {auth.isAdmin && (
        <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist" aria-label="Whose shares">
          {[[false, 'Mine'], [true, 'Everyone']].map(([v, l]) => (
            <button key={l} type="button" role="tab" aria-selected={all === v} onClick={() => setAll(v)} className={`flex min-h-[40px] flex-1 items-center justify-center rounded-full text-[13px] font-semibold ${all === v ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>{l}</button>
          ))}
        </div>
      )}
      {error && <div className="card space-y-3 p-5 text-center" role="alert"><p className="text-sm text-red-300">{shareErrorText(error)}</p><button type="button" onClick={() => load()} className="min-h-[44px] rounded-control bg-raised px-5 text-sm font-semibold">Try again</button></div>}
      {rows === null ? (
        <ul className="space-y-3" role="status" aria-label="Loading your shares">{[0, 1, 2].map(i => <li key={i} className="card h-[150px] animate-pulse" />)}</ul>
      ) : groups.length === 0 && !error ? (
        <div className="card flex flex-col items-center px-6 py-9 text-center" data-testid="history-empty">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-raised text-brand"><ShareIcon width="22" height="22" /></span>
          <h2 className="mt-3 font-display text-lg font-bold">Nothing shared yet</h2>
          <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-gray-400">{pt("Pick your events on My events, tap Share, and they’ll show up here with a link to each post.")}</p>
          <Link to="/me/events" className="mt-4 flex min-h-[44px] items-center rounded-control bg-brand px-5 text-sm font-bold text-brand-fg">Pick events to share</Link>
        </div>
      ) : (
        <ul className="space-y-3" data-testid="history-list">{groups.map(g => <Group key={g.key} g={g} events={events} />)}</ul>
      )}
      {more && <button type="button" onClick={() => load(rows[rows.length - 1].created_at)} className="min-h-[44px] w-full rounded-control bg-raised text-sm font-semibold">Show older</button>}
      {SHARE_MOCK && <p className="text-center text-[11px] text-gray-500">Preview data. Nothing is sent to Facebook or Instagram.</p>}
    </div>
  )
}
