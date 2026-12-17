// The welcome flow (user profiles phase 1) and the booking check. ONE component, used three ways:
//   <WelcomeSheet mode="welcome"> opens on its own on a safe page after sign-up (ProfileGate), steps 1-6, Skip after step 1
//   <WelcomeSheet mode="booking"> step 1 alone, when a booking needs a name, an email or the 18+ tick (requireContact)
//   <WelcomeFlow inline> the /welcome page
// Finishing sets onboarded; skipping twice does too (save_my_profile skip_welcome). Without the profile migration none of this
// renders (ProfileGate checks profileStore.available) and the old phone contact sheet runs instead.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { useFocusTrap } from '../../lib/focusTrap'
import { useSheetPresence } from '../../lib/sheetPresence'
import { CloseIcon, StarIcon } from '../Icons'
import { isPhoneOnly, contactEmailOf, validateContact } from '../../lib/phoneAuth'
import { userPhone, displayPhone } from '../../lib/phoneNumber'
import { saveMyProfile } from '../../lib/profileApi'
import { profileForm, profilePatch, displayNameProblem, cleanName, profileErrorText, welcomeSteps, bookingNeeds, djRequestState } from '../../lib/profile'
import { useMarketingOptIn } from '../../lib/useMarketingOptIn'
import MarketingOptIn from '../MarketingOptIn'
import { NameField, EmailField, AgeTick, PictureField, IntentPicker, GenreChips, CityField } from './ProfileFields'
import DjApply from './DjApply'
import { useFollows, entertainersOf, followStore } from '../../lib/follow'
import { catFollowItem } from '../../lib/categoryFollow'
import { BASE_GENRES, labelOf } from '../../lib/categories'
import { loadEvents } from '../../lib/events'
import { eventStatus } from '../../lib/eventTime'
import { genresOf } from '../../lib/genres'

const TITLES = { you: 'Welcome to High Energy', intent: 'What brings you here?', sound: 'Your sound and your city', follow: 'Follow a few', email: 'Event news by email', role: 'One more thing' }

// DJs, promoters and venues on upcoming events in the picked genres (all genres when none picked), most frequent first.
function useFollowPicks(genres) {
  const [events, setEvents] = useState(null)
  useEffect(() => { let live = true; loadEvents().then(r => { if (live) setEvents(r?.events || []) }, () => { if (live) setEvents([]) }); return () => { live = false } }, [])
  return useMemo(() => {
    if (!events) return []
    const counts = new Map()
    for (const ev of events) {
      if (eventStatus(ev) === 'past') continue
      if (genres.length && !genresOf(ev).some(g => genres.includes(g.slug))) continue
      for (const e of entertainersOf(ev)) { const c = counts.get(e.key) || { ...e, n: 0 }; c.n++; counts.set(e.key, c) }
    }
    return [...counts.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, 8)
  }, [events, genres])
}

