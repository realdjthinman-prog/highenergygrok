import WhatsAppRow from './WhatsAppShare'
import { pt } from '../../lib/pointerCopy'
import { importErrorText } from '../../lib/socialImport'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../lib/auth'
import { shareSelection, useShareSelection, useShareStatus, useShareConnections, SHARE_OUT_UI_ENABLED } from '../../lib/shareStore'
import { sharePreview, shareNow, mockFinishReconnect, SHARE_MOCK, shareImg } from '../../lib/socialShareApi'
import { startConnect } from '../../lib/socialImportApi'
import { accountLabel } from '../../lib/socialImport'
import { showToast } from '../../lib/toast'
import {
  accountState, readyAccounts, needReconnect, missingLine, toggleAccount, defaultAccountIds, SHARE_MAX_ACCOUNTS, itemRequest, itemKey, platformKey,
  captionIssue, newIdempotencyKey, summarizePosts, retryIds, postRetry, resultTitle, shareErrorCode, shareErrorText, shareNext, sharePlatformName, kindLabel, postKind,
  SHARE_COPY, UNKNOWN_COPY, SHARE_DEFAULT_PER_DAY, shareOffendingItem, safeReturnTo, SHARE_RETURN_TO,
} from '../../lib/socialShare'
import { InstagramPost, FacebookPost, OrderStrip, CaptionBox } from './SharePreview'
import { InstagramIcon, FacebookIcon, CloseIcon, CheckIcon, ChevronRightIcon, ExternalIcon, RefreshIcon } from '../Icons'

const PLATFORM_ICON = { instagram: InstagramIcon, facebook_page: FacebookIcon }
const Spinner = ({ className = '' }) => <span className={`inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} aria-hidden="true" />

// Connect / Reconnect for share. Share rides on the import connections, so this is the same POST /connect; the backend
// adds the publish scopes (and auth_type=rerequest) by itself while sharing is on. In mock mode the round trip is faked.
// returnTo: where Meta's callback should send the user back. The share flow always asks for '/me/events?share=1' so the
// picks (kept in sessionStorage) come back with them; Profile passes its own.
export function ShareConnectButton({ label = 'Reconnect', reconnect = true, className = '', onError, onDone, returnTo = SHARE_RETURN_TO }) {
  const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true); onError?.('')
    try {
      if (SHARE_MOCK) { await new Promise(r => setTimeout(r, 1100)); mockFinishReconnect(); showToast({ text: 'Preview: Facebook’s dialog would open here, then bring you straight back.', ms: 3200 }); onDone?.() }
      else { await startConnect('facebook', { returnTo: safeReturnTo(returnTo) }); return } // the page is leaving for Meta; keep the spinner
    } catch (e) { onError?.(shareErrorCode(e) || 'error') }
    setBusy(false)
  }
  const style = className || (reconnect ? 'touch min-h-[44px] rounded-control bg-brand px-5 text-sm font-bold text-brand-fg' : 'ticket-sheet-get !mt-0 !min-h-[52px] !text-base')
  return (
    <button type="button" onClick={go} disabled={busy} data-testid={reconnect ? 'share-reconnect' : 'share-connect'} className={`${style} gap-2 disabled:opacity-60`}>
      {busy ? <Spinner /> : (!reconnect && <><FacebookIcon width="20" height="20" /><InstagramIcon width="20" height="20" /></>)}
      {busy ? 'Opening Facebook…' : label}
    </button>
  )
}

/** A friendly, code-specific message with the one next step that fits. */
export function ShareErrorNote({ code, maxPerDay, onDismiss, onRetry, onRepeat, children }) {
  if (!code) return null
  const next = shareNext(code)
  return (
    <div className="rounded-control border border-red-400/30 bg-red-500/10 p-3.5 text-sm" role="alert" data-testid="share-error" data-code={code}>
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-red-200">{shareErrorText(code, { maxPerDay })}</p>
        {onDismiss && <button type="button" onClick={onDismiss} className="-m-2 shrink-0 p-2 text-xs text-gray-400" aria-label="Dismiss">Dismiss</button>}
      </div>
      {next === 'request' && <Link to="/create" onClick={() => shareSelection.close()} className="mt-2.5 inline-flex min-h-[40px] items-center rounded-control px-3.5 text-sm font-semibold text-primary ring-1 ring-primary/40">Request access</Link>}
      {next === 'repeat' && onRepeat && <button type="button" onClick={onRepeat} className="mt-2.5 min-h-[40px] rounded-control bg-raised px-4 text-sm font-semibold" data-testid="post-anyway">Post it again anyway</button>}
      {(next === 'retry' || next === 'wait') && onRetry && <button type="button" onClick={onRetry} className="mt-2.5 min-h-[40px] rounded-control bg-raised px-4 text-sm font-semibold" data-testid="share-retry">Try again</button>}
      {children}
    </div>
  )
}

function Pill({ tone, children }) {
  const cls = { ok: 'bg-primary/15 text-primary ring-primary/35', warn: 'bg-orange-500/15 text-orange-300 ring-orange-400/45', bad: 'bg-red-500/15 text-red-300 ring-red-400/40', mute: 'bg-white/5 text-gray-300 ring-white/15' }[tone]
  return <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ring-1 ${cls}`}><span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />{children}</span>
}

