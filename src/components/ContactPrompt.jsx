import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useFocusTrap } from '../lib/focusTrap'
import { useSheetPresence } from '../lib/sheetPresence'
import { CONTACT_EVENT, needsProfile, contactEmailOf, validateContact } from '../lib/phoneAuth'
import { userPhone, displayPhone } from '../lib/phoneNumber'
import { CloseIcon } from './Icons'
import { useMarketingOptIn } from '../lib/useMarketingOptIn'
import MarketingOptIn from './MarketingOptIn'
import { useProfile } from '../lib/profileApi'

const SKIP_KEY = (uid) => 'he_contact_skip_' + uid

// Asked once, right after someone signs in with a phone number and has no name or email on the account. Tickets, reservations and passes
// all need a name and an email (receipts and confirmations go there). Not now closes it for this visit; the next booking, or the next visit,
// asks again until both are saved. Email accounts never see it.
// Once the user-profiles migration is live (profileStore.available === true) the welcome sheet's step 1 / the booking check
// (components/profile/ProfileGate) asks for these instead, and this sheet stays closed. Until then it works exactly as before.
export default function ContactPrompt() {
  const { ready, user, saveContact } = useAuth()
  const { pathname } = useLocation()
  const [forced, setForced] = useState(false)       // a booking flow asked for it
  const [skipped, setSkipped] = useState(false)
  useEffect(() => {
    const on = () => setForced(true)
    window.addEventListener(CONTACT_EVENT, on)
    return () => window.removeEventListener(CONTACT_EVENT, on)
  }, [])
  useEffect(() => {
    try { setSkipped(!!user && window.sessionStorage.getItem(SKIP_KEY(user.id)) === '1') } catch { setSkipped(false) }
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const { available } = useProfile()
  const needs = ready && !!user && needsProfile(user) && available === false
  // never over the sign-in page: it is about to send the person on to where they were going
  const open = needs && pathname !== '/signin' && (forced || !skipped)
  if (!open) return null
  return <Sheet user={user} saveContact={saveContact} onDone={() => setForced(false)}
    onSkip={() => { try { window.sessionStorage.setItem(SKIP_KEY(user.id), '1') } catch { /* private mode */ } setSkipped(true); setForced(false) }} />
}

function Sheet({ user, saveContact, onDone, onSkip }) {
  useSheetPresence()
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
  const skipRef = useRef(onSkip)
  skipRef.current = onSkip
  const meta = user.user_metadata || {}
  const [name, setName] = useState(String(meta.full_name || meta.name || ''))
  const [email, setEmail] = useState(contactEmailOf(user))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const opt = useMarketingOptIn(user, 'signup')   // unchecked by default
  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.querySelector('input')?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); skipRef.current() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [])
  async function save(e) {
    e.preventDefault()
    const problem = validateContact({ name, email })
    if (problem) return setError(problem)
    setBusy(true); setError('')
    try { await saveContact({ name, email }); opt.record(email.trim(), 'signup'); onDone() } catch (err) { setError(err.message); setBusy(false) }
  }
  const field = 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base'
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onSkip} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Your details" tabIndex={-1} className="badge-sheet animate-sheet-in" data-testid="contact-prompt">
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onSkip} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Not now"><CloseIcon width="20" height="20" /></button>
        </div>
        <form onSubmit={save} className="space-y-3 px-1 pb-2">
          <div>
            <h2 className="font-display text-xl font-bold">You’re in. One last thing</h2>
            <p className="mt-1 text-sm text-gray-400">Signed in as {displayPhone(userPhone(user))}. Tickets and passes carry your name, and your confirmation and receipt are emailed to you.</p>
          </div>
          <div className="space-y-1">
            <label className="block text-sm text-gray-300" htmlFor="contact-name">Your name</label>
            <input id="contact-name" name="name" type="text" autoComplete="name" required value={name} onChange={e => setName(e.target.value)} maxLength={80} className={field} placeholder="First and last name" data-testid="contact-name" />
          </div>
          <div className="space-y-1">
            <label className="block text-sm text-gray-300" htmlFor="contact-email">Email for tickets and receipts</label>
            <input id="contact-email" name="email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={e => setEmail(e.target.value)} className={field} placeholder="you@example.com" data-testid="contact-email" />
          </div>
          <MarketingOptIn opt={opt} tone="sheet" />
          {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="contact-save">{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" onClick={onSkip} className="w-full text-center text-sm text-gray-400 underline-offset-2 hover:underline">Not now</button>
        </form>
      </div>
    </>,
    document.body,
  )
}
