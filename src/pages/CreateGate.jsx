import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { requestRole, cancelRoleRequest, isMockMode } from '../lib/rolesApi'
import { ROLE_LABEL, NOTE_MAX, gateView, normalizeIgHandle, validateRequest, roleErrorText, igUrl, when } from '../lib/roles'
import SignInPanel from '../components/SignInPanel'
import CreateEvent from './CreateEvent'
import { ZapIcon, CheckIcon } from '../components/Icons'
import { blockedNotice, approvalNote } from '../lib/moderation'
import ContentFlagSheet from '../components/ContentFlagSheet'
import ApprovalCard from '../components/ApprovalCard'
import { PauseCircleIcon, RulesCheckbox } from '../components/FlagSheet'
import { acceptRules, myStanding, isMissing } from '../lib/contentFlagsApi'
import { sheetCopy } from '../lib/contentFlags'
import { isVerifiedDjOnly } from '../lib/djFlyers'

// my_content_standing (content flags): null until loaded, or when the SQL is not live yet (then nothing changes here).
function useStanding(userId) {
  const [st, setSt] = useState(null)
  useEffect(() => {
    if (!userId) return undefined
    let live = true
    myStanding().then(r => { if (live) setSt(r || null) }, () => { if (live) setSt(null) }) // not live yet / offline: no gate
    return () => { live = false }
  }, [userId])
  return [st, setSt]
}

// /create: signed out -> sign in; admins and approved promoters / venues -> the create flow; everyone else -> request
// access (request_role), then a pending state (cancel_role_request); a denied latest request gets a gentle note and the
// form again. The database enforces all of this too (events insert trigger, storage policy, analyse-flyer, media-upload).
export default function CreateGate() {
  const auth = useAuth()
  const loc = useLocation()
  if (!auth.ready) return <p className="page-content mx-auto p-6 text-sm text-gray-400" role="status">Checking sign-in…</p>
  if (!auth.user) return <div className="page-content mx-auto"><SignInPanel next={loc.pathname + loc.search} title="Sign in to post events" /></div>
  // A restricted or banned account sees why instead of the post flow (the database refuses its writes too).
  const blocked = blockedNotice(auth.account)
  if (blocked && !auth.isAdmin) return <BlockedScreen notice={blocked} />
  if (!auth.accessReady) return <p className="page-content mx-auto p-6 text-sm text-gray-400" role="status">Checking your access…</p>
  if (auth.accessError) return <GateError code={auth.accessError} onRetry={auth.refreshAccess} />
  // Before the roles migration is live my_access is missing (access null): keep the old rule, admins only.
  const view = auth.access ? gateView({ user: auth.user, access: auth.access }) : (auth.isAdmin ? 'create' : 'request')
  return <GateView view={view} auth={auth} loc={loc} />
}

