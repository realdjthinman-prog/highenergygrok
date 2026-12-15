// The profile fields, ONE set shared by the welcome sheet and the profile editor (edit always matches create): the same
// inputs, the same limits, the same checks, the same save (save_my_profile).
import { useEffect, useRef, useState } from 'react'
import Avatar from '../Avatar'
import { CheckIcon, ImageIcon, MapPinIcon } from '../Icons'
import { NAME_MAX, CITY_MAX, INTENTS, toggleGenre, cityLabel, parseCityInput, profileErrorText, AVATAR_TYPES } from '../../lib/profile'
import { listGenres, suggestCity, uploadAvatar, copyProviderPhoto, saveMyProfile } from '../../lib/profileApi'

export const fieldCls = 'w-full min-h-[48px] rounded-control bg-raised px-3 text-base outline-none ring-1 ring-transparent focus:ring-primary/60'

export function NameField({ value, onChange, id = 'profile-name', autoFocus = false }) {
  return (
    <div className="space-y-1">
      <label className="block text-sm text-gray-300" htmlFor={id}>Display name</label>
      <input id={id} type="text" autoComplete="nickname" value={value} maxLength={NAME_MAX} autoFocus={autoFocus}
        onChange={e => onChange(e.target.value)} className={fieldCls} placeholder="What people see next to your ticket" data-testid="profile-name" />
      <p className="text-[11px] text-gray-500">Shown to promoters and door staff on your tickets. Never on a public page.</p>
    </div>
  )
}

export function EmailField({ value, onChange, id = 'profile-email' }) {
  return (
    <div className="space-y-1">
      <label className="block text-sm text-gray-300" htmlFor={id}>Email for tickets and receipts</label>
      <input id={id} type="email" autoComplete="email" inputMode="email" value={value} onChange={e => onChange(e.target.value)}
        className={fieldCls} placeholder="you@example.com" data-testid="profile-email" />
    </div>
  )
}

export function AgeTick({ checked, onChange, locked = false }) {
  return (
    <label className={'flex min-h-[48px] items-center gap-3 rounded-control bg-raised/70 px-3 text-sm ' + (locked ? 'text-gray-400' : 'cursor-pointer')} data-testid="profile-age">
      <input type="checkbox" className="h-5 w-5 accent-[rgb(232_186_48)]" checked={checked} disabled={locked} onChange={e => onChange(e.target.checked)} />
      <span>I’m 18 or older{locked ? ' · confirmed' : ''}</span>
    </label>
  )
}

// Picture: upload (resized to 256 px in the browser), or the Google / Facebook photo already on the account.
export function PictureField({ user, profile, name, onError }) {
  const input = useRef(null)
  const [busy, setBusy] = useState('')
  const [note, setNote] = useState('')
  const meta = user?.user_metadata || {}
  const providerUrl = String(meta.avatar_url || meta.picture || '')
  const canCopy = /^https:\/\/(lh\d\.googleusercontent\.com|platform-lookaside\.fbsbx\.com|graph\.facebook\.com)\//.test(providerUrl)
  const shown = profile?.avatar_url || null
  async function run(kind, fn) {
    setBusy(kind); setNote(''); onError?.('')
    try {
      const out = await fn()
      setNote(out?.verdict === 'pending' ? 'Thanks. Others see your initials until we’ve had a quick look at it.' : out?.verdict === 'refused' ? 'That picture can’t be used. Pick a different one.' : '')
    } catch (e) { onError?.(profileErrorText(e)) } finally { setBusy('') }
  }
  return (
    <div className="flex items-center gap-4" data-testid="profile-picture">
      <Avatar url={shown} name={name || 'You'} size={64} ring />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => input.current?.click()} disabled={!!busy}
            className="touch gap-1.5 rounded-control bg-raised px-3 text-sm font-medium disabled:opacity-60" data-testid="picture-upload">
            <ImageIcon width="16" height="16" /> {busy === 'upload' ? 'Checking…' : shown ? 'Change' : 'Add a picture'}
          </button>
          {canCopy && !shown && (
            <button type="button" onClick={() => run('copy', () => copyProviderPhoto(providerUrl))} disabled={!!busy}
              className="touch rounded-control px-3 text-sm text-primary ring-1 ring-primary/40 disabled:opacity-60" data-testid="picture-provider">
              {busy === 'copy' ? 'Copying…' : 'Use my ' + (/google/.test(providerUrl) ? 'Google' : 'Facebook') + ' photo'}
            </button>
          )}
          {shown && (
            <button type="button" onClick={() => run('remove', () => saveMyProfile({ remove_avatar: true }))} disabled={!!busy}
              className="touch rounded-control px-3 text-sm text-gray-400" data-testid="picture-remove">Remove</button>
          )}
        </div>
        <p className="text-[11px] text-gray-500">{note || (profile?.avatar_status === 'pending' ? 'Being checked. Others see your initials for now.' : 'Optional. A small round photo, shown only next to your name.')}</p>
        <input ref={input} type="file" accept={AVATAR_TYPES.join(',')} className="hidden" data-testid="picture-input"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) run('upload', () => uploadAvatar(f, user.id)) }} />
      </div>
    </div>
  )
}