function ItemStack({ items }) {
  return (
    <div className="flex -space-x-3" aria-hidden="true">
      {items.slice(0, 4).map((it, i) => <span key={itemKey(it)} className="h-12 w-10 overflow-hidden rounded-md bg-raised ring-2 ring-[#120e06]" style={{ zIndex: 10 - i }}><img src={shareImg(it.flyer_url, 160)} alt="" className="h-full w-full object-cover" /></span>)}
    </div>
  )
}

// ---- step 1: where to post --------------------------------------------------------------------------------------
function AccountsStep({ conns, picked, setPicked, canCreate, reload, items, onAddMore }) {
  const [err, setErr] = useState('')
  const [maxHit, setMaxHit] = useState(false)
  const ready = readyAccounts(conns)
  const stale = needReconnect(conns)
  const none = conns.length === 0
  const allStale = !none && ready.length === 0
  return (
    <div className="space-y-4" data-testid="share-accounts">
      <div className="flex items-center gap-3">
        <ItemStack items={items} />
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{items.length === 1 ? '1 event' : `${items.length} events`}</p>
          <p className="text-xs text-gray-400">{items.length === 1 ? 'One post per account.' : 'One carousel or album per account, in the order you picked.'}</p>
        </div>
        <button type="button" onClick={onAddMore} className="touch shrink-0 rounded-control px-3 text-sm font-medium text-primary" data-testid="add-more">Add more</button>
      </div>

      {none ? (
        <div className="space-y-3.5 rounded-card border border-white/10 bg-black/25 p-4" data-testid="share-no-accounts">
          <div>
            <p className="font-medium text-gray-100">Connect where you want to post</p>
            <p className="mt-1.5 text-sm text-gray-300">Connect the Facebook Page you manage and its Instagram account. {pt("We only post when you tap Post, and only what you picked here.")}</p>
          </div>
          <div className="flex gap-2.5 rounded-control border border-primary/30 bg-primary/10 p-3 text-[13px] leading-snug text-gray-200"><InstagramIcon width="18" height="18" className="mt-0.5 shrink-0 text-primary" /><p><span className="font-semibold text-primary">Business or creator accounts only.</span> Personal Instagram accounts can’t connect.</p></div>
          {canCreate ? <div><ShareConnectButton reconnect={false} label="Connect Facebook & Instagram" onError={setErr} onDone={reload} /></div> : null}
        </div>
      ) : allStale ? (
        <div className="space-y-3 rounded-card border border-orange-400/35 bg-orange-500/10 p-4 text-orange-100" data-testid="share-reconnect-all">
          <p className="text-[15px] font-semibold">Reconnect to turn on sharing</p>
          <p className="text-[13px] leading-snug">Your {conns.length === 1 ? 'account was' : 'accounts were'} connected before sharing existed, so Facebook hasn’t been asked about posting yet. Reconnect once and Facebook will ask to let High Energy post for you. <span className="text-orange-200/85">We only post when you tap Post. Nothing you’ve imported is lost.</span></p>
          {canCreate ? <ShareConnectButton onError={setErr} onDone={reload} label={`Reconnect ${conns.length === 1 ? accountLabel(conns[0]) : 'my accounts'}`} /> : <p className="text-[13px] text-orange-200/80">Reconnecting needs posting access.</p>}
        </div>
      ) : null}

      {!none && (
        <ul className="overflow-hidden rounded-card border border-white/10 bg-black/25" aria-label="Accounts">
          {conns.map(c => {
            const st = accountState(c); const on = picked.includes(c.id); const Icon = PLATFORM_ICON[platformKey(c.platform)]
            return (
              <li key={c.id} className="border-t border-white/10 first:border-t-0" data-testid="share-account" data-state={st}>
                <div className={`flex items-center gap-3 px-3.5 py-3 ${st !== 'ready' ? 'opacity-95' : ''}`}>
                  {st === 'ready' ? (
                    <button type="button" role="checkbox" aria-checked={on} aria-label={`Post to ${accountLabel(c)}`} onClick={() => { const r = toggleAccount(picked, c.id); setPicked(r.ids); setMaxHit(r.blocked === 'max') }}
                      className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 text-left">
                      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 ${on ? 'border-primary bg-primary text-brand-fg' : 'border-white/30'}`}>{on && <CheckIcon width="15" height="15" />}</span>
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="20" height="20" /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{accountLabel(c)}</span><span className="block text-xs text-gray-400">{sharePlatformName(c.platform)}{c.last_shared_at ? '' : ' · not shared to yet'}</span></span>
                    </button>
                  ) : (
                    <>
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-white/20" aria-hidden="true" />
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="20" height="20" /></span>
                      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{accountLabel(c)}</span><span className="block text-xs text-gray-400">{sharePlatformName(c.platform)}</span></span>
                    </>
                  )}
                  {st === 'ready' ? <Pill tone="ok">Ready</Pill> : st === 'reconnect' ? <Pill tone="warn">Reconnect</Pill> : <Pill tone="bad">Problem</Pill>}
                </div>
                {st === 'reconnect' && !allStale && (
                  <div className="mx-3.5 mb-3 rounded-control border border-orange-400/35 bg-orange-500/10 p-3 text-[13px] leading-snug text-orange-100" data-testid="share-account-reconnect">
                    <p>{missingLine(c)} Reconnect once to post to this account.</p>
                    {canCreate && <div className="mt-2.5"><ShareConnectButton onError={setErr} onDone={reload} /></div>}
                  </div>
                )}
                {st === 'inactive' && <p className="mx-3.5 mb-3 text-[13px] text-red-300">{SHARE_COPY.connection_inactive}</p>}
              </li>
            )
          })}
        </ul>
      )}
      {maxHit && <p className="px-1 text-xs text-orange-300" role="status">You can post to up to {SHARE_MAX_ACCOUNTS} accounts at a time.</p>}
      {err && <ShareErrorNote code={err} onDismiss={() => setErr('')} />}
      {!none && !allStale && ready.length > 0 && stale.length === 0 && conns.length < SHARE_MAX_ACCOUNTS && <p className="px-1 text-center text-[11px] text-gray-500">Need another account? Connect it from Profile → Connected accounts.</p>}
      <WhatsAppRow items={items} />
    </div>
  )
}

// ---- step 2: preview + caption ----------------------------------------------------------------------------------
function PreviewStep({ items, accounts, conns, status, edited, setEdited, preview, previewError, busy, error, setError, onRetry, onRepeat, badId }) {
  const platforms = [...new Set(accounts.map(a => platformKey(a.platform)))]
  const [tab, setTab] = useState(platforms[0] || 'instagram')
  const cur = platforms.includes(tab) ? tab : platforms[0]
  const dflt = preview?.default_caption ?? ''
  const value = edited ?? dflt
  const issue = captionIssue(value, platforms) || (edited == null ? preview?.caption_issue : null)
  const acct = accounts.find(a => platformKey(a.platform) === cur)
  const acctName = acct ? (cur === 'instagram' ? acct.username : (acct.display_name || acct.username)) : ''
  const view = items
  return (
    <div className="space-y-5" data-testid="share-preview">
      {status?.dry_run && <p className="rounded-control border border-primary/30 bg-primary/10 p-3 text-[13px] leading-snug text-gray-200" data-testid="dry-run-note"><span className="font-semibold text-primary">Test mode.</span> Nothing is sent to Instagram or Facebook.</p>}
      {error && (
        <ShareErrorNote code={error} maxPerDay={status?.max_per_day} onDismiss={() => setError('')} onRetry={onRetry} onRepeat={onRepeat}>
          {badId && items.find(i => itemKey(i) === badId) && (
            <button type="button" onClick={() => { shareSelection.remove(items.find(i => itemKey(i) === badId)); setError('') }} className="mt-2.5 min-h-[40px] rounded-control bg-raised px-4 text-sm font-semibold" data-testid="remove-bad">Take “{items.find(i => itemKey(i) === badId).title || 'this flyer'}” off this share</button>
          )}
        </ShareErrorNote>
      )}
      <div className="grid gap-5 md:grid-cols-[19.5rem_minmax(0,1fr)] md:gap-7">
        <section aria-label="Preview" className="space-y-3">
          {platforms.length > 1 && (
            <div className="flex gap-1 rounded-full bg-black/35 p-1" role="tablist" aria-label="Preview as">
              {platforms.map(p => { const Icon = PLATFORM_ICON[p]; return (
                <button key={p} type="button" role="tab" aria-selected={cur === p} onClick={() => setTab(p)} data-testid={`ptab-${p}`}
                  className={`flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold ${cur === p ? 'bg-primary text-primary-foreground' : 'text-gray-300'}`}><Icon width="15" height="15" />{sharePlatformName(p)}</button>
              ) })}
            </div>
          )}
          <p className="px-1 text-center text-xs text-gray-400" data-testid="kind-line">
            {cur === 'instagram' ? `${kindLabel(postKind(view.length, 'instagram'), view.length)}. Padded to 4:5, never cropped.` : `${kindLabel(postKind(view.length, 'facebook_page'), view.length)}. Photos as they are.`}
          </p>
          {cur === 'instagram' ? <InstagramPost items={view} account={acctName} caption={value} /> : <FacebookPost items={view} account={acctName} caption={value} />}
          <p className="px-2 text-center text-[11px] text-gray-500">A close look, not exact. {cur === 'instagram' ? 'Instagram' : 'Facebook'} may lay it out a little differently.</p>
        </section>
        <div className="space-y-5">
          <OrderStrip items={items} flag={badId} disabled={busy} onMove={(a, b) => shareSelection.move(a, b)} onRemove={(it) => shareSelection.remove(it)} />
          {previewError ? <ShareErrorNote code={previewError} onRetry={onRetry} /> : preview === null ? <div className="h-44 animate-pulse rounded-control bg-black/30" role="status" aria-label="Loading caption" /> : (
            <CaptionBox value={value} onChange={setEdited} dflt={dflt} platforms={platforms} issue={issue} disabled={busy} />
          )}
        </div>
      </div>
      <WhatsAppRow items={items} />
    </div>
  )
}

// ---- step 3: posting ----------------------------------------------------------------------------------------------
function PostingStep({ accounts, count, slow }) {
  return (
    <div className="space-y-4" data-testid="share-posting" role="status" aria-live="polite">
      <div className="flex flex-col items-center py-2 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"><Spinner className="!h-6 !w-6" /></span>
        <h3 className="mt-3 font-display text-lg font-bold">Posting…</h3>
        <p className="mt-1 max-w-xs text-sm text-gray-300">{pt("This can take up to a minute. Keep this open. We never post twice if you tap again.")}</p>
      </div>
      <ul className="overflow-hidden rounded-card border border-white/10 bg-black/25">
        {accounts.map(a => { const Icon = PLATFORM_ICON[platformKey(a.platform)]; return (
          <li key={a.id} className="flex items-center gap-3 border-t border-white/10 px-3.5 py-3 first:border-t-0">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="20" height="20" /></span>
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{accountLabel(a)}</span><span className="block text-xs text-gray-400">{kindLabel(postKind(count, a.platform), count)}</span></span>
            <Spinner className="text-gray-400" />
          </li>
        ) })}
      </ul>
      {slow && <p className="px-1 text-center text-xs text-gray-400">Still working. Instagram can take a little while to process the images.</p>}
    </div>
  )
}

// ---- step 4: result -----------------------------------------------------------------------------------------------
function ResultStep({ posts, dry, accounts, count, retrying, blocked = {}, onRetry, onRetryAll, onDone, onHistory, canCreate, onReload }) {
  const s = summarizePosts(posts)
  const failedRetryable = retryIds(posts).length
  return (
    <div className="space-y-4" data-testid="share-result" data-state={s.state}>
      <div className="flex flex-col items-center py-2 text-center">
        <span className={`flex h-14 w-14 items-center justify-center rounded-full border ${s.state === 'all' ? 'border-primary/50 bg-primary/15 text-primary' : s.state === 'none' ? 'border-red-400/40 bg-red-500/10 text-red-300' : 'border-orange-400/45 bg-orange-500/10 text-orange-300'}`}>
          {s.state === 'all' ? <CheckIcon width="26" height="26" /> : <span className="text-2xl font-bold" aria-hidden="true">!</span>}
        </span>
        <h3 className="mt-3 font-display text-lg font-bold" data-testid="result-title">{resultTitle(s, dry)}</h3>
        <p className="mt-1 max-w-xs text-sm text-gray-300">{dry ? 'Test mode: every check ran, but nothing was sent to Instagram or Facebook.' : s.state === 'all' ? 'It’s live. Open it to see it.' : s.state === 'none' ? 'Nothing went out, so there’s nothing to undo. You can try again.' : 'The ones that went out are live. You can retry the rest without posting those twice.'}</p>
      </div>
      <ul className="overflow-hidden rounded-card border border-white/10 bg-black/25">
        {posts.map(p => {
          const Icon = PLATFORM_ICON[platformKey(p.platform)]; const a = accounts.find(x => x.id === p.connection_id); const next = p.status === 'failed' ? postRetry(p.error_code) : ''
          const busy = retrying.includes(p.connection_id)
          return (
            <li key={p.id || p.connection_id} className="border-t border-white/10 px-3.5 py-3 first:border-t-0" data-testid="share-post" data-status={p.status} data-code={p.error_code || ''}>
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Icon width="20" height="20" /></span>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{p.platform === 'instagram' ? `@${String(p.username || '').replace(/^@/, '')}` : p.username}</span><span className="block text-xs text-gray-400">{kindLabel(p.kind || postKind(count, p.platform), count)}</span></span>
                {busy ? <Pill tone="mute">Retrying</Pill> : p.status === 'posted' ? <Pill tone="ok">{dry ? 'Test only' : 'Posted'}</Pill> : p.status === 'unknown' ? <Pill tone="warn">Check account</Pill> : <Pill tone="bad">Not posted</Pill>}
              </div>
              {p.status === 'posted' && p.permalink && (
                <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="mt-3 flex min-h-[48px] items-center justify-center gap-2 rounded-control bg-raised text-sm font-semibold" data-testid="open-post">
                  Open on {sharePlatformName(p.platform)} <ExternalIcon width="14" height="14" />
                </a>
              )}
              {p.status === 'posted' && !p.permalink && !dry && <p className="mt-2 text-xs text-gray-400">Posted. {sharePlatformName(p.platform)} didn’t give us a link, so open the app to see it.</p>}
              {p.status === 'unknown' && (
                <div className="mt-2.5 space-y-2.5" data-testid="unknown-note">
                  <p className="text-[13px] leading-snug text-orange-200">{UNKNOWN_COPY}</p>
                  {!blocked[p.connection_id] && <button type="button" onClick={() => onRetry([p.connection_id], { allowRepeat: true })} disabled={busy} className="min-h-[44px] rounded-control bg-raised px-5 text-sm font-semibold disabled:opacity-60" data-testid="post-anyway-unknown">{busy ? 'Posting…' : 'I checked, post it anyway'}</button>}
                </div>
              )}
              {blocked[p.connection_id] && (
                <div className="mt-2.5 space-y-2.5 rounded-control border border-orange-400/35 bg-orange-500/10 p-3" data-testid="retry-blocked">
                  <p className="text-[13px] leading-snug text-orange-100">This account already got this set. Check the account first; it may have posted even though we lost track.</p>
                  <button type="button" onClick={() => onRetry([p.connection_id], { allowRepeat: true })} disabled={busy} className="min-h-[44px] rounded-control bg-raised px-5 text-sm font-semibold disabled:opacity-60" data-testid="post-anyway-retry">Post it again anyway</button>
                </div>
              )}
              {p.status === 'failed' && (
                <div className="mt-2.5 space-y-2.5">
                  <p className="text-[13px] leading-snug text-red-200" data-testid="post-error">{shareErrorText(p.error_code, { platform: p.platform, fallback: SHARE_COPY.meta_error })}</p>
                  {next === 'retry' && <button type="button" onClick={() => onRetry([p.connection_id])} disabled={busy} className="min-h-[44px] rounded-control bg-raised px-5 text-sm font-semibold disabled:opacity-60" data-testid="retry-one">{busy ? 'Retrying…' : 'Retry'}</button>}
                  {next === 'reconnect' && canCreate && <ShareConnectButton onDone={onReload} />}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {failedRetryable > 1 && <button type="button" onClick={onRetryAll} disabled={retrying.length > 0} className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="retry-all"><RefreshIcon width="16" height="16" /> Retry the {failedRetryable} that didn’t post</button>}
      <button type="button" onClick={onHistory} className="flex min-h-[44px] w-full items-center justify-center gap-1 text-sm font-medium text-primary" data-testid="see-shares">See all your shares <ChevronRightIcon width="16" height="16" /></button>
    </div>
  )
}

// ---- the sheet -------------------------------------------------------------------------------------------------
export default function ShareSheet() {
  if (!SHARE_OUT_UI_ENABLED) return null // share-out hidden until Meta App Review
  return <ShareSheetInner />
}

function ShareSheetInner() {
  const sel = useShareSelection()
  const auth = useAuth()
  const nav = useNavigate()
  const status = useShareStatus(!!auth.user && sel.open)
  const { conns, reload } = useShareConnections(!!auth.user && sel.open && !!status?.enabled)
  const [step, setStep] = useState('accounts') // accounts | preview | posting | result
  const [picked, setPicked] = useState([])
  const [edited, setEdited] = useState(null)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState('')
  const [error, setError] = useState('')
  const [posts, setPosts] = useState([])
  const [dry, setDry] = useState(false)
  const [retrying, setRetrying] = useState([])
  const [slow, setSlow] = useState(false)
  const [badId, setBadId] = useState('')
  const [blocked, setBlocked] = useState({}) // retry of a failed account refused with duplicate_share (an unknown earlier post blocks)
  const key = useRef(null)
  const started = useRef(false)
  const items = sel.items
  const itemsSig = items.map(itemKey).join('|')
  const accounts = useMemo(() => (conns || []).filter(c => picked.includes(c.id)), [conns, picked])

  // opening: reset, then default the account ticks once the connections load (and skip step 1 for a single ready account)
  useEffect(() => { if (sel.open) { setStep('accounts'); setEdited(null); setPreview(null); setPreviewError(''); setError(''); setPosts([]); setRetrying([]); setBadId(''); key.current = null; started.current = false } }, [sel.open])
  useEffect(() => {
    if (!sel.open || !conns || started.current) return
    started.current = true
    setPicked(defaultAccountIds(conns))
    if (conns.length === 1 && accountState(conns[0]) === 'ready') setStep('preview')
  }, [sel.open, conns])
  useEffect(() => { if (sel.open && items.length === 0) shareSelection.close() }, [sel.open, items.length])
  useEffect(() => { if (!sel.open) { shareSelection.setReturnError(''); shareSelection.setReturnConnected(0) } }, [sel.open])
  useEffect(() => { if (!sel.open) return undefined; const k = (e) => { if (e.key === 'Escape' && step !== 'posting') shareSelection.close() }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [sel.open, step])
  useEffect(() => { if (step !== 'posting') { setSlow(false); return undefined } const t = setTimeout(() => setSlow(true), 12000); return () => clearTimeout(t) }, [step])

  // the default caption (and the server's checks) for what is picked, whenever the picks or accounts change
  const loadPreview = useCallback(async () => {
    setPreviewError('')
    try { setPreview(await sharePreview({ items: items.map(itemRequest), connectionIds: picked, caption: null })) }
    catch (e) { setPreviewError(shareErrorCode(e) || 'network') }
  }, [itemsSig, picked.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (sel.open && step === 'preview' && items.length) loadPreview() }, [sel.open, step, loadPreview]) // eslint-disable-line react-hooks/exhaustive-deps

  const caption = edited ?? preview?.default_caption ?? ''
  const platforms = [...new Set(accounts.map(a => platformKey(a.platform)))]
  const issue = captionIssue(caption, platforms)
  const canPost = step === 'preview' && !!preview && !issue && accounts.length > 0 && items.length > 0

  async function send(ids, { allowRepeat = false, merge = false, freshKey = false } = {}) {
    // one key per tap; reused only to retry the SAME tap after a network error. A retry of just the failed accounts is a new
    // request, so it always gets a NEW key (freshKey): the failed rows don't block, and posted accounts aren't re-sent.
    if (freshKey || !key.current) key.current = newIdempotencyKey()
    setError(''); setBadId('')
    if (merge) setRetrying(ids); else setStep('posting')
    if (allowRepeat) setBlocked(b => { const n = { ...b }; ids.forEach(i => delete n[i]); return n })
    try {
      const r = await shareNow({ items: items.map(itemRequest), connectionIds: ids, caption: edited, idempotencyKey: key.current, allowRepeat })
      key.current = null
      setDry(!!r.dry_run)
      setPosts(prev => (merge ? prev.map(p => r.posts.find(n => n.connection_id === p.connection_id) || p) : r.posts))
      setStep('result')
      if (r.posts.some(p => p.status === 'posted') && !r.dry_run) reload()
    } catch (e) {
      const c = shareErrorCode(e) || 'error'
      if (c !== 'network') key.current = null
      setError(c); const off = shareOffendingItem(e); setBadId(off ? itemKey(off) : '')
      if (!merge) setStep('preview')
      else if (c === 'duplicate_share') setBlocked(b => ({ ...b, ...Object.fromEntries(ids.map(i => [i, true])) }))
      else showToast({ text: shareErrorText(c, { maxPerDay: status?.max_per_day }), ms: 4500 })
    } finally { setRetrying([]) }
  }

  function done() { shareSelection.close(); if (posts.some(p => p.status === 'posted')) { shareSelection.clear() } }
  if (!sel.open || !auth.user || !status?.enabled) return null

  const wide = step === 'preview'
  const title = step === 'accounts' ? 'Post to' : step === 'preview' ? 'Preview' : step === 'posting' ? 'Sharing' : 'Result'
  const back = step === 'preview' && conns && !(conns.length === 1)
  const n = accounts.length
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 md:items-center md:p-6" role="dialog" aria-modal="true" aria-label="Share to Instagram and Facebook" data-testid="share-sheet" onClick={() => { if (step !== 'posting') shareSelection.close() }}>
      <div className={`cal-sheet flex max-h-[94dvh] w-full animate-sheet-in flex-col md:max-h-[88vh] md:rounded-card md:border-b ${wide ? 'md:max-w-4xl' : 'md:max-w-lg'}`} onClick={e => e.stopPropagation()}>
        <div className="mx-auto mb-1 mt-2 h-1 w-10 shrink-0 rounded-full bg-white/20 md:hidden" />
        <div className="flex shrink-0 items-center gap-1 px-2 pb-1 pt-1">
          {back ? <button type="button" onClick={() => setStep('accounts')} className="flex h-11 items-center gap-1 px-2.5 text-sm text-gray-300" data-testid="share-back"><ChevronRightIcon width="16" height="16" className="rotate-180" /> Accounts</button> : <span className="w-2" />}
          <h2 className="min-w-0 flex-1 text-center font-display text-[17px] font-bold">{title}</h2>
          {step !== 'posting' ? <button type="button" onClick={() => shareSelection.close()} aria-label="Close" className="flex h-11 w-11 items-center justify-center text-gray-300" data-testid="share-close"><CloseIcon width="18" height="18" /></button> : <span className="w-11" />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-2">
          {sel.returnConnected > 0 && !sel.returnError && step === 'accounts' && (
            <div className="mb-3 flex items-center gap-2.5 rounded-control border border-emerald-400/30 bg-emerald-500/10 p-3.5 text-sm text-emerald-100" role="status" data-testid="share-return-connected">
              <p className="min-w-0 flex-1">{sel.returnConnected === 1 ? 'Connected 1 account.' : `Connected ${sel.returnConnected} accounts.`} Back to your share.</p>
              <button type="button" onClick={() => shareSelection.setReturnConnected(0)} aria-label="Dismiss" className="text-xs font-medium text-primary">Dismiss</button>
            </div>
          )}
          {sel.returnError && step === 'accounts' && (
            <div className="mb-3 rounded-control border border-red-400/30 bg-red-500/10 p-3.5 text-sm text-red-100" role="alert" data-testid="share-return-error" data-code={sel.returnError}>
              <p>{importErrorText(sel.returnError, 'Facebook didn’t finish connecting. Try again.')}</p>
              <button type="button" onClick={() => shareSelection.setReturnError('')} className="mt-1.5 text-xs font-medium text-primary">Dismiss</button>
            </div>
          )}
          {conns === null && step === 'accounts' ? <div className="space-y-3" role="status" aria-label="Loading accounts"><div className="h-12 animate-pulse rounded-control bg-black/30" /><div className="h-40 animate-pulse rounded-card bg-black/30" /></div>
            : step === 'accounts' ? <AccountsStep conns={conns || []} picked={picked} setPicked={setPicked} canCreate={auth.canCreate} reload={reload} items={items} onAddMore={() => { shareSelection.close(); shareSelection.start(); nav('/me/events') }} />
            : step === 'preview' ? <PreviewStep items={items} accounts={accounts} conns={conns || []} status={status} edited={edited} setEdited={setEdited} preview={preview} previewError={previewError} busy={false} error={error} setError={setError} badId={badId}
                onRetry={() => (error ? send(picked) : loadPreview())} onRepeat={() => send(picked, { allowRepeat: true })} />
            : step === 'posting' ? <PostingStep accounts={accounts} count={items.length} slow={slow} />
            : <ResultStep posts={posts} dry={dry} accounts={conns || []} count={items.length} retrying={retrying} blocked={blocked} canCreate={auth.canCreate} onReload={reload}
                onRetry={(ids, o) => send(ids, { merge: true, freshKey: true, ...(o || {}) })} onRetryAll={() => send(retryIds(posts), { merge: true, freshKey: true })} onDone={done} onHistory={() => { done(); nav('/shares') }} />}
        </div>
        <div className="shrink-0 border-t border-white/10 px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3" data-testid="share-footer">
          {step === 'accounts' && (
            <>
              <button type="button" onClick={() => setStep('preview')} disabled={n === 0} className="ticket-sheet-get !mt-0 !min-h-[52px] !text-base disabled:opacity-40" data-testid="share-next">{n === 0 ? ((conns || []).length && !readyAccounts(conns).length ? 'Reconnect to continue' : 'Pick an account') : `Next · ${n} account${n === 1 ? '' : 's'}`}</button>
            </>
          )}
          {step === 'preview' && (
            <>
              <button type="button" onClick={() => send(picked)} disabled={!canPost} className="ticket-sheet-get !mt-0 !min-h-[52px] !text-base disabled:opacity-40" data-testid="share-post-btn">
                {platforms.length === 1 ? <>{platforms[0] === 'instagram' ? <InstagramIcon width="20" height="20" /> : <FacebookIcon width="20" height="20" />}&nbsp;</> : null}Post to {n} account{n === 1 ? '' : 's'}
              </button>
              <p className="mt-2 text-center text-[11px] text-gray-400">{preview ? `${preview.used_24h} of ${preview.max_per_day ?? SHARE_DEFAULT_PER_DAY} posts used in the last 24 hours. Each account is one post.` : 'Checking…'}</p>
            </>
          )}
          {step === 'posting' && <button type="button" disabled className="ticket-sheet-get !mt-0 !min-h-[52px] !text-base opacity-60" data-testid="share-posting-btn"><Spinner /> &nbsp;Posting…</button>}
          {step === 'result' && <button type="button" onClick={done} className="ticket-sheet-get !mt-0 !min-h-[52px] !text-base" data-testid="share-done">Done</button>}
        </div>
      </div>
    </div>
  )
}