// Content flags: a paused account sees why (not the request form); the first upload asks for the content rules once.
function GateView({ view, auth, loc }) {
  const [standing, setStanding] = useStanding(auth.user?.id)
  const nav = useNavigate()
  if (standing?.suspended && !auth.isAdmin) return <SuspendedScreen />
  if (view === 'create') {
    const needRules = !!standing && !standing.rules_accepted_at && !auth.isAdmin
    const note = approvalNote(auth.account, auth.isAdmin)   // abuse protection: a new account's first events wait for approval
    return (
      <>
        <ApprovalCard className="mx-auto mb-3 max-w-xl" />
        {note && <p className="mx-auto mb-3 max-w-xl rounded-control bg-brand/10 p-3 text-sm text-brand" role="note" data-testid="approval-note">{note}</p>}
        {/* "Add another" on the success screen navigates here with state.fresh: a new key = a brand-new, empty Create. */}
        <CreateEvent key={`${new URLSearchParams(loc.search).get('import') || 'upload'}:${loc.state?.fresh || ''}`} />
        {needRules && <div className="fixed inset-0 z-40 bg-black/50" aria-hidden="true" />}
        <ContentFlagSheet sheet={needRules ? { kind: 'rules' } : null} onClose={() => nav('/')}
          onAccept={async () => { const r = await acceptRules(); setStanding(r || { ...standing, rules_accepted_at: new Date().toISOString() }) }} />
      </>
    )
  }
  return (
    <>
      {isVerifiedDjOnly(auth) && (
        <div className="mx-auto mb-5 max-w-md rounded-control border border-brand/40 bg-brand/10 p-4 space-y-2.5" data-testid="dj-flyer-cta">
          <p className="font-display text-base font-bold text-foreground">Booked on an event? Share your flyer</p>
          <p className="text-xs text-gray-300">
            As a verified DJ, you can submit single flyers or bulk-upload past events (up to 20 at once) to link them to your DJ page.
          </p>
          <Link to="/dj/flyers" className="inline-flex min-h-[44px] w-full items-center justify-center rounded-control bg-brand px-4 text-sm font-bold text-brand-fg">
            Share DJ flyers &amp; past events
          </Link>
        </div>
      )}
      <AccessScreen view={view} access={auth.access} refresh={auth.refreshAccess} check={auth.checkAccess} />
    </>
  )
}

function BlockedScreen({ notice }) {
  return (
    <div className="mx-auto max-w-md space-y-5" data-testid="gate-blocked">
      <Hero title={notice.title}>{notice.body}</Hero>
      <Link to="/" className="flex min-h-[48px] items-center justify-center rounded-control bg-brand font-bold text-brand-fg">Back to events</Link>
    </div>
  )
}

function SuspendedScreen() {
  const c = sheetCopy('suspended')
  return (
    <div className="mx-auto max-w-md space-y-5 pt-4 text-center" data-testid="gate-suspended">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"><PauseCircleIcon width="28" height="28" /></span>
      <h1 className="font-display text-2xl font-bold tracking-tight">{c.text}</h1>
      <p className="text-sm text-gray-400">{c.note}</p>
      <Link to="/" className="mx-auto flex min-h-[48px] max-w-xs items-center justify-center rounded-control bg-brand font-bold text-brand-fg">Back to events</Link>
    </div>
  )
}

function GateError({ code, onRetry }) {
  return (
    <div className="page-content mx-auto card p-5 text-sm" role="alert">
      <p className="font-medium text-foreground">{roleErrorText(code)}</p>
      <button type="button" onClick={onRetry} className="mt-4 min-h-[44px] w-full rounded-control bg-raised font-semibold">Try again</button>
    </div>
  )
}

export function Hero({ title, children }) {
  return (
    <div className="flex flex-col items-center px-2 pt-2 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full border border-primary/40 bg-primary/10 text-primary"><ZapIcon width="26" height="26" /></span>
      <h1 className="mt-3 font-display text-2xl font-bold tracking-tight">{title}</h1>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-gray-400">{children}</p>
    </div>
  )
}

function AccessScreen({ view, access, refresh, check }) {
  const pending = access?.pending_request || access?.pending_requests?.[0] || null
  const denied = view === 'denied' ? access?.latest_request : null
  return (
    <div className="mx-auto max-w-md space-y-5" data-testid={`gate-${view}`}>
      {view === 'pending' ? (
        <>
          <Hero title="Request sent">We’re reviewing it. Once you’re approved, posting unlocks right here.</Hero>
          <PendingCard req={pending} refresh={refresh} check={check} />
        </>
      ) : (
        <>
          <Hero title="Post your events on High Energy">Posting is open to verified promoters and venues. Tell us who you are and an admin will take a look.</Hero>
          {denied && (
            <div className="card border-white/10 p-4 text-sm" data-testid="gate-denied-note">
              <p className="font-medium text-foreground">Your last request wasn’t approved</p>
              <p className="mt-1 text-gray-400">{denied.review_note || 'That can happen when we can’t match the account to the events. You’re welcome to try again with more detail.'}</p>
            </div>
          )}
          <RequestForm initialRole={denied?.role} initialIg={denied?.ig_handle} again={!!denied} refresh={refresh} />
        </>
      )}
      {isMockMode() && <p className="text-center text-[11px] text-gray-500">Preview data. Nothing is sent.</p>}
    </div>
  )
}

