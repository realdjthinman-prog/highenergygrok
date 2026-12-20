// Edit profile: the SAME fields as the welcome sheet (edit always matches create), the same checks, the same save.
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '../../lib/focusTrap'
import { useSheetPresence } from '../../lib/sheetPresence'
import { CloseIcon } from '../Icons'
import { isPhoneOnly, contactEmailOf, validateContact } from '../../lib/phoneAuth'
import { saveMyProfile } from '../../lib/profileApi'
import { profileForm, profilePatch, displayNameProblem, cleanName, profileErrorText } from '../../lib/profile'
import { SocialInputs } from './SocialFields'
import { SOCIALS, normalizeSocial, socialProblems } from '../../lib/socialHandles'
import { NameField, EmailField, AgeTick, PictureField, IntentPicker, GenreChips, CityField } from './ProfileFields'

export default function ProfileEditSheet({ user, profile, saveContact, onClose }) {
  useSheetPresence()
  const panelRef = useRef(null)
  useFocusTrap(panelRef)
  const phoneOnly = isPhoneOnly(user)
  const meta = user?.user_metadata || {}
  const [form, setForm] = useState(() => profileForm(profile, meta.full_name || meta.name || ''))
  const [age, setAge] = useState(!!profile?.age_confirmed)
  const [email, setEmail] = useState(contactEmailOf(user))
  const socialsOn = ['instagram', 'facebook', 'tiktok'].some(k => k in (profile || {}))   // only once the socials migration is live
  const [socials, setSocials] = useState(() => Object.fromEntries(SOCIALS.map(s => [s.key, profile?.[s.key] ? '@' + profile[s.key] : ''])))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeRef.current() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [])
  async function save(e) {
    e.preventDefault()
    setError('')
    const name = cleanName(form.display_name)
    if (!name) return setError('Enter a display name.')
    const bad = displayNameProblem(name)
    if (bad) return setError(profileErrorText({ code: bad }))
    if (phoneOnly) { const p = validateContact({ name, email }); if (p) return setError(p) }
    if (socialsOn && socialProblems(socials).length) return setError('Check your social handles.')
    setBusy(true)
    try {
      const patch = profilePatch(profileForm(profile, ''), form)
      if (age && !profile?.age_confirmed) patch.age_confirmed = true
      if (socialsOn) for (const s of SOCIALS) {
        const h = normalizeSocial(s.key, socials[s.key]) || null
        if ((h || null) !== (profile?.[s.key] || null)) patch[s.key] = h
      }
      if (Object.keys(patch).length) await saveMyProfile(patch)
      if (phoneOnly && (email.trim().toLowerCase() !== contactEmailOf(user).toLowerCase() || name !== cleanName(meta.full_name || ''))) await saveContact({ name, email })
      onClose()
    } catch (err) { setError(profileErrorText(err)); setBusy(false) }
  }
  return createPortal(
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Edit profile" tabIndex={-1} className="badge-sheet animate-sheet-in max-h-[92vh] overflow-y-auto" data-testid="profile-edit">
        <div className="relative mb-1 flex h-6 items-center justify-center">
          <div className="h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
          <button type="button" onClick={onClose} className="touch absolute -right-2 top-1/2 -translate-y-1/2 rounded-full text-white/60" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>
        <form onSubmit={save} className="space-y-4 px-1 pb-2">
          <h2 className="font-display text-xl font-bold">Edit profile</h2>
          <PictureField user={user} profile={profile} name={form.display_name} onError={setError} />
          <NameField value={form.display_name} onChange={v => setForm(f => ({ ...f, display_name: v }))} />
          {phoneOnly && <EmailField value={email} onChange={setEmail} />}
          <AgeTick checked={age} onChange={setAge} locked={!!profile?.age_confirmed} />
          <div className="space-y-1.5"><p className="text-sm text-gray-300">What brings you here?</p><IntentPicker value={form.intent || 'going_out'} onChange={v => setForm(f => ({ ...f, intent: v }))} /></div>
          <GenreChips value={form.genres} onChange={g => setForm(f => ({ ...f, genres: g }))} />
          <CityField form={form} setForm={setForm} suggest={false} />
          {socialsOn && (
            <div className="space-y-1.5"><p className="text-sm text-gray-300">Socials</p>
              <SocialInputs values={socials} onChange={(k, v) => setSocials(x => ({ ...x, [k]: v }))} idPrefix="profile-social" /></div>
          )}
          {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
          <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="profile-save">{busy ? 'Saving…' : 'Save'}</button>
        </form>
      </div>
    </>,
    document.body,
  )
}
