import { useEffect, useRef, useState } from 'react'
import { useFocusTrap } from '../lib/focusTrap'
import { STANDARD_BADGES, MAX_BADGES, BADGE_MAX_LEN, normalizeBadges, toggleStandard, addCustom, moveBadge, checkCustomBadge, roleErrorText } from '../lib/roles'
import { setMyBadges } from '../lib/rolesApi'
import { CloseIcon, PlusIcon } from './Icons'

// Bottom sheet for self-added badges. Standard badges are one-tap toggles; a custom field adds anything else
// (≤24 chars, 10 in all). Tap a chosen badge's arrow to move it up. Saved with set_my_badges (replaces all, in order).
export default function BadgeSheet({ badges: initial, standard = STANDARD_BADGES, onClose, onSaved }) {
  const [badges, setBadges] = useState(() => normalizeBadges(initial))
  const [custom, setCustom] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const panelRef = useRef(null)
  useFocusTrap(panelRef)

  useEffect(() => {
    const id = requestAnimationFrame(() => panelRef.current?.focus())
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onClose() } }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { cancelAnimationFrame(id); window.removeEventListener('keydown', onKey); document.body.style.overflow = prev }
  }, [onClose])

  const has = (label) => badges.some(b => b.label.toLowerCase() === label.toLowerCase())
  const full = badges.length >= MAX_BADGES
  const customErr = custom.trim() ? checkCustomBadge(custom, badges) : ''

  function toggle(label) {
    const r = toggleStandard(badges, label)
    setBadges(r.badges); setError(r.error ? roleErrorText(r.error) : '')
  }
  function add(e) {
    e.preventDefault()
    if (!custom.trim()) return
    const r = addCustom(badges, custom)
    if (r.error) return setError(roleErrorText(r.error))
    setBadges(r.badges); setCustom(''); setError('')
  }
  async function save() {
    setBusy(true); setError('')
    try { const saved = await setMyBadges(badges); onSaved(saved); onClose() }
    catch (err) { setError(roleErrorText(err, 'Couldn’t save your badges. Nothing changed.')) }
    finally { setBusy(false) }
  }

  return (
    <>
      <div className="badge-sheet-dim" onClick={onClose} aria-hidden="true" />
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label="Your badges" tabIndex={-1} className="badge-sheet animate-sheet-in" data-testid="badge-sheet">
        <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-white/25" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-white">Your badges</h2>
            <p className="text-[12px] text-white/60">Show what you do. Up to {MAX_BADGES}.</p>
          </div>
          <button type="button" onClick={onClose} className="touch -mr-2 -mt-1 rounded-full text-white/70" aria-label="Close"><CloseIcon width="20" height="20" /></button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Standard badges">
          {standard.map(label => {
            const on = has(label)
            return (
              <button key={label} type="button" aria-pressed={on} onClick={() => toggle(label)} disabled={!on && full}
                className={`he-chip !h-11 !px-4 !text-[13px] transition-colors disabled:opacity-40 ${on ? 'he-chip-on' : 'he-chip-badge'}`}>
                {on && <span aria-hidden="true">✓</span>}{label}
              </button>
            )
          })}
        </div>

        <form onSubmit={add} className="mt-4 flex gap-2">
          <label className="relative min-w-0 flex-1">
            <span className="sr-only">Custom badge</span>
            <input value={custom} onChange={e => { setCustom(e.target.value.slice(0, BADGE_MAX_LEN + 4)); setError('') }} placeholder="Add your own (Selector, Sax…)" disabled={full}
              className="min-h-[44px] w-full rounded-control bg-white/10 px-3.5 pr-12 text-base text-white placeholder:text-white/40 outline-none ring-1 ring-white/10 focus:ring-primary/60 disabled:opacity-40" />
            <span className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] tabular-nums ${custom.trim().length > BADGE_MAX_LEN ? 'text-red-300' : 'text-white/40'}`}>{custom.trim().length}/{BADGE_MAX_LEN}</span>
          </label>
          <button type="submit" disabled={!custom.trim() || full || (customErr && customErr !== 'duplicate')} className="touch rounded-control bg-white/10 px-3 text-white disabled:opacity-40" aria-label="Add badge"><PlusIcon width="18" height="18" /></button>
        </form>
        {custom.trim() && customErr && customErr !== 'duplicate' && !error && <p className="mt-1.5 text-[12px] text-red-300">{roleErrorText(customErr)}</p>}

        {badges.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/50">On your profile · {badges.length}/{MAX_BADGES}</p>
            <ol className="flex flex-wrap gap-1.5" data-testid="badge-order">
              {badges.map((b, i) => (
                <li key={b.label} className="he-chip he-chip-badge !h-9 !pr-1">
                  {i > 0 && <button type="button" onClick={() => setBadges(moveBadge(badges, i, i - 1))} className="-ml-1 flex h-8 w-6 items-center justify-center text-white/50" aria-label={`Move ${b.label} earlier`}>‹</button>}
                  <span>{b.label}</span>
                  <button type="button" onClick={() => setBadges(badges.filter((_, j) => j !== i))} className="flex h-8 w-8 items-center justify-center rounded-full text-white/50" aria-label={`Remove ${b.label}`}><CloseIcon width="13" height="13" /></button>
                </li>
              ))}
            </ol>
          </div>
        )}

        {error && <p className="mt-3 rounded-control bg-red-500/15 px-3 py-2 text-sm text-red-200" role="alert">{error}</p>}
        <button type="button" onClick={save} disabled={busy} className="ticket-sheet-get !mt-5 !min-h-[48px] disabled:opacity-50" data-testid="badge-save">{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </>
  )
}
