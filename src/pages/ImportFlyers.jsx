import { useCallback, useEffect, useRef, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { listItems, dismissItem, restoreItem, syncNow, IMPORT_MOCK } from '../lib/socialImportApi'
import { useImportStatus, useConnections } from '../lib/useSocialImport'
import { useShareSelection, useShareStatus } from '../lib/shareStore'
import {
  TABS, tabFromParam, connectedText, tabCounts, lastSynced, cooldownLeftMs, clock, syncSummary,
  connectionState, accountLabel, importErrorCode, importErrorText, itemCover, sourceLabel,
} from '../lib/socialImport'
import { when } from '../lib/roles'
import { captureReturn, clearStash, hasReturn, returnBanner, stripReturnParams } from '../lib/importReturn'
import { showToast } from '../lib/toast'
import { Hero } from './CreateGate'
import { BusinessOnlyNotice, ConnectButton, ImportErrorNote } from '../components/ConnectBox'
import { InstagramIcon, FacebookIcon, RefreshIcon, ExternalIcon, LayersIcon, ImportIcon, CheckIcon } from '../components/Icons'

const errorLine = (c) => importErrorText(c)
const dayLabel = (iso) => {
  const d = new Date(iso)
  return Number.isNaN(+d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/Detroit' })
}

function PlatformChip({ item }) {
  const ig = item.platform === 'instagram'
  const Icon = ig ? InstagramIcon : FacebookIcon
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-gray-200">
      <Icon width="12" height="12" className="text-brand" /> {ig ? 'Instagram' : 'Facebook'}{item.source === 'story' ? ' story' : ''}
    </span>
  )
}

function ImportCard({ item, tab, onChanged, readOnly = false }) {
  const nav = useNavigate()
  const media = Array.isArray(item.media) ? item.media : []
  const [slide, setSlide] = useState(Number.isInteger(item.cover_index) ? item.cover_index : 0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const cover = media[slide] || itemCover(item)

  async function run(kind) {
    setBusy(kind); setError('')
    try {
      if (kind === 'dismiss') {
        await dismissItem(item.id)
        onChanged(item.id, 'gone')
        showToast({ text: 'Dismissed. It’s in the Dismissed tab if you change your mind.', actionLabel: 'Undo', ms: 6000, onAction: () => restoreItem(item.id).then(() => onChanged(item.id, 'reload'), () => {}) })
      } else {
        await restoreItem(item.id)
        onChanged(item.id, 'gone')
        showToast({ text: 'Restored to New.', ms: 3000 })
      }
    } catch (e) { setError(importErrorCode(e) || 'error'); setBusy('') }
  }
  const make = () => nav(`/create?import=${encodeURIComponent(item.id)}${slide ? `&slide=${slide}` : ''}`, { state: { cover: cover?.url || null } })

  return (
    <li className="card overflow-hidden" data-testid="import-item" data-status={item.status}>
      <div className="flex gap-3 p-3">
        <div className="relative h-[140px] w-[112px] shrink-0 overflow-hidden rounded-md bg-raised">
          {cover?.url && <img src={cover.url} alt={`Flyer from your ${sourceLabel(item)}`} loading="lazy" className="h-full w-full object-cover" />}
          {media.length > 1 && (
            <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur"><LayersIcon width="11" height="11" />{media.length}</span>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-400">
            <PlatformChip item={item} />
            <span>{dayLabel(item.posted_at)}</span>
          </div>
          {item.caption
            ? <p className="mt-2 line-clamp-4 text-[13px] leading-snug text-gray-300">{item.caption}</p>
            : <p className="mt-2 text-[13px] leading-snug text-gray-500">No caption. {item.source === 'story' ? 'Stories leave Instagram after 24 hours; we keep our copy.' : ''}</p>}
          {item.permalink && (
            <a href={item.permalink} target="_blank" rel="noopener noreferrer" className="mt-auto inline-flex min-h-[32px] items-center gap-1 pt-1 text-xs font-medium text-primary">
              View original post <ExternalIcon width="12" height="12" />
            </a>
          )}
        </div>
      </div>

      {media.length > 1 && tab !== 'published' && (
        <div className="flex items-center gap-2 border-t border-white/10 px-3 py-2.5" role="radiogroup" aria-label="Which slide has the flyer">
          <span className="text-xs text-gray-400">Flyer on slide</span>
          {media.map((m, i) => (
            <button key={i} type="button" role="radio" aria-checked={slide === i} onClick={() => setSlide(i)} aria-label={`Slide ${i + 1}`}
              className={`h-10 w-8 overflow-hidden rounded ${slide === i ? 'ring-2 ring-primary' : 'opacity-60 ring-1 ring-white/15'}`}>
              <img src={m.url} alt="" className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}

      {error && <p className="border-t border-white/10 px-3 py-2 text-xs text-red-300" role="alert">{errorLine(error)}</p>}

      <div className="flex gap-2 border-t border-white/10 p-3">
        {(tab === 'new' || tab === 'drafted') && (
          <>
            <button type="button" onClick={make} disabled={!!busy || readOnly} aria-disabled={readOnly || undefined} title={readOnly ? 'Making an event needs posting access' : undefined} className="min-h-[48px] flex-1 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-40" data-testid="make-event">{tab === 'drafted' ? 'Continue' : 'Make event'}</button>
            <button type="button" onClick={() => run('dismiss')} disabled={!!busy} className="min-h-[48px] rounded-control bg-raised px-5 text-sm font-medium disabled:opacity-60" data-testid="dismiss">{busy === 'dismiss' ? '…' : 'Dismiss'}</button>
          </>
        )}
        {tab === 'dismissed' && (
          <button type="button" onClick={() => run('restore')} disabled={!!busy} className="min-h-[48px] flex-1 rounded-control font-semibold text-primary ring-1 ring-primary/40 disabled:opacity-60" data-testid="restore">{busy === 'restore' ? 'Restoring…' : 'Restore to New'}</button>
        )}
        {tab === 'published' && (
          <>
            <span className="inline-flex min-h-[48px] items-center gap-1.5 rounded-control bg-primary/15 px-4 text-sm font-semibold text-primary ring-1 ring-primary/35"><CheckIcon width="14" height="14" /> Published</span>
            <Link to={item.event_id ? `/?focus=${encodeURIComponent(item.event_id)}` : '/'} className="flex min-h-[48px] flex-1 items-center justify-center rounded-control bg-raised text-sm font-semibold">View event</Link>
          </>
        )}
      </div>
    </li>
  )
}

function Skeleton() {
  return (
    <ul className="grid gap-3 md:grid-cols-2" role="status" aria-label="Loading your posts" data-testid="import-loading">
      {[0, 1, 2].map(i => (
        <li key={i} className="card overflow-hidden">
          <div className="flex gap-3 p-3">
            <div className="h-[140px] w-[112px] shrink-0 animate-pulse rounded-md bg-raised" />
            <div className="flex-1 space-y-2.5 pt-1">
              <div className="h-5 w-28 animate-pulse rounded-full bg-raised" />
              <div className="h-3 w-full animate-pulse rounded bg-raised" /><div className="h-3 w-5/6 animate-pulse rounded bg-raised" /><div className="h-3 w-2/3 animate-pulse rounded bg-raised" />
            </div>
          </div>
          <div className="flex gap-2 border-t border-white/10 p-3"><div className="h-12 flex-1 animate-pulse rounded-control bg-raised" /><div className="h-12 w-24 animate-pulse rounded-control bg-raised" /></div>
        </li>
      ))}
    </ul>
  )
}

const EMPTY = {
  new: ['No new flyers right now', 'We check your accounts when you connect, when you post on your Facebook Page, and once a day. New Instagram posts show up on the next check, or tap Sync now.'],
  dismissed: ['Nothing dismissed', 'Posts you dismiss wait here in case you change your mind.'],
  drafted: ['No drafts', 'A post you start turning into an event waits here until you publish it.'],
  published: ['Nothing published from an import yet', 'Events you publish from your posts show up here, linked back to the post.'],
}

// /import: "Make these events?". Handles the OAuth return (?connected=N / ?error=code), the status tabs, Sync now (once per
// 2 minutes), Dismiss / Restore, and sends Make event to /create?import=<item>.
export default function ImportFlyers() {
  const auth = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = tabFromParam(params.get('tab'))
  const status = useImportStatus(!!auth.user)
  const shareSt = useShareStatus(!!auth.user)
  const picks = useShareSelection().items.length
  const allowed = auth.canCreate
  const { conns, error: connError, reload } = useConnections(!!status?.enabled)
  const pendingReq = auth.access?.pending_request || auth.access?.pending_requests?.[0]
  // Read the OAuth return from the URL, or from the sessionStorage stash if an earlier mount already cleaned the URL.
  const [ret] = useState(() => captureReturn(window.location.search))
  const [banner, setBanner] = useState(() => returnBanner(ret))
  const [connectedNote, setConnectedNote] = useState(() => ret.connected || 0)
  const [other, setOther] = useState(false)
  const [items, setItems] = useState(null)
  const [listError, setListError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [syncNote, setSyncNote] = useState('')
  const [now, setNow] = useState(Date.now())
  const didReturn = useRef(false)

  const load = useCallback(async () => {
    setListError('')
    try { setItems(await listItems(tab, { includeOther: other && tab === 'new' })) }
    catch (e) { setListError(importErrorCode(e) || 'network'); setItems([]) }
  }, [tab, other])
  useEffect(() => { if (status?.enabled) { setItems(null); load() } }, [status?.enabled, load])

  const counts = tabCounts(conns)
  const left = cooldownLeftMs(lastSynced(conns), now)
  useEffect(() => {
    if (left <= 0) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [left > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  async function sync() {
    setSyncing(true); setSyncNote('')
    try {
      const r = await syncNow()
      setNow(Date.now())
      const text = syncSummary(r?.results)
      setSyncNote(text); showToast({ text, ms: 4500 })
      await Promise.all([reload(), load()])
    } catch (e) {
      const c = importErrorCode(e) || 'error'
      if (c === 'too_soon') { await reload(); setNow(Date.now()) }
      else setBanner(c)
    } finally { setSyncing(false) }
  }

  function changed(_id, how) { // a card was dismissed / restored
    if (how === 'gone') setItems(list => (list || []).filter(i => i.id !== _id))
    reload()
    if (how === 'reload') load()
  }

  // OAuth return, handled only once the gates have passed (signed in, access and status known). Then: success toast,
  // reload connections + items so the new account shows without a refresh, and only after that clean the URL and the stash.
  const gatesPassed = !!auth.ready && !!auth.user && !!auth.accessReady && !!status
  useEffect(() => {
    if (!gatesPassed || !hasReturn(ret)) return
    if (!didReturn.current) {
      didReturn.current = true
      if (ret.connected) {
        showToast({ text: connectedText(ret.connected), ms: 6000 })
        reload()
        if (status.enabled) load()
      }
    }
    // next tick: this render (with the banner / success note) has been committed. No cleanup on purpose: StrictMode runs
    // effects twice, and cancelling here would skip the clean-up on the second run.
    setTimeout(() => {
      const before = new URLSearchParams(window.location.search)
      const next = stripReturnParams(window.location.search)
      if (next.toString() !== before.toString()) setParams(next, { replace: true })
      clearStash()
    }, 0)
  }, [gatesPassed, ret, status, reload, load, setParams])

  const setTab = (k) => { const n = new URLSearchParams(params); if (k === 'new') n.delete('tab'); else n.set('tab', k); setParams(n, { replace: true }) }

  // ---- gates -------------------------------------------------------------------------------------------------
  const returnNote = banner ? <ImportErrorNote code={banner} onDismiss={() => setBanner('')} /> : null
  if (!auth.ready || !auth.accessReady || !status) {
    return (
      <div className="page-content mx-auto space-y-4 p-6">
        {returnNote}
        <p className="text-sm text-gray-400" role="status">Checking your access…</p>
      </div>
    )
  }
  if (!status.enabled) {
    return (
      <div className="mx-auto max-w-md space-y-5" data-testid="import-off">
        {returnNote}
        <Hero title="Import is coming soon">Importing flyers from Instagram and Facebook isn’t switched on yet. You can still upload a flyer to post an event.</Hero>
        <Link to="/create" className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">Upload a flyer</Link>
      </div>
    )
  }

  const reconnect = (conns || []).filter(c => connectionState(c) === 'reconnect')
  const tabLabelCount = (k) => (k === 'new' ? counts.new : counts[k])

  return (
    <div className="mx-auto max-w-4xl space-y-4" data-testid="import-page">
      <div>
        <div className="flex items-center justify-between">
          <Link to="/profile#accounts" className="text-sm text-gray-400">← Profile</Link>
          <div className="flex items-center gap-4">
            {!allowed && <Link to="/create" className="text-sm font-medium text-primary" data-testid="request-access-link">{pendingReq ? 'View request' : 'Request access'}</Link>}
            {conns?.length > 0 && <Link to="/profile#accounts" className="text-sm font-medium text-primary" data-testid="manage-accounts">Manage accounts</Link>}
          </div>
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Make these events?</h1>
        <p className="text-sm text-gray-400">Flyers we found in your Instagram and Facebook posts. You choose which ones become events.</p>
      </div>

      {connectedNote > 0 && (
        <div className="flex items-start gap-3 rounded-control border border-primary/30 bg-primary/10 p-3.5 text-sm text-gray-100" role="status" data-testid="import-connected-note">
          <p className="min-w-0 flex-1">{connectedText(connectedNote)}</p>
          <button type="button" onClick={() => setConnectedNote(0)} className="shrink-0 text-xs font-semibold text-primary" aria-label="Dismiss">Dismiss</button>
        </div>
      )}
      {banner && <ImportErrorNote code={banner} onDismiss={() => setBanner('')} />}

      {shareSt?.enabled && picks > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-control border border-primary/30 bg-primary/10 p-3.5 text-sm" data-testid="share-resume">
          <p className="min-w-0 flex-1 text-gray-200"><span className="font-semibold text-primary">Your {picks === 1 ? 'event is' : `${picks} events are`} waiting to share.</span> Pick up where you left off.</p>
          <Link to="/me/events?share=1" className="touch rounded-control bg-brand px-4 text-sm font-bold text-brand-fg" data-testid="share-resume-go">Continue sharing</Link>
        </div>
      )}

      {!allowed && (
        <div className="flex gap-2.5 rounded-control border border-primary/30 bg-primary/10 p-3 text-[13px] leading-snug text-gray-200" role="status" data-testid="import-readonly">
          <p><span className="font-semibold text-primary">View only.</span> You can still see your imported posts, dismiss or restore them, and disconnect accounts. Syncing and making events need posting access, so ask for access from your profile.</p>
        </div>
      )}

      {conns === null ? (
        <div className="h-[76px] animate-pulse rounded-card bg-surface" role="status" aria-label="Loading your accounts" />
      ) : conns.length === 0 ? (
        <div className="card space-y-3.5 p-5" data-testid="import-no-accounts">
          <div className="flex flex-col items-center text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"><ImportIcon width="22" height="22" /></span>
            <h2 className="mt-3 text-lg font-semibold">Connect your accounts</h2>
            <p className="mt-1 max-w-sm text-sm text-gray-400">Connect the Facebook Page you manage and its Instagram account. We’ll pull in the posts that look like flyers. {shareSt?.enabled ? pt('We only post when you tap Post.') : 'We never post for you.'}</p>
          </div>
          <BusinessOnlyNotice />
          {allowed ? <div><ConnectButton onError={setBanner} /></div> : (
            <Link to="/create" className="ticket-sheet-get !mt-0 !min-h-[52px] !text-base" data-testid="request-access-cta">{pendingReq ? 'View my request' : 'Request access'}</Link>
          )}
        </div>
      ) : (
        <>
          {reconnect.map(c => (
            <div key={c.id} className="flex flex-wrap items-center gap-3 rounded-control border border-orange-400/35 bg-orange-500/10 p-3.5 text-sm text-orange-100" data-testid="reconnect-banner">
              <p className="min-w-0 flex-1"><span className="font-semibold">{accountLabel(c)} needs to be reconnected.</span> Facebook turns access off after about 90 days without use.</p>
              {allowed && <ConnectButton reconnect label="Reconnect" onError={setBanner} />}
            </div>
          ))}
          <div className="card flex items-center gap-3 p-3.5" data-testid="sync-card">
            <div className="flex -space-x-2" aria-hidden="true">
              {conns.map(c => { const Icon = c.platform === 'instagram' ? InstagramIcon : FacebookIcon; return <span key={c.id} className="flex h-9 w-9 items-center justify-center rounded-full bg-raised text-brand ring-2 ring-surface"><Icon width="18" height="18" /></span> })}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{conns.length === 1 ? '1 account' : `${conns.length} accounts`}</p>
              <p className="text-xs leading-snug text-gray-400">{syncing ? 'Checking now…' : lastSynced(conns) ? `Checked ${when(lastSynced(conns))}` : 'Not checked yet'}</p>
            </div>
            <button type="button" onClick={sync} disabled={syncing || left > 0 || !allowed} data-testid="sync-now" aria-live="polite"
              className="touch min-h-[44px] shrink-0 gap-2 rounded-control bg-raised px-4 text-sm font-semibold disabled:opacity-60">
              {syncing ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-brand border-t-transparent" aria-hidden="true" /> : <RefreshIcon width="17" height="17" className="text-brand" />}
              {syncing ? 'Checking…' : left > 0 ? `Again in ${clock(left)}` : 'Sync now'}
            </button>
          </div>
          {syncing && <p className="px-1 text-xs text-gray-400" role="status">Checking your accounts for new flyers. This can take up to a minute. You can keep this page open.</p>}
          {!syncing && left > 0 && <p className="px-1 text-xs text-gray-500" data-testid="cooldown-note">Sync works once every 2 minutes so Facebook and Instagram aren’t overloaded.{syncNote ? ` ${syncNote}` : ''}</p>}
          {!syncing && left <= 0 && syncNote && <p className="px-1 text-xs text-gray-400">{syncNote}</p>}
        </>
      )}

      {conns?.length > 0 && (
        <>
          <div className="flex gap-1 rounded-full bg-raised p-1" role="tablist" aria-label="Import status">
            {TABS.map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} data-testid={`tab-${k}`}
                className={`flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-full px-1 text-[13px] font-semibold transition-colors ${tab === k ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}>
                {label}
                {tabLabelCount(k) > 0 && <span className={`min-w-[18px] rounded-full px-1 text-[11px] leading-[18px] ${tab === k ? 'bg-black/20' : 'bg-primary/20 text-primary'}`}>{tabLabelCount(k)}</span>}
              </button>
            ))}
          </div>

          {tab === 'new' && (
            <label className="flex min-h-[40px] items-center justify-end gap-2.5 px-1 text-xs text-gray-400">
              Show other posts too (not flyers)
              <button type="button" role="switch" aria-checked={other} onClick={() => setOther(v => !v)} className={`relative h-6 w-10 rounded-full transition-colors ${other ? 'bg-primary' : 'bg-raised ring-1 ring-white/15'}`}>
                <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${other ? 'left-[18px]' : 'left-0.5'}`} />
              </button>
            </label>
          )}

          {listError ? (
            <div className="card space-y-3 p-5 text-center" role="alert" data-testid="import-load-error">
              <p className="text-sm text-red-300">{errorLine(listError)}</p>
              <button type="button" onClick={load} className="min-h-[44px] rounded-control bg-raised px-5 text-sm font-semibold">Try again</button>
            </div>
          ) : items === null ? <Skeleton />
            : items.length === 0 ? (
              <div className="card flex flex-col items-center px-6 py-9 text-center" data-testid="import-empty" data-tab={tab}>
                <span className="flex h-12 w-12 items-center justify-center rounded-full bg-raised text-brand"><ImportIcon width="22" height="22" /></span>
                <h2 className="mt-3 font-display text-lg font-bold">{EMPTY[tab][0]}</h2>
                <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-gray-400">{EMPTY[tab][1]}</p>
                {tab === 'new' && <p className="mt-3 max-w-sm text-xs text-gray-500">Missing one? Turn on “Show other posts” above. We sometimes miss a flyer.</p>}
              </div>
            ) : (
              <ul className="grid gap-3 md:grid-cols-2" data-testid="import-list">
                {items.map(it => <ImportCard key={it.id} item={it} tab={tab} onChanged={changed} readOnly={!allowed} />)}
              </ul>
            )}
        </>
      )}
      {connError && conns?.length === 0 && <ImportErrorNote code="network" />}
      {IMPORT_MOCK && <p className="text-center text-[11px] text-gray-500">Preview data. Nothing is sent to Facebook or Instagram.</p>}
    </div>
  )
}
