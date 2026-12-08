import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { disconnect, IMPORT_MOCK } from '../lib/socialImportApi'
import { useImportStatus, useConnections, statusUnavailable } from '../lib/useSocialImport'
import { accountLabel, connectionState, reconnectDays, importErrorCode, newCount, platformName } from '../lib/socialImport'
import { when } from '../lib/roles'
import { showToast } from '../lib/toast'
import { BusinessOnlyNotice, ConnectButton, ImportErrorNote } from './ConnectBox'
import { useShareStatus, useShareConnections } from '../lib/shareStore'
import { accountState, missingLine } from '../lib/socialShare'
import { ShareConnectButton } from './share/ShareSheet'
import { InstagramIcon, FacebookIcon, ChevronRightIcon, ImportIcon, CheckIcon, ShareIcon } from './Icons'

const PILL = {
  active: ['bg-primary/15 text-primary ring-primary/35', 'Connected'],
  reconnect: ['bg-orange-500/15 text-orange-300 ring-orange-400/45', 'Reconnect'],
  error: ['bg-red-500/15 text-red-300 ring-red-400/40', 'Sync problem'],
}

function Pill({ state }) {
  const [cls, label] = PILL[state] || PILL.active
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${cls}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" /> {label}
    </span>
  )
}

function Row({ c, canCreate, onChanged, sc = null, onShareChanged }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const state = connectionState(c)
  const days = reconnectDays(c)
  const Icon = c.platform === 'instagram' ? InstagramIcon : FacebookIcon
  const n = c.counts?.new || 0

  async function doDisconnect() {
    setBusy(true); setError('')
    try {
      const r = await disconnect(c.id)
      showToast({ text: `Disconnected ${accountLabel(c)}.${r?.items_deleted ? ` Removed ${r.items_deleted} imported flyer${r.items_deleted === 1 ? '' : 's'} that never became events.` : ''}`, ms: 5000 })
      onChanged()
    } catch (e) { setError(importErrorCode(e) || 'error'); setBusy(false) }
  }

  return (
    <li className="border-t border-white/10 px-4 py-3.5 first:border-t-0" data-testid="connection" data-state={state}>
      <div className="flex items-center gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="22" height="22" /></span>
        <div className="min-w-0 flex-1">
          <p className="break-words font-medium leading-snug">{accountLabel(c)}</p>
          <p className="text-xs leading-snug text-gray-400">{platformName(c.platform)}{c.last_synced_at ? ` · checked ${when(c.last_synced_at)}` : ' · not checked yet'}</p>
        </div>
        <Pill state={state} />
      </div>

      {state === 'reconnect' && (
        <div className="mt-3 rounded-control border border-orange-400/35 bg-orange-500/10 p-3 text-[13px] leading-snug text-orange-100" data-testid="reconnect-note">
          <p>
            <span className="font-semibold">{days === 0 || c.status === 'reauth_needed' ? 'Access has lapsed.' : `Access ends in ${days} day${days === 1 ? '' : 's'}.`}</span>{' '}
            Facebook turns access off after about 90 days without use. Reconnect to keep importing; nothing you’ve already imported is lost.
          </p>
          {canCreate
            ? <div className="mt-2.5"><ConnectButton reconnect label="Reconnect" onError={setError} /></div>
            : <p className="mt-2 text-orange-200/80">Reconnecting needs posting access. Request it below.</p>}
        </div>
      )}
      {sc && (accountState(sc) === 'ready' ? (
        <p className="mt-2.5 flex items-center gap-1.5 text-xs text-primary" data-testid="share-on"><CheckIcon width="13" height="13" /> Sharing is on{sc.last_shared_at ? <span className="text-gray-400"> · last shared {when(sc.last_shared_at)}</span> : <span className="text-gray-400"> · not shared to yet</span>}</p>
      ) : (
        <p className="mt-2.5 text-xs leading-snug text-orange-300" data-testid="share-off"><span className="font-semibold">Sharing is off.</span> <span className="text-orange-200/80">{missingLine(sc)}</span></p>
      ))}
      {state === 'error' && c.last_sync_error && <p className="mt-2.5 text-xs text-red-300">Last check didn’t finish. We’ll try again on the next sync.</p>}

      {!confirming ? (
        <div className="mt-3 flex items-center gap-2">
          {n > 0 && <span className="rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary ring-1 ring-primary/30">{n} new flyer{n === 1 ? '' : 's'}</span>}
          <button type="button" onClick={() => setConfirming(true)} className="touch ml-auto rounded-control px-3.5 text-sm text-gray-300 ring-1 ring-white/15" data-testid="disconnect">Disconnect</button>
        </div>
      ) : (
        <div className="mt-3 rounded-control bg-raised p-3.5 text-[13px] leading-snug" role="alertdialog" aria-label={`Disconnect ${accountLabel(c)}`} data-testid="disconnect-confirm">
          <p className="font-semibold text-foreground">Disconnect {accountLabel(c)}?</p>
          <p className="mt-1 text-gray-300">We stop checking it, delete our access and remove the flyers you haven’t turned into events. Events you’ve already made stay. You can also remove High Energy in Facebook under Settings → Business Integrations.</p>
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className="touch min-h-[44px] flex-1 rounded-control bg-surface text-sm font-semibold ring-1 ring-white/10">Keep it</button>
            <button type="button" onClick={doDisconnect} disabled={busy} className="touch min-h-[44px] flex-1 rounded-control bg-red-500/90 text-sm font-bold text-white disabled:opacity-60" data-testid="disconnect-yes">{busy ? 'Disconnecting…' : 'Disconnect'}</button>
          </div>
        </div>
      )}
      {error && <div className="mt-3"><ImportErrorNote code={error} onDismiss={() => setError('')} /></div>}
    </li>
  )
}

