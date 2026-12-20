// Become a verified promoter: find your promoter page among the ones already on the site (or start a new one), add optional
// Instagram / Facebook / TikTok, home city and a note, send. The owner approves in Admin -> Access requests -> Promoters:
// approval adds the promoter role and links the page. No street address is asked (promoters post at many venues).
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Avatar from '../Avatar'
import { SearchIcon, CheckIcon, MapPinIcon } from '../Icons'
import { promoterPageSearch, requestPromoterRole } from '../../lib/profileApi'
import { promoterRequestState } from './promoterState'
import { profileErrorText, DJ_NOTE_MAX } from '../../lib/profile'
import { normalizeSocial, socialProblems } from '../../lib/socialHandles'
import { when } from '../../lib/roles'
import { promoterPath } from '../../lib/pageUrls'
import { fieldCls } from './ProfileFields'
import { SocialInputs } from './SocialFields'

export default function PromoterApply({ mine, onSent, profile }) {
  const st = promoterRequestState(mine)
  const r = mine?.request
  if (st === 'approved') {
    const page = mine?.page
    return (
      <div className="card p-4 text-sm" data-testid="promoter-approved">
        <p className="font-semibold text-primary">You’re a verified promoter</p>
        {page && <Link to={promoterPath(page.name)} className="mt-2 inline-flex min-h-[44px] items-center font-medium text-primary">Open your page: {page.name} →</Link>}
      </div>
    )
  }
  if (st === 'pending') {
    return (
      <div className="card p-4 text-sm" data-testid="promoter-pending">
        <p className="font-semibold">Promoter request sent <span className="ml-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">Pending</span></p>
        <p className="mt-1 text-gray-400">{r?.new_name ? 'New page: ' + r.new_name : r?.person_name ? 'Page: ' + r.person_name : 'We’re matching your page.'}{r?.ig_handle ? ' · @' + r.ig_handle : ''}{r?.created_at ? ' · ' + when(r.created_at) : ''}</p>
        <p className="mt-2 text-gray-400">We check your details and approve it ourselves, usually within a day or two.</p>
      </div>
    )
  }
  return <PromoterForm denied={st === 'denied' ? r : null} onSent={onSent} profile={profile} />
}