const ROLE_HINT = { promoter: 'You throw parties or run a series', venue: 'You run or book a venue' }

function RequestForm({ initialRole, initialIg, again, refresh }) {
  const [role, setRole] = useState(initialRole || '')
  const [ig, setIg] = useState(initialIg ? `@${initialIg}` : '')
  const [note, setNote] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [agree, setAgree] = useState(false)
  const igOk = !!normalizeIgHandle(ig)
  const showIgHint = touched && ig.trim() && !igOk

  async function submit(e) {
    e.preventDefault()
    setTouched(true)
    const bad = validateRequest({ role, ig, note })
    if (bad) return setError(roleErrorText(bad))
    if (!agree) return setError('Agree to the content rules first.')
    setBusy(true); setError('')
    // the agreement is stored on the account (accept_content_rules); before that SQL is live, the request still goes through
    try { await acceptRules().catch(e => { if (!isMissing(e)) throw e }); await requestRole(role, ig.trim(), note.trim()); await refresh() }
    catch (err) { setError(roleErrorText(err)); if (/request_pending|already_has_role/.test(err?.code || '')) refresh() }
    finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate data-testid="request-form">
      <fieldset>
        <legend className="mb-2 px-1 text-sm font-semibold">I’m a</legend>
        <div className="grid grid-cols-2 gap-2" role="radiogroup">
          {['promoter', 'venue'].map(r => {
            const on = role === r
            return (
              <button key={r} type="button" role="radio" aria-checked={on} onClick={() => { setRole(r); setError('') }}
                className={`relative min-h-[76px] rounded-card border px-3.5 py-3 text-left transition-colors press ${on ? 'border-primary/70 bg-primary/10' : 'border-white/10 bg-surface'}`}>
                <span className={`block font-display text-base font-bold ${on ? 'text-primary' : 'text-foreground'}`}>{ROLE_LABEL[r]}</span>
                <span className="mt-0.5 block text-[12px] leading-snug text-gray-400">{ROLE_HINT[r]}</span>
                {on && <span className="absolute right-2.5 top-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground"><CheckIcon width="12" height="12" /></span>}
              </button>
            )
          })}
        </div>
      </fieldset>

      <label className="block">
        <span className="mb-2 block px-1 text-sm font-semibold">Instagram</span>
        <input value={ig} onChange={e => { setIg(e.target.value); setError('') }} onBlur={() => setTouched(true)} inputMode="text" autoCapitalize="none" autoCorrect="off" spellCheck="false"
          placeholder="@yourname or instagram.com link" aria-invalid={showIgHint || undefined} aria-describedby="ig-hint"
          className={`min-h-[48px] w-full rounded-control bg-raised px-3.5 text-base outline-none ring-1 ${showIgHint ? 'ring-red-400/70' : 'ring-transparent focus:ring-primary/60'}`} />
        <span id="ig-hint" className={`mt-1.5 block px-1 text-[12px] ${showIgHint ? 'text-red-400' : 'text-gray-500'}`}>
          {showIgHint ? roleErrorText('bad_ig_handle') : igOk ? `We’ll check instagram.com/${normalizeIgHandle(ig)}` : 'The page you post your flyers on.'}
        </span>
      </label>

      <label className="block">
        <span className="mb-2 flex items-baseline justify-between px-1 text-sm font-semibold">Anything we should know? <span className="text-[11px] font-normal text-gray-500">Optional</span></span>
        <textarea value={note} onChange={e => setNote(e.target.value.slice(0, NOTE_MAX))} rows={3} placeholder="Your series, venue or crew, and where your events run."
          className="w-full resize-none rounded-control bg-raised px-3.5 py-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60" />
        {note.length > NOTE_MAX - 80 && <span className="block px-1 text-right text-[11px] text-gray-500">{note.length}/{NOTE_MAX}</span>}
      </label>

      {error && <p className="rounded-control bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300" role="alert">{error}</p>}

      <RulesCheckbox checked={agree} onChange={(v) => { setAgree(v); setError('') }} tone="plain" />

      <button type="submit" disabled={busy || !role || !ig.trim() || !agree} className="ticket-sheet-get !mt-1 !min-h-[52px] !text-base disabled:opacity-40">
        {busy ? 'Sending…' : again ? 'Request again' : 'Request access'}
      </button>
      <p className="px-2 text-center text-[11px] leading-relaxed text-gray-500">Only admins see your request. Once approved, your role shows as a verified mark.</p>
    </form>
  )
}

