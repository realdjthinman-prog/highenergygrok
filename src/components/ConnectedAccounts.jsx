import { useEffect, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { disconnect, startConnect, IMPORT_MOCK } from '../lib/socialImportApi'
import { useImportStatus, useConnections, statusUnavailable } from '../lib/useSocialImport'
import { accountLabel, connectionState, reconnectDays, importErrorCode, newCount } from '../lib/socialImport'
import { when } from '../lib/roles'
import { showToast } from '../lib/toast'
import { ConnectButton, ImportErrorNote } from './ConnectBox'
import { useShareStatus, useShareConnections } from '../lib/shareStore'
import { accountState, missingLine } from '../lib/socialShare'
import { ShareConnectButton } from './share/ShareSheet'
import { InstagramIcon, FacebookIcon, ChevronRightIcon, CloseIcon, ShareIcon } from './Icons'

// Profile -> Connected accounts, as logo rows: [logo + status dot] [account] [on/off switch]. On = connected; switching it off asks
// once (bottom sheet) and disconnects; switching an off row on starts the Facebook connect (one login brings the Page and its
// Instagram). No explainer paragraphs: the one rule that matters (Business / Creator accounts) is a single short line.
const DOT = { active: 'bg-emerald-400', reconnect: 'bg-orange-400', error: 'bg-red-400', off: 'bg-white/25' }
const DOT_LABEL = { active: 'Connected', reconnect: 'Reconnect needed', error: 'Sync problem', off: 'Not connected' }
const PLATFORMS = [['facebook_page', 'Facebook', FacebookIcon], ['instagram', 'Instagram', InstagramIcon]]

function Switch({ on, busy, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={busy} onClick={onChange} data-testid="account-switch"
      className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors before:absolute before:-inset-2 before:content-[''] disabled:opacity-60 ${on ? 'bg-primary' : 'bg-white/15 ring-1 ring-inset ring-white/15'}`}>
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? 'left-[24px]' : 'left-1'}`} />
    </button>
  )
}

function Logo({ Icon, state }) {
  return (
    <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-raised text-brand">
      <Icon width="22" height="22" />
      <span className={`absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full ring-2 ring-surface ${DOT[state]}`} role="img" aria-label={DOT_LABEL[state]} data-testid="status-dot" data-state={state} />
    </span>
  )
}

// The off row: the platform is not connected. Switching it on opens Facebook's dialog (Meta connects the Page and its Instagram).
function OffRow({ name, Icon, canCreate, onError }) {
  const [busy, setBusy] = useState(false)
  async function go() {
    if (!canCreate) return
    setBusy(true); onError('')
    try {
      const r = await startConnect('facebook')
      if (r?.mock) showToast({ text: 'Preview: opens Facebook’s permission dialog.', ms: 3000 })
      else return // leaving for Meta
    } catch (e) { onError(importErrorCode(e) || 'error') }
    setBusy(false)
  }
  return (
    <li className="flex min-h-[68px] items-center gap-3 border-t border-white/10 px-4 py-3 first:border-t-0" data-testid="connection" data-state="off">
      <Logo Icon={Icon} state="off" />
      <p className="min-w-0 flex-1 font-medium text-gray-300">{name}</p>
      <Switch on={false} busy={busy} onChange={go} label={`Connect ${name}`} />
    </li>
  )
}

function DisconnectSheet({ c, busy, onKeep, onGo }) {
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onKeep} aria-hidden="true" />
      <div role="alertdialog" aria-modal="true" aria-label={`Disconnect ${accountLabel(c)}`} className="badge-sheet animate-sheet-in" data-testid="disconnect-confirm">
        <div className="relative mb-2 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onKeep} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <p className="px-2 text-center font-display text-lg font-bold break-words text-white">Disconnect {accountLabel(c)}?</p>
        <p className="mt-1 px-2 text-center text-sm text-white/60">Flyers not yet made into events are removed.</p>
        <div className="mt-5 flex gap-2.5">
          <button type="button" onClick={onKeep} disabled={busy} className="touch min-h-[48px] flex-1 rounded-control bg-white/10 font-semibold ring-1 ring-white/15">Keep</button>
          <button type="button" onClick={onGo} disabled={busy} className="touch min-h-[48px] flex-1 rounded-control bg-red-500/90 font-bold text-white disabled:opacity-60" data-testid="disconnect-yes">{busy ? '…' : 'Disconnect'}</button>
        </div>
      </div>
    </>,
    document.body,
  )
}