export function WelcomeFlow({ mode = 'welcome', user, profile, saveContact, onClose, inline = false }) {
  const phoneOnly = isPhoneOnly(user)
  const meta = user?.user_metadata || {}
  const metaName = cleanName(meta.full_name || meta.name || '')
  const [form, setForm] = useState(() => profileForm(profile, metaName))
  const [age, setAge] = useState(!!profile?.age_confirmed)
  const [email, setEmail] = useState(contactEmailOf(user))
  const [stepAt, setStepAt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const saved = useRef(profileForm(profile, ''))
  const formId = 'welcome-form-' + mode
  const picks = useFollowPicks(form.genres)
  const follows = useFollows()
  const opt = useMarketingOptIn(user, phoneOnly ? 'signup' : 'welcome')
  const steps = mode === 'booking' ? ['you'] : welcomeSteps({ intent: form.intent, followCount: picks.length, askEmail: !phoneOnly && opt.show })
  const step = steps[Math.min(stepAt, steps.length - 1)]
  const last = stepAt >= steps.length - 1
  const needs = bookingNeeds({ user, profile, available: true, metaName, contactEmail: contactEmailOf(user), phoneOnly })

  async function save(extra = {}) {
    const patch = { ...profilePatch(saved.current, form), ...extra }
    if (!Object.keys(patch).length) return
    const p = await saveMyProfile(patch)
    saved.current = profileForm(p, '')
  }
  async function next(e) {
    e?.preventDefault?.()
    setError('')
    if (step === 'you') {
      const name = cleanName(form.display_name)
      if (!name) return setError('Enter a display name.')
      const bad = displayNameProblem(name)
      if (bad) return setError(profileErrorText({ code: bad }))
      if (!age) return setError(profileErrorText({ code: 'age_required' }))
      if (phoneOnly) { const p = validateContact({ name: name, email }); if (p) return setError(p) }
    }
    setBusy(true)
    try {
      if (step === 'you') {
        if (phoneOnly && (needs.email || needs.name || email.trim().toLowerCase() !== contactEmailOf(user).toLowerCase() || !metaName)) {
          await saveContact({ name: form.display_name, email })
          opt.record(email.trim(), 'signup')
        }
        await save({ age_confirmed: true })
      } else if (step === 'email') {
        await opt.record(contactEmailOf(user), 'welcome')
      } else if (step !== 'role' && step !== 'follow') {
        await save()
        // the sound they picked = genre follows (feeds the "For you" rows; in-app only, no alerts)
        if (step === 'sound' && form.genres?.length) followStore.followMany(form.genres.map(g => catFollowItem('genre', g, labelOf(BASE_GENRES, g))), 'genre')
      }
      if (mode === 'booking') { onClose('done'); return }
      if (last) { await save({ onboarded: true }); onClose('done'); return }
      setStepAt(i => i + 1)
    } catch (err) { setError(profileErrorText(err)) } finally { setBusy(false) }
  }
  async function skip() {
    setError('')
    if (mode === 'booking') { onClose('skip'); return }
    if (stepAt === 0 || last) {
      // closing the welcome: counts a skip (the second one ends it for good), or finishes it on the last step
      try { await saveMyProfile(last && stepAt > 0 ? { onboarded: true } : { skip_welcome: true }) } catch { /* closing anyway */ }
      onClose('skip'); return
    }
    setStepAt(i => i + 1)
  }

  return (
    <div className="space-y-4" data-testid={'welcome-step-' + step} data-mode={mode}>
      {mode !== 'booking' && steps.length > 1 && (
        <div className="flex justify-center gap-1.5" aria-label={'Step ' + (stepAt + 1) + ' of ' + steps.length}>
          {steps.map((s, i) => <span key={s} className={'h-1.5 rounded-full transition-all ' + (i === stepAt ? 'w-6 bg-primary' : i < stepAt ? 'w-1.5 bg-primary/60' : 'w-1.5 bg-white/20')} />)}
        </div>
      )}
      <div>
        <h2 className="font-display text-xl font-bold">{mode === 'booking' ? 'Before you book' : TITLES[step]}</h2>
        {step === 'you' && <p className="mt-1 text-sm text-gray-400">{mode === 'booking'
          ? 'Tickets carry your name, and your confirmation is emailed to you. You only do this once.'
          : phoneOnly ? 'Signed in as ' + displayPhone(userPhone(user)) + '. Your name and email go on your tickets and receipts.' : 'Your name and picture show next to your tickets. Never on a public page.'}</p>}
        {step === 'intent' && <p className="mt-1 text-sm text-gray-400">One tap. You can change it any time.</p>}
        {step === 'sound' && <p className="mt-1 text-sm text-gray-400">We’ll follow these sounds for you, so your feed leads with them.</p>}
        {step === 'follow' && <p className="mt-1 text-sm text-gray-400">On upcoming events in your sound. We’ll show their next dates on your profile.</p>}
      </div>

      {step !== 'role' && (
      <form id={formId} onSubmit={next} className="space-y-4">
      {step === 'you' && (
        <div className="space-y-3">
          <NameField value={form.display_name} onChange={v => setForm(f => ({ ...f, display_name: v }))} autoFocus={!inline} />
          {mode !== 'booking' && <PictureField user={user} profile={profile} name={form.display_name} onError={setError} />}
          {phoneOnly && <EmailField value={email} onChange={setEmail} />}
          <AgeTick checked={age} onChange={setAge} locked={!!profile?.age_confirmed} />
          {phoneOnly && <MarketingOptIn opt={opt} tone="sheet" />}
        </div>
      )}
      {step === 'intent' && <IntentPicker value={form.intent || 'going_out'} onChange={v => setForm(f => ({ ...f, intent: v }))} />}
      {step === 'sound' && (
        <div className="space-y-4">
          <GenreChips value={form.genres} onChange={g => setForm(f => ({ ...f, genres: g }))} />
          <CityField form={form} setForm={setForm} />
        </div>
      )}
      {step === 'follow' && (
        <ul className="space-y-2" data-testid="welcome-follow">
          {picks.map(p => {
            const on = follows.has(p.key)
            return (
              <li key={p.key} className="flex items-center justify-between gap-3 rounded-control bg-raised/70 px-3 py-2">
                <span className="min-w-0"><span className="block truncate font-medium">{p.name}</span><span className="text-[12px] text-gray-400">{p.n} upcoming</span></span>
                <button type="button" onClick={() => (on ? follows.unfollow(p.key) : follows.follow(p))}
                  className={'touch shrink-0 gap-1 rounded-full px-4 text-sm font-medium ring-1 ' + (on ? 'bg-brand/15 text-brand ring-brand/40' : 'text-gray-200 ring-white/20')}>
                  <StarIcon width="14" height="14" /> {on ? 'Following' : 'Follow'}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {step === 'email' && (
        <div className="space-y-2 text-sm text-gray-300">
          <p>New parties in your sound and reminders before events you’re going to. No spam; unsubscribe in one tap.</p>
          <MarketingOptIn opt={opt} tone="sheet" />
        </div>
      )}
      </form>
      )}
      {/* the DJ application is its own form, so it sits outside the step form (no nested forms) */}
      {step === 'role' && form.intent === 'dj' && <DjApply profile={profile} compact />}
      {step === 'role' && (form.intent === 'promoter' || form.intent === 'venue') && (
        <div className="space-y-2 text-sm text-gray-300">
          <p>Posting events needs approval. Send your Instagram and a short note and we’ll review it.</p>
          <Link to="/create" onClick={() => { saveMyProfile({ onboarded: true }).catch(() => {}); onClose('done') }} className="flex min-h-[48px] items-center justify-center rounded-control bg-raised font-semibold">Ask for posting access</Link>
        </div>
      )}

      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      {/* on the DJ step the application has its own Send button; Done appears once it's sent (Finish later always works) */}
      {!(step === 'role' && form.intent === 'dj' && ['none', 'denied'].includes(djRequestState(profile))) && <button type={step === 'role' ? 'button' : 'submit'} form={step === 'role' ? undefined : formId} onClick={step === 'role' ? next : undefined} disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="welcome-next">
        {busy ? 'Saving…' : mode === 'booking' ? 'Save and continue' : last ? 'Done' : 'Continue'}
      </button>}
      <button type="button" onClick={skip} className="w-full text-center text-sm text-gray-400 underline-offset-2 hover:underline" data-testid="welcome-skip">
        {mode === 'booking' ? 'Not now' : stepAt === 0 ? 'Not now' : last ? 'Finish later' : 'Skip'}
      </button>
    </div>
  )
}

export default function WelcomeSheet({ mode, user, profile, saveContact, onClose }) {
  useSheetPresence()
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeRef.current('dismiss') } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [])
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={() => onClose('dismiss')} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={mode === 'booking' ? 'Before you book' : 'Welcome'} tabIndex={-1} className="badge-sheet animate-sheet-in max-h-[92vh] overflow-y-auto" data-testid={mode === 'booking' ? 'booking-check' : 'welcome-sheet'}>
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={() => onClose('dismiss')} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <div className="px-1 pb-2"><WelcomeFlow mode={mode} user={user} profile={profile} saveContact={saveContact} onClose={onClose} /></div>
      </div>
    </>,
    document.body,
  )
}