const POLL_MS = 60000   // while the "Request sent" screen is open: look for the decision once a minute

function PendingCard({ req, refresh, check }) {
  const [busy, setBusy] = useState(false)
  const [looking, setLooking] = useState(false)
  const [still, setStill] = useState(false)
  const [error, setError] = useState('')
  // A gentle poll (quiet: never shows an error). When approved, auth.access flips and /create becomes the create flow by itself.
  useEffect(() => {
    if (!req || !check) return undefined
    const t = setInterval(() => { if (typeof document === 'undefined' || document.visibilityState !== 'hidden') check() }, POLL_MS)
    return () => clearInterval(t)
  }, [req?.id, check]) // eslint-disable-line react-hooks/exhaustive-deps
  async function lookNow() {
    setLooking(true); setStill(false)
    const a = await (check || refresh)()
    setLooking(false)
    if (!a || !a.can_create) setStill(true)
  }
  if (!req) return null
  async function cancel() {
    setBusy(true); setError('')
    try { await cancelRoleRequest(req.id); await refresh() }
    catch (err) { setError(roleErrorText(err)); refresh() }
    finally { setBusy(false) }
  }
  return (
    <div className="space-y-3" data-testid="pending-card">
      <div className="card p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="font-display text-lg font-bold">{ROLE_LABEL[req.role] || req.role}</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-1 text-[11px] font-semibold text-primary ring-1 ring-primary/35">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" /> Pending review
          </span>
        </div>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex justify-between gap-3"><dt className="text-gray-400">Instagram</dt><dd><a href={igUrl(req.ig_handle)} target="_blank" rel="noopener noreferrer" className="font-medium text-primary">@{req.ig_handle}</a></dd></div>
          <div className="flex justify-between gap-3"><dt className="text-gray-400">Sent</dt><dd className="text-foreground">{when(req.created_at)}</dd></div>
          {req.note && <div><dt className="text-gray-400">Note</dt><dd className="mt-0.5 whitespace-pre-line text-foreground/90">{req.note}</dd></div>}
        </dl>
      </div>
      {error && <p className="rounded-control bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300" role="alert">{error}</p>}
      <div>
        <button type="button" onClick={lookNow} disabled={looking} data-testid="check-status" className="min-h-[48px] w-full rounded-control bg-raised font-semibold ring-1 ring-primary/40 disabled:opacity-60">{looking ? 'Checking…' : 'Check status'}</button>
        {still && <p className="mt-2 text-center text-xs text-gray-400" role="status" data-testid="check-still">Still being reviewed. We look again every minute, and when you’re approved this page turns into the create screen.</p>}
      </div>
      <div className="flex gap-2">
        <Link to="/" className="flex min-h-[48px] flex-1 items-center justify-center rounded-control bg-brand font-bold text-brand-fg">Back to events</Link>
        <button type="button" onClick={cancel} disabled={busy} className="min-h-[48px] rounded-control bg-raised px-4 text-sm disabled:opacity-50">{busy ? 'Cancelling…' : 'Cancel request'}</button>
      </div>
    </div>
  )
}