function Row({ c, canCreate, onChanged, onError, sc = null }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const state = connectionState(c)
  const days = reconnectDays(c)
  const Icon = c.platform === 'instagram' ? InstagramIcon : FacebookIcon
  const n = c.counts?.new || 0

  async function doDisconnect() {
    setBusy(true)
    try {
      const r = await disconnect(c.id)
      showToast({ text: `Disconnected${r?.items_deleted ? ` · ${r.items_deleted} flyer${r.items_deleted === 1 ? '' : 's'} removed` : ''}`, ms: 4000 })
      setConfirming(false); onChanged()
    } catch (e) { setConfirming(false); onError(importErrorCode(e) || 'error') }
    setBusy(false)
  }
  const sub = state === 'reconnect' ? (days === 0 || c.status === 'reauth_needed' ? 'Expired' : `Ends in ${days}d`)
    : state === 'error' ? 'Sync failed'
    : n > 0 ? `${n} new` : c.last_synced_at ? when(c.last_synced_at) : ''
  const subCls = state === 'reconnect' ? 'text-orange-300' : state === 'error' ? 'text-red-300' : n > 0 ? 'font-semibold text-primary' : 'text-gray-500'

  return (
    <li className="border-t border-white/10 px-4 py-3 first:border-t-0" data-testid="connection" data-state={state}>
      <div className="flex min-h-[44px] items-center gap-3">
        <Logo Icon={Icon} state={state} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium leading-snug">{accountLabel(c)}</p>
          {sub && <p className={`text-xs leading-snug ${subCls}`}>{sub}</p>}
        </div>
        <Switch on busy={busy} onChange={() => setConfirming(true)} label={`Disconnect ${accountLabel(c)}`} />
      </div>
      {sc && accountState(sc) !== 'ready' && state !== 'reconnect' && <p className="mt-2 text-xs leading-snug text-orange-300" data-testid="share-off"><span className="font-semibold">Sharing is off.</span> <span className="text-orange-200/80">{missingLine(sc)}</span></p>}
      {state === 'reconnect' && canCreate && (
        <div className="mt-2.5" data-testid="reconnect-note"><ConnectButton reconnect label="Reconnect" className="touch min-h-[44px] w-full rounded-control bg-brand text-sm font-bold text-brand-fg" onError={onError} /></div>
      )}
      {confirming && <DisconnectSheet c={c} busy={busy} onKeep={() => setConfirming(false)} onGo={doDisconnect} />}
    </li>
  )
}