export function IntentPicker({ value, onChange }) {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="What brings you here?" data-testid="profile-intent">
      {INTENTS.map(i => {
        const on = value === i.key
        return (
          <button key={i.key} type="button" role="radio" aria-checked={on} onClick={() => onChange(i.key)}
            className={'flex min-h-[56px] items-center justify-between gap-3 rounded-control px-4 text-left ring-1 transition-colors ' + (on ? 'bg-primary/15 ring-primary/60' : 'bg-raised ring-white/10')}>
            <span><span className="block font-semibold">{i.label}</span><span className="block text-[12px] text-gray-400">{i.hint}</span></span>
            {on && <CheckIcon width="18" height="18" className="shrink-0 text-primary" />}
          </button>
        )
      })}
    </div>
  )
}

export function useGenres() {
  const [list, setList] = useState(null)
  useEffect(() => { let live = true; listGenres().then(l => { if (live) setList(l) }); return () => { live = false } }, [])
  return list
}

export function GenreChips({ value, onChange }) {
  const genres = useGenres()
  return (
    <div className="space-y-1.5">
      <p className="text-sm text-gray-300">Your sound</p>
      <div className="flex flex-wrap gap-2" data-testid="profile-genres">
        {(genres || []).map(g => {
          const on = value.includes(g.slug)
          return (
            <button key={g.slug} type="button" aria-pressed={on} onClick={() => onChange(toggleGenre(value, g.slug))}
              className={'min-h-[40px] rounded-full px-4 text-sm font-medium ring-1 transition-colors ' + (on ? 'bg-primary text-primary-foreground ring-primary' : 'bg-raised text-gray-200 ring-white/10')}>
              {g.label}
            </button>
          )
        })}
        {!genres && <span className="text-sm text-gray-500">Loading…</span>}
      </div>
    </div>
  )
}

// One box: "Detroit, MI". Pre-filled from the visitor's IP location (a suggestion; only the text they keep is saved).
export function CityField({ form, setForm, suggest = true, id = 'profile-city' }) {
  const [text, setText] = useState(() => cityLabel(form))
  const asked = useRef(false)
  useEffect(() => {
    if (!suggest || asked.current || form.city) return
    asked.current = true
    let live = true
    suggestCity().then(s => {
      if (!live || !s?.city) return
      setText(cityLabel(s))
      setForm(f => (f.city ? f : { ...f, city: s.city, region: s.region || '', country: s.country || '', city_source: 'ip' }))
    })
    return () => { live = false }
  }, [suggest]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-1">
      <label className="block text-sm text-gray-300" htmlFor={id}>Your city</label>
      <div className="relative">
        <MapPinIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
        <input id={id} type="text" autoComplete="address-level2" value={text} maxLength={CITY_MAX + 10}
          onChange={e => { const v = e.target.value; setText(v); const c = parseCityInput(v); setForm(f => ({ ...f, city: c.city, region: c.region, country: c.city ? (f.country || '') : '', city_source: c.city ? 'typed' : '' })) }}
          className={fieldCls + ' pl-9'} placeholder="Detroit, MI" data-testid="profile-city" />
      </div>
      <p className="text-[11px] text-gray-500">{form.city_source === 'ip' ? 'Guessed from your connection. Change it if it’s wrong.' : 'For picks near you. Only the city is kept.'}</p>
    </div>
  )
}
