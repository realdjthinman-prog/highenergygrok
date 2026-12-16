// Profile, user profiles phase 2: sign-in methods, your venues, download my data, delete account. Shown only once the phase 2 SQL is live
// (usePhase2); until then the Profile page is exactly what it was.
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CheckIcon, DownloadIcon, TrashIcon, PencilIcon, FacebookIcon, MapPinIcon } from '../Icons'
import FloatSheet from '../FloatSheet'
import VenueEditSheet from './VenueEditSheet'
import { fieldCls } from './ProfileFields'
import { useSocialProviders } from '../../lib/useSocialProviders'
import { PROFILES_MOCK } from '../../lib/profileApi'
import { getIdentities, linkProvider, addPhoneStart, addPhoneVerify, myVenues, deleteCheck, releasePage, deleteAccount, downloadMyData } from '../../lib/accountApi'
import { signInMethods, linkErrorText, BLOCKER_TITLE, releasable, releaseKind, deleteConfirmed, DELETE_WORD, VENUE_COPY } from '../../lib/account'
import { profileErrorCode } from '../../lib/profile'
import { friendlyPhoneError, otpDigits, OTP_LENGTH } from '../../lib/phoneAuth'
import { formatTyping } from '../../lib/phoneNumber'
import { venuePath, djPath } from '../../lib/pageUrls'
import { formatShortDate } from '../../lib/eventTime'