export default function ConnectedAccounts() {
  const auth = useAuth()
  const status = useImportStatus(!!auth.user)
  const shareSt = useShareStatus(!!auth.user)
  // The card keys off connect_enabled (POST connect works: import OR share on, Meta configured); share rows off share_enabled.
  // Older /status bodies without connect_enabled fall back to the import flag.
  const connectOn = !!(status && (typeof status.connect_enabled === 'boolean' ? status.connect_enabled : (shareSt?.connect_enabled || status.enabled)))
  // The list only needs sign-in. Ask for it when connecting is on, and also when the status check itself failed, so a failed
  // status call can't hide accounts that are connected.
  const { conns, error: loadError, reload } = useConnections(!!auth.user && (connectOn || statusUnavailable(status)))
  const [connectError, setConnectError] = useState('')
  const shareOn = !!shareSt?.enabled
  const share = useShareConnections(!!auth.user && shareOn)
  const shareById = new Map((share.conns || []).map(x => [x.id, x]))
  const staleShare = (conns || []).map(c => shareById.get(c.id)).filter(sc => sc && accountState(sc) === 'reconnect')
  const lastShared = (share.conns || []).map(x => x.last_shared_at).filter(Boolean).sort().pop() || null
  const { hash } = useLocation()
  useEffect(() => { if (hash === '#accounts' && conns) document.getElementById('accounts')?.scrollIntoView({ block: 'start' }) }, [hash, conns])
  if (!auth.user || !status || !shareSt) return null
  if (!connectOn && !conns?.length) return null // connecting switched off (or status unknown) and nothing connected: no entry point
  const pendingReq = auth.access?.pending_request || auth.access?.pending_requests?.[0]
  const canCreate = auth.canCreate
  const fresh = newCount(conns)
  const missing = PLATFORMS.filter(([key]) => !(conns || []).some(c => c.platform === key))

  return (
    <section id="accounts" aria-label="Connected accounts" data-testid="connected-accounts">
      <h2 className="mb-2 px-1 text-lg font-semibold">Connected accounts</h2>
      <div className="card overflow-hidden">
        {conns === null ? (
          <div className="space-y-3 p-4" role="status" aria-label="Loading accounts">
            <div className="h-11 animate-pulse rounded-control bg-raised" /><div className="h-11 animate-pulse rounded-control bg-raised" />
          </div>
        ) : (
          <>
            <ul>
              {conns.map(c => <Row key={c.id} c={c} canCreate={canCreate} onChanged={reload} onError={setConnectError} sc={shareOn ? shareById.get(c.id) || null : null} />)}
              {missing.map(([key, name, Icon]) => <OffRow key={key} name={name} Icon={Icon} canCreate={canCreate} onError={setConnectError} />)}
            </ul>
            {shareOn && staleShare.length > 0 && (
              <div className="border-t border-white/10 p-4" data-testid="share-reconnect-note">
                <div className="rounded-control border border-orange-400/35 bg-orange-500/10 p-3.5 text-[13px] leading-snug text-orange-100">
                  <p><span className="font-semibold">Turn on sharing.</span> {pt("Reconnect once so High Energy can post when you tap Post.")}</p>
                  {canCreate ? <div className="mt-3"><ShareConnectButton label="Reconnect to enable sharing" onDone={share.reload} onError={setConnectError} /></div> : <p className="mt-2 text-orange-200/80">Sharing needs posting access. Request it below.</p>}
                </div>
              </div>
            )}
            {shareOn && conns.length > 0 && (
              <Link to="/shares" className="flex min-h-[52px] items-center gap-3 border-t border-white/10 px-4 py-3 text-sm text-gray-200" data-testid="open-shares">
                <ShareIcon width="18" height="18" className="shrink-0 text-brand" />
                <span className="min-w-0 flex-1">Shares{lastShared && <span className="text-xs text-gray-500"> · {when(lastShared)}</span>}</span>
                <ChevronRightIcon width="18" height="18" className="shrink-0 text-gray-400" />
              </Link>
            )}
            {conns.length > 0 && canCreate && missing.length === 0 && (
              <div className="border-t border-white/10 px-4 py-2"><ConnectButton label="Add account" className="touch min-h-[44px] w-full rounded-control text-sm font-semibold text-gray-200" onError={setConnectError} /></div>
            )}
            {conns.length > 0 && (
              <Link to="/import" className={`flex min-h-[52px] items-center justify-between gap-3 border-t border-white/10 px-4 py-3 ${fresh > 0 ? 'bg-primary/10 font-semibold text-primary' : 'text-sm text-gray-200'}`} data-testid={fresh > 0 ? 'review-new' : 'open-import'}>
                <span className="flex items-center gap-2"><span>{fresh > 0 ? 'Review' : 'Import'}</span>{fresh > 0 && <span className="min-w-[22px] rounded-full bg-primary px-1.5 text-center text-xs font-bold leading-[22px] text-primary-foreground" aria-label={`${fresh} new flyers`}>{fresh}</span>}</span>
                <ChevronRightIcon width="18" height="18" className={fresh > 0 ? '' : 'text-gray-400'} />
              </Link>
            )}
            <p className="flex items-center gap-2 border-t border-white/10 px-4 py-2.5 text-xs text-gray-400" data-testid="business-only-notice">
              <InstagramIcon width="14" height="14" className="shrink-0 text-primary" /> Business or Creator accounts only
            </p>
            {!canCreate && (
              <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3" data-testid="request-access-row">
                <p className="min-w-0 font-medium">Posting access</p>
                <Link to="/create" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{pendingReq ? 'Pending' : 'Request'}</Link>
              </div>
            )}
          </>
        )}
        {(connectError || loadError) && <div className="border-t border-white/10 p-3"><ImportErrorNote terse code={connectError || 'network'} onDismiss={() => setConnectError('')} /></div>}
      </div>
      {IMPORT_MOCK && <p className="mt-2 text-center text-[11px] text-gray-500">Preview data</p>}
    </section>
  )
}
