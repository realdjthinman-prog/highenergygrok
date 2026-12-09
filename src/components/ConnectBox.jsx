import { useState } from 'react'
import { Link } from 'react-router-dom'
import { startConnect } from '../lib/socialImportApi'
import { importErrorCode, importErrorText, terseErrorText, errorNext } from '../lib/socialImport'
import { showToast } from '../lib/toast'
import { InstagramIcon, FacebookIcon, ShareIcon, CloseIcon } from './Icons'

// The "who can connect" notice is shown BEFORE the button, on every screen that has one (Meta review + fewer dead ends).
export function BusinessOnlyNotice({ compact = false }) {
  return (
    <div className="flex gap-2.5 rounded-control border border-primary/30 bg-primary/10 p-3 text-[13px] leading-snug text-gray-200" data-testid="business-only-notice">
      <InstagramIcon width="18" height="18" className="mt-0.5 shrink-0 text-primary" />
      <p>
        <span className="font-semibold text-primary">Business or creator accounts only.</span>{' '}
        {compact ? 'Personal Instagram accounts can’t connect.'
          : 'Your Instagram has to be a Business or Creator account linked to a Facebook Page. Personal Instagram accounts can’t connect.'}
      </p>
    </div>
  )
}

// Connect / Reconnect. POST /api/social-import/connect (same origin, so the CSRF cookie sticks), then Meta's dialog.
export function ConnectButton({ label = 'Connect Facebook & Instagram', reconnect = false, className = '', onError }) {
  const [busy, setBusy] = useState(false)
  async function go() {
    setBusy(true); onError?.('')
    try {
      const r = await startConnect('facebook')
      if (r?.mock) showToast({ text: 'Preview: this opens Facebook’s permission dialog, then returns to Import.', ms: 3500 })
      else return // the page is leaving for Meta; keep the spinner
    } catch (e) { onError?.(importErrorCode(e) || 'error') }
    setBusy(false)
  }
  const style = className || (reconnect
    ? 'touch min-h-[44px] rounded-control bg-brand px-5 text-sm font-bold text-brand-fg'
    : 'ticket-sheet-get !mt-0 !min-h-[52px] !text-base')
  return (
    <button type="button" onClick={go} disabled={busy} data-testid={reconnect ? 'reconnect' : 'connect'} className={`${style} gap-2 disabled:opacity-60`}>
      {busy ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" /> : (!reconnect && <><FacebookIcon width="20" height="20" /><InstagramIcon width="20" height="20" /></>)}
      {busy ? 'Opening Facebook…' : label}
    </button>
  )
}

/** A friendly, code-specific message with the one next step that fits. */
// terse: one short line and an X (Profile screen); the default is the full friendly sentence.
export function ImportErrorNote({ code, onDismiss, terse = false }) {
  if (!code) return null
  const next = errorNext(code)
  if (terse) {
    return (
      <div className="flex items-center gap-2 rounded-control border border-red-400/30 bg-red-500/10 py-1.5 pl-3 pr-1 text-sm text-red-200" role="alert" data-testid="import-error" data-code={code}>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-red-400" aria-hidden="true" />
        <p className="min-w-0 flex-1">{terseErrorText(code)}</p>
        {next === 'request' && <Link to="/create" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-primary ring-1 ring-primary/40">Request</Link>}
        {next === 'retry' && <ConnectButton reconnect label="Retry" className="shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold text-primary ring-1 ring-primary/40" />}
        {onDismiss && <button type="button" onClick={onDismiss} className="flex h-9 w-9 shrink-0 items-center justify-center text-white/50" aria-label="Dismiss"><CloseIcon width="16" height="16" /></button>}
      </div>
    )
  }
  return (
    <div className="rounded-control border border-red-400/30 bg-red-500/10 p-3.5 text-sm" role="alert" data-testid="import-error" data-code={code}>
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-red-200">{importErrorText(code)}</p>
        {onDismiss && <button type="button" onClick={onDismiss} className="-m-2 shrink-0 p-2 text-xs text-gray-400" aria-label="Dismiss">Dismiss</button>}
      </div>
      {next === 'request' && <Link to="/create" className="mt-2.5 inline-flex min-h-[40px] items-center rounded-control px-3.5 text-sm font-semibold text-primary ring-1 ring-primary/40">Request access</Link>}
      {next === 'upload' && <Link to="/create" className="mt-2.5 inline-flex min-h-[40px] items-center gap-2 rounded-control px-3.5 text-sm font-semibold text-primary ring-1 ring-primary/40"><ShareIcon width="16" height="16" /> Upload the flyer instead</Link>}
      {next === 'retry' && <div className="mt-2.5"><ConnectButton label="Try again" className="touch min-h-[40px] rounded-control bg-raised px-4 text-sm font-semibold" /></div>}
    </div>
  )
}