// Profile -> Connected accounts. Anyone signed in sees and can disconnect their own accounts; connecting needs
// my_access().can_create (everyone else gets the same request-access path as /create).
export default function ConnectedAccounts() {
  const auth = useAuth()
  const status = useImportStatus(!!auth.user)
  const shareSt = useShareStatus(!!auth.user)
  // the card keys off connect_enabled (POST connect works: import OR share on, Meta configured); share rows off share_enabled.
  // Older /status bodies without connect_enabled fall back to the import flag.
  const connectOn = !!(status && (typeof status.connect_enabled === 'boolean' ? status.connect_enabled : (shareSt?.connect_enabled || status.enabled)))
  // The list only needs sign-in. Ask for it when connecting is on, and also when the status check itself failed, so a failed
  // status call can't hide accounts that are connected.
  const { conns, error: loadError, reload } = useConnections(!!auth.user && (connectOn || statusUnavailable(status)))
  const [connectError, setConnectError] = useState('')
  const shareOn = !!shareSt?.enabled
  const share = useShareConnections(!!auth.user && shareOn)
  const shareById = new Map((share.conns || []).map(s => [s.id, s]))
  const staleShare = (conns || []).map(c => shareById.get(c.id)).filter(sc => sc && accountState(sc) === 'reconnect')
  const lastShared = (share.conns || []).map(s => s.last_shared_at).filter(Boolean).sort().pop() || null
  const { hash } = useLocation()
  useEffect(() => { if (hash === '#accounts' && conns) document.getElementById('accounts')?.scrollIntoView({ block: 'start' }) }, [hash, conns])
  if (!auth.user || !status || !shareSt) return null
  if (!connectOn && !conns?.length) return null // connecting switched off (or status unknown) and nothing connected: no entry point
  const latest = auth.access?.latest_request
  const pendingReq = auth.access?.pending_request || auth.access?.pending_requests?.[0]
  const canCreate = auth.canCreate
  const has = !!conns?.length
  const fresh = newCount(conns)

  return (
    <section id="accounts" aria-label="Connected accounts" data-testid="connected-accounts">
      <h2 className="mb-2 px-1 text-lg font-semibold">Connected accounts</h2>
      <div className="card overflow-hidden">
        {conns === null ? (
          <div className="space-y-3 p-4" role="status" aria-label="Loading accounts">
            <div className="h-11 animate-pulse rounded-control bg-raised" /><div className="h-4 w-2/3 animate-pulse rounded bg-raised" />
          </div>
        ) : !has ? (
          <div className="space-y-3.5 p-4">
            <div>
              <p className="flex items-center gap-2 font-medium text-gray-100"><ImportIcon width="18" height="18" className="text-brand" /> Turn your posts into events</p>
              <p className="mt-1.5 text-sm text-gray-400">Connect the Facebook Page you manage and its Instagram account. We find the flyers in your posts and you decide which ones become events. {shareOn ? 'We only post when you tap Post, and only what you picked.' : 'We only read your posts; we never post for you.'}</p>
            </div>
            <BusinessOnlyNotice />
            {canCreate ? (
              <div className="space-y-2">
                <ConnectButton onError={setConnectError} />
                <p className="px-2 text-center text-[11px] leading-relaxed text-gray-500">You’ll sign in on Facebook, then come straight back to Import.</p>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 rounded-control bg-raised p-3.5" data-testid="request-access-row">
                <div className="min-w-0">
                  <p className="font-medium">Post events?</p>
                  <p className="text-xs text-gray-400">{pendingReq ? 'Your request is being reviewed.' : latest?.status === 'denied' ? 'You can request again anytime.' : 'Importing is for promoters and venues.'}</p>
                </div>
                <Link to="/create" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{pendingReq ? 'View request' : 'Request access'}</Link>
              </div>
            )}
          </div>
        ) : (
          <>
            <ul>{conns.map(c => <Row key={c.id} c={c} canCreate={canCreate} onChanged={reload} sc={shareOn ? shareById.get(c.id) || null : null} onShareChanged={share.reload} />)}</ul>
            {shareOn && staleShare.length > 0 && (
              <div className="border-t border-white/10 p-4" data-testid="share-reconnect-note">
                <div className="rounded-control border border-orange-400/35 bg-orange-500/10 p-3.5 text-[13px] leading-snug text-orange-100">
                  <p><span className="font-semibold">Turn on sharing.</span> Reconnect once and Facebook will ask to let High Energy post to your {conns.length === 1 ? 'account' : 'accounts'}. We only post when you tap Post. Nothing you’ve imported is lost.</p>
                  {canCreate ? <div className="mt-3"><ShareConnectButton label="Reconnect to enable sharing" onDone={share.reload} onError={setConnectError} /></div> : <p className="mt-2 text-orange-200/80">Sharing needs posting access. Request it below.</p>}
                </div>
              </div>
            )}
            {shareOn && (
              <Link to="/shares" className="flex min-h-[56px] items-center gap-3 border-t border-white/10 px-4 py-3" data-testid="open-shares">
                <ShareIcon width="20" height="20" className="shrink-0 text-brand" />
                <span className="min-w-0 flex-1"><span className="block font-medium">Shares</span><span className="block text-xs text-gray-400">{lastShared ? `Last shared ${when(lastShared)}` : 'What you’ve posted to Instagram and Facebook'}</span></span>
                <ChevronRightIcon width="18" height="18" className="shrink-0 text-gray-400" />
              </Link>
            )}
            {fresh > 0 && (
              <Link to="/import" className="flex min-h-[56px] items-center justify-between gap-3 border-t border-white/10 bg-primary/10 px-4 py-3 text-primary" data-testid="review-new">
                <span className="font-semibold">Review {fresh} new flyer{fresh === 1 ? '' : 's'}</span>
                <ChevronRightIcon width="20" height="20" />
              </Link>
            )}
            {fresh === 0 && (
              <Link to="/import" className="flex min-h-[52px] items-center justify-between gap-3 border-t border-white/10 px-4 py-3 text-sm text-gray-200" data-testid="open-import">
                <span>Open Import</span><ChevronRightIcon width="18" height="18" className="text-gray-400" />
              </Link>
            )}
            {canCreate ? (
              <div className="space-y-2.5 border-t border-white/10 p-4">
                <BusinessOnlyNotice compact />
                <ConnectButton label="Connect another account" className="touch min-h-[44px] w-full rounded-control bg-raised text-sm font-semibold" onError={setConnectError} />
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 border-t border-white/10 px-4 py-3" data-testid="request-access-row">
                <div className="min-w-0">
                  <p className="font-medium">Post events?</p>
                  <p className="text-xs text-gray-400">{pendingReq ? 'Your request is being reviewed.' : 'Importing and reconnecting need promoter or venue access.'}</p>
                </div>
                <Link to="/create" className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40">{pendingReq ? 'View request' : 'Request access'}</Link>
              </div>
            )}
          </>
        )}
        {(connectError || loadError) && <div className="border-t border-white/10 p-3"><ImportErrorNote code={connectError || 'network'} onDismiss={() => setConnectError('')} /></div>}
      </div>
      {IMPORT_MOCK && <p className="mt-2 text-center text-[11px] text-gray-500">Preview data. Nothing is sent to Facebook.</p>}
    </section>
  )
}