function Row({ children, ...p }) {
  return <div className="flex items-center justify-between gap-3 border-t border-white/10 first:border-t-0 px-4 py-3 min-h-[56px]" {...p}>{children}</div>
}
const GoogleMark = () => <span aria-hidden="true" className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white text-[11px] font-black text-[#4285F4]">G</span>
const ICON = { google: GoogleMark, facebook: () => <FacebookIcon width="18" height="18" className="text-[#1877F2]" />, phone: () => <span aria-hidden="true" className="text-[15px]">📱</span>, email: () => <span aria-hidden="true" className="text-[15px]">✉️</span> }

// ---- sign-in methods ---------------------------------------------------------------------------------------------------------
export function SignInMethods({ user }) {
  const providers = useSocialProviders()
  const [ids, setIds] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')
  const [phoneOpen, setPhoneOpen] = useState(false)
  const [note, setNote] = useState('')
  const load = () => getIdentities().then(setIds, () => setIds(user?.identities || []))
  useEffect(() => { load() }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  // back from Google / Facebook: /profile?linked=google (or an error in the address)
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const linked = q.get('linked')
    if (linked) { setNote((linked === 'facebook' ? 'Facebook' : linked === 'google' ? 'Google' : 'It') + ' is now a way to sign in.'); load() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const external = useMemo(() => (PROFILES_MOCK ? null : Object.fromEntries(providers.map(p => [p.key, true]))), [providers])
  const methods = signInMethods(user, ids, external)
  const linkedCount = methods.filter(m => m.linked).length
  async function add(m) {
    setError(''); setNote('')
    if (m.kind === 'phone') { setPhoneOpen(true); return }
    setBusy(m.key)
    try { await linkProvider(m.key) } catch (e) { setError(linkErrorText(e)); setBusy('') }
  }
  return (
    <section className="card overflow-hidden" aria-label="Sign-in methods" data-testid="signin-methods">
      <div className="px-4 pt-4"><p className="font-semibold">Ways to sign in</p><p className="text-xs text-gray-400">Add another way into this same account. Your tickets stay together.</p></div>
      <div className="mt-2">
        {methods.filter(m => m.linked || m.available).map(m => {
          const I = ICON[m.key] || ICON.email
          return (
            <Row key={m.key} data-testid={'signin-' + m.key}>
              <span className="flex min-w-0 items-center gap-3"><I /><span className="min-w-0"><span className="block font-medium">{m.label}</span>{m.linked && m.detail && <span className="block truncate text-xs text-gray-400">{m.detail}</span>}</span></span>
              {m.linked
                ? <span className="flex shrink-0 items-center gap-1 text-sm text-primary"><CheckIcon width="14" height="14" /> Added</span>
                : <button type="button" onClick={() => add(m)} disabled={!!busy} className="touch shrink-0 rounded-control px-4 text-sm font-medium text-primary ring-1 ring-primary/40 disabled:opacity-60" data-testid={'link-' + m.key}>{busy === m.key ? 'Opening…' : 'Add'}</button>}
            </Row>
          )
        })}
      </div>
      {(error || note) && <p className={'px-4 pb-3 text-sm ' + (error ? 'text-red-400' : 'text-primary')} role={error ? 'alert' : 'status'}>{error || note}</p>}
      {linkedCount < 2 && !error && !note && <p className="px-4 pb-3 text-[12px] text-gray-500">Tip: add a second way in, so you never get locked out.</p>}
      {phoneOpen && <AddPhoneSheet onClose={() => setPhoneOpen(false)} onDone={() => { setPhoneOpen(false); setNote('Your phone is now a way to sign in.'); load() }} />}
    </section>
  )
}

function AddPhoneSheet({ onClose, onDone }) {
  const [step, setStep] = useState('enter')
  const [typed, setTyped] = useState('')
  const [e164, setE164] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(e) {
    e.preventDefault(); setBusy(true); setError('')
    try { setE164(await addPhoneStart(typed)); setStep('code') }
    catch (err) { setError(/already|exists|registered/i.test(String(err?.message)) || err?.code === 'phone_exists' ? linkErrorText({ code: 'phone_exists' }) : friendlyPhoneError(err, 'send')) }
    finally { setBusy(false) }
  }
  async function verify(e) {
    e.preventDefault(); setBusy(true); setError('')
    try { await addPhoneVerify(e164, code); onDone() } catch (err) { setError(friendlyPhoneError(err, 'verify')) } finally { setBusy(false) }
  }
  return (
    <FloatSheet label="Add your phone" onClose={onClose} testid="add-phone-sheet">
      <div className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">Add your phone</h2>
        {step === 'enter' ? (
          <form onSubmit={send} className="space-y-3">
            <p className="text-sm text-gray-400">We’ll text a 6-digit code to check it’s yours. After that you can sign in with this number.</p>
            <input value={typed} onChange={e => setTyped(formatTyping(e.target.value))} type="tel" inputMode="tel" autoComplete="tel" placeholder="(313) 555-0100" className={fieldCls} aria-label="Phone number" data-testid="add-phone-number" />
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Texting…' : 'Text me a code'}</button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-3">
            <p className="text-sm text-gray-400">Enter the code we texted to {typed}.</p>
            <input value={code} onChange={e => setCode(otpDigits(e.target.value))} inputMode="numeric" autoComplete="one-time-code" maxLength={OTP_LENGTH} className={fieldCls + ' tracking-[0.4em]'} aria-label="6-digit code" data-testid="add-phone-code" />
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            <button type="submit" disabled={busy || code.length !== OTP_LENGTH} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60">{busy ? 'Checking…' : 'Add phone'}</button>
            <button type="button" onClick={() => { setStep('enter'); setCode(''); setError('') }} className="w-full min-h-[40px] text-sm text-gray-400">Use a different number</button>
          </form>
        )}
      </div>
    </FloatSheet>
  )
}

// ---- your venues -------------------------------------------------------------------------------------------------------------
export function useMyVenues(enabled) {
  const [mine, setMine] = useState(null)
  const reload = () => myVenues().then(setMine, () => setMine(null))
  useEffect(() => { if (enabled) reload() }, [enabled]) // eslint-disable-line react-hooks/exhaustive-deps
  return [mine, reload]
}
export function YourVenues({ mine, onChanged }) {
  const [editing, setEditing] = useState(null)
  if (!mine?.venues?.length) return null
  return (
    <section className="card overflow-hidden" aria-label="Your venues" data-testid="your-venues">
      <p className="px-4 pt-4 font-semibold">Your venue pages</p>
      <div className="mt-2">
        {mine.venues.map(v => (
          <Row key={v.venue_id}>
            <Link to={venuePath(v.name)} className="flex min-w-0 items-center gap-3"><MapPinIcon width="18" height="18" className="shrink-0 text-brand" /><span className="min-w-0"><span className="block truncate font-medium">{v.name}</span><span className="block truncate text-xs text-gray-400">{[v.address, v.city].filter(Boolean).join(', ')} · {v.events} event{v.events === 1 ? '' : 's'}</span></span></Link>
            <button type="button" onClick={() => setEditing(v)} className="touch shrink-0 gap-1.5 rounded-control bg-raised px-4 text-sm" data-testid="venue-edit"><PencilIcon width="15" height="15" /> Edit</button>
          </Row>
        ))}
      </div>
      {editing && <VenueEditSheet venue={editing} onClose={() => setEditing(null)} onSaved={() => onChanged?.()} />}
    </section>
  )
}

// ---- download my data + delete account ----------------------------------------------------------------------------------------
export function AccountData({ user }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [deleting, setDeleting] = useState(false)
  async function download() {
    setBusy(true); setMsg('')
    try { await downloadMyData(user); setMsg('Downloaded. Check your downloads folder.') } catch { setMsg('Couldn’t make the file. Try again.') } finally { setBusy(false) }
  }
  return (
    <section className="card overflow-hidden" aria-label="Your data" data-testid="account-data">
      <Row>
        <div className="min-w-0"><p className="font-medium">Download my data</p><p className="text-xs text-gray-400">Profile, bookings, passes and roles, as a JSON file</p></div>
        <button type="button" onClick={download} disabled={busy} className="touch shrink-0 gap-1.5 rounded-control bg-raised px-4 text-sm disabled:opacity-60" data-testid="download-data"><DownloadIcon width="16" height="16" /> {busy ? 'Making…' : 'Download'}</button>
      </Row>
      {msg && <p className="px-4 pb-3 text-sm text-gray-300" role="status">{msg}</p>}
      <Row>
        <div className="min-w-0"><p className="font-medium text-red-300">Delete account</p><p className="text-xs text-gray-400">Removes your profile, picture and contact details</p></div>
        <button type="button" onClick={() => setDeleting(true)} className="touch shrink-0 gap-1.5 rounded-control px-4 text-sm font-medium text-red-300 ring-1 ring-red-400/40" data-testid="delete-account"><TrashIcon width="16" height="16" /> Delete</button>
      </Row>
      {deleting && <DeleteAccountSheet onClose={() => setDeleting(false)} />}
    </section>
  )
}

export function DeleteAccountSheet({ onClose }) {
  const nav = useNavigate()
  const [check, setCheck] = useState(null)
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => { deleteCheck().then(setCheck, e => setError(VENUE_COPY[profileErrorCode(e) || e?.code] || 'Couldn’t check your account. Try again.')) }, [])
  async function letGo(b, item) {
    setBusy('release-' + item.id); setError('')
    try { setCheck(await releasePage(releaseKind(b.kind), item.id)) } catch { setError('Couldn’t let go of that page. Try again.') } finally { setBusy('') }
  }
  async function confirm(e) {
    e.preventDefault()
    if (!deleteConfirmed(typed)) return setError(VENUE_COPY.confirm)
    setBusy('delete'); setError('')
    try { await deleteAccount(); nav('/?account=deleted', { replace: true }); onClose() }
    catch (err) {
      if (err?.code === 'blocked' && err.blockers?.length) setCheck(c => ({ ...(c || {}), ok: false, blockers: err.blockers }))
      setError(VENUE_COPY[err?.code] || 'Couldn’t delete your account. Try again.')
    } finally { setBusy('') }
  }
  const blockers = check?.blockers || []
  return (
    <FloatSheet label="Delete account" onClose={onClose} testid="delete-account-sheet">
      <div className="space-y-3 p-4">
        <h2 className="text-lg font-semibold">Delete your account?</h2>
        {!check && !error && <p className="text-sm text-gray-400" role="status">Checking your account…</p>}
        {check && blockers.length > 0 && (
          <div className="space-y-3" data-testid="delete-blockers">
            <p className="text-sm text-amber-200">We can’t delete it yet. Sort these out first:</p>
            {blockers.map(b => (
              <div key={b.kind} className="rounded-control bg-raised/70 p-3 text-sm" data-testid={'blocker-' + b.kind}>
                <p className="font-semibold">{BLOCKER_TITLE[b.kind] || b.kind}{b.count > 1 ? ' (' + b.count + ')' : ''}</p>
                <p className="mt-1 text-gray-400">{b.why}</p>
                {(b.items || []).length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {b.items.slice(0, 6).map(it => (
                      <li key={it.id} className="flex min-h-[36px] items-center justify-between gap-2">
                        {b.kind === 'venues' || b.kind === 'pages'
                          ? <Link to={(b.kind === 'venues' ? venuePath : djPath)(it.name || '')} className="min-w-0 truncate text-primary">{it.name}</Link>
                          : <span className="min-w-0 truncate">{it.name}{it.date ? ' · ' + formatShortDate(it.date) : ''}</span>}
                        {releasable(b.kind) && <button type="button" onClick={() => letGo(b, it)} disabled={!!busy} className="touch shrink-0 rounded-control bg-raised px-3 text-[13px] disabled:opacity-60" data-testid="let-go">{busy === 'release-' + it.id ? 'Letting go…' : 'Let go'}</button>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
            <p className="text-[12px] text-gray-500">Need a hand moving something over? Message us and we’ll help.</p>
          </div>
        )}
        {check && blockers.length === 0 && (
          <form onSubmit={confirm} className="space-y-3" data-testid="delete-confirm">
            <ul className="space-y-1.5 text-sm text-gray-300">
              <li>• Your profile, picture, contact details and sign-in are deleted.</li>
              <li>• Past bookings stay on the events’ records as “Deleted user”, so hosts’ numbers still add up.</li>
              {check.upcoming_tickets > 0 && <li className="text-amber-200">• You have {check.upcoming_tickets} upcoming ticket{check.upcoming_tickets === 1 ? '' : 's'}. They stop working with your account.</li>}
              <li>• This can’t be undone. Download your data first if you want a copy.</li>
            </ul>
            <label className="block text-sm text-gray-300" htmlFor="delete-typed">Type {DELETE_WORD} to confirm</label>
            <input id="delete-typed" value={typed} onChange={e => setTyped(e.target.value)} autoCapitalize="characters" autoComplete="off" className={fieldCls} data-testid="delete-typed" />
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            <button type="submit" disabled={busy === 'delete' || !deleteConfirmed(typed)} className="w-full min-h-[48px] rounded-control bg-red-500 font-bold text-white disabled:opacity-50" data-testid="delete-go">{busy === 'delete' ? 'Deleting…' : 'Delete my account'}</button>
          </form>
        )}
        {error && blockers.length > 0 && <p className="text-sm text-red-400" role="alert">{error}</p>}
        {error && !check && <p className="text-sm text-red-400" role="alert">{error}</p>}
        <button type="button" onClick={onClose} className="w-full min-h-[44px] rounded-control bg-raised font-semibold">Keep my account</button>
      </div>
    </FloatSheet>
  )
}