function PromoterForm({ denied, onSent, profile }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(null)
  const [pick, setPick] = useState(null)
  const [newName, setNewName] = useState('')
  const at = (h) => (h ? '@' + h : '')
  const [socials, setSocials] = useState({ instagram: at(denied?.ig_handle || profile?.instagram), facebook: at(denied?.facebook || profile?.facebook), tiktok: at(denied?.tiktok || profile?.tiktok) })
  const [city, setCity] = useState(denied?.home_city || [profile?.city, profile?.region].filter(Boolean).join(', ') || '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setHits(null); return }
    const n = ++seq.current
    const id = setTimeout(() => {
      promoterPageSearch(t).then(h => { if (n === seq.current) setHits(h) }, e => { if (n === seq.current) { setHits([]); setError(profileErrorText(e)) } })
    }, 250)
    return () => clearTimeout(id)
  }, [q])
  async function send(e) {
    e.preventDefault(); e.stopPropagation()
    if (!pick) return setError('Pick your page, or “I’m not listed”.')
    if (pick === 'new' && newName.trim().length < 2) return setError(profileErrorText({ code: 'bad_name' }))
    if (socialProblems(socials).length) return setError('Check your social handles.')
    setBusy(true); setError('')
    try {
      await requestPromoterRole({
        personId: pick === 'new' ? null : pick.person_id, newName: pick === 'new' ? newName.trim() : null,
        igHandle: normalizeSocial('instagram', socials.instagram) || null, facebook: normalizeSocial('facebook', socials.facebook) || null,
        tiktok: normalizeSocial('tiktok', socials.tiktok) || null, homeCity: city.trim() || null, note: note.trim() || null,
      })
      await onSent?.()
    } catch (err) { setError(profileErrorText(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={send} className="card space-y-3 p-4" data-testid="promoter-apply">
      {denied && (
        <p className="rounded-control bg-raised/70 px-3 py-2 text-sm text-gray-300" data-testid="promoter-denied">
          Your last request wasn’t approved{denied.review_note ? ': “' + denied.review_note + '”' : '.'} You can send a new one.
        </p>
      )}
      <p className="font-semibold">Find your promoter page</p>
      {!pick && (
        <div className="space-y-2">
          <div className="relative">
            <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input id="promoter-search" value={q} onChange={e => setQ(e.target.value)} className={fieldCls + ' pl-9'} placeholder="Promoter name or @instagram" aria-label="Find your promoter page" autoComplete="off" data-testid="promoter-search" />
          </div>
          {hits && hits.length === 0 && <p className="text-sm text-gray-400">No page with that name yet.</p>}
          {hits && hits.length > 0 && (
            <ul className="overflow-hidden rounded-control ring-1 ring-white/10" data-testid="promoter-results">
              {hits.map(h => {
                const taken = h.claimed && !h.mine
                return (
                  <li key={h.person_id} className="flex items-center gap-3 border-t border-white/10 px-3 py-2 first:border-t-0">
                    <Avatar url={h.image_url} name={h.name} size={40} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{h.name}</p>
                      <p className="truncate text-[12px] text-gray-400">{[h.ig_handle && '@' + h.ig_handle, h.city, h.events + ' event' + (h.events === 1 ? '' : 's')].filter(Boolean).join(' · ')}</p>
                    </div>
                    {taken ? <span className="shrink-0 text-[11px] text-gray-500">Managed</span>
                      : <button type="button" onClick={() => { setPick(h); if (!socials.instagram && h.ig_handle) setSocials(s => ({ ...s, instagram: '@' + h.ig_handle })) }} className="touch shrink-0 rounded-control bg-brand px-3 text-sm font-bold text-brand-fg" data-testid="promoter-this-is-me">This is me</button>}
                  </li>
                )
              })}
            </ul>
          )}
          <button type="button" onClick={() => { setPick('new'); setNewName(q.trim()) }} className="min-h-[40px] text-sm font-semibold text-primary" data-testid="promoter-not-listed">I’m not listed: start a new page</button>
        </div>
      )}
      {pick && (
        <div className="flex items-center gap-3 rounded-control bg-raised/70 px-3 py-2">
          <CheckIcon width="16" height="16" className="shrink-0 text-primary" />
          {pick === 'new'
            ? <input value={newName} onChange={e => setNewName(e.target.value.slice(0, 60))} className="min-h-[40px] flex-1 bg-transparent text-base outline-none" placeholder="Your promoter name" aria-label="Promoter name for your new page" data-testid="promoter-new-name" />
            : <p className="min-w-0 flex-1 truncate font-medium">{pick.name} <span className="text-[12px] text-gray-400">· {pick.events} events</span></p>}
          <button type="button" onClick={() => setPick(null)} className="shrink-0 text-sm text-gray-400">Change</button>
        </div>
      )}
      <SocialInputs values={socials} onChange={(k, v) => setSocials(s => ({ ...s, [k]: v }))} idPrefix="promoter-social" />
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="promoter-city">Home city</label>
        <div className="relative">
          <MapPinIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input id="promoter-city" value={city} onChange={e => setCity(e.target.value.slice(0, 80))} className={fieldCls + ' pl-9'} placeholder="Detroit, MI" autoComplete="address-level2" data-testid="promoter-city" />
        </div>
      </div>
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="promoter-note">Note (optional)</label>
        <textarea id="promoter-note" value={note} onChange={e => setNote(e.target.value.slice(0, DJ_NOTE_MAX))} rows={2} className={fieldCls + ' py-2'} placeholder="Your series, link to a past event, anything that helps us check" />
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-full bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="promoter-send">{busy ? 'Sending…' : 'Send for approval'}</button>
    </form>
  )
}
