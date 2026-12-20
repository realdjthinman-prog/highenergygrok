// DJ application (user profiles phase 1): find your page among the people already on the site, or start a new one, add your
// Instagram, send. Only the site owner approves (admin_review_role_request): approval adds the DJ role and links the page.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Avatar from '../Avatar'
import { SearchIcon, CheckIcon, InstagramIcon } from '../Icons'
import { djPageSearch, requestDjRole } from '../../lib/profileApi'
import { djRequestState, profileErrorText, DJ_NOTE_MAX } from '../../lib/profile'
import { normalizeIgHandle, igUrl, when } from '../../lib/roles'
import { djPath } from '../../lib/pageUrls'
import { fieldCls } from './ProfileFields'
import ExtraSocials, { saveExtraSocials, useProfileSocials } from './ExtraSocials'

export default function DjApply({ profile, compact = false }) {
  const st = djRequestState(profile)
  const r = profile?.dj_request
  if (st === 'approved') {
    const page = profile?.dj_page
    return (
      <div className="card p-4 text-sm" data-testid="dj-approved">
        <p className="font-semibold text-primary">You’re a verified DJ</p>
        {page && <Link to={djPath(page.name)} className="mt-2 inline-flex min-h-[44px] items-center font-medium text-primary">Open your page: {page.name} →</Link>}
      </div>
    )
  }
  if (st === 'pending') {
    return (
      <div className="card p-4 text-sm" data-testid="dj-pending">
        <p className="font-semibold">DJ request sent <span className="ml-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">Pending</span></p>
        <p className="mt-1 text-gray-400">{r?.new_name ? 'New page: ' + r.new_name : r?.person_name ? 'Page: ' + r.person_name : 'We’re matching your page.'} · @{r?.ig_handle} · {when(r?.created_at)}</p>
        <p className="mt-2 text-gray-400">We check your Instagram and approve it ourselves, usually within a day or two.</p>
      </div>
    )
  }
  return <DjForm denied={st === 'denied' ? r : null} compact={compact} />
}

function DjForm({ denied, compact }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(null)
  const [pick, setPick] = useState(null)        // a person row, or 'new'
  const [newName, setNewName] = useState('')
  const [ig, setIg] = useState(denied?.ig_handle || '')
  const [note, setNote] = useState('')
  const prof = useProfileSocials()
  const [extra, setExtra] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  useEffect(() => {
    const t = q.trim()
    if (t.length < 2) { setHits(null); return }
    const n = ++seq.current
    const id = setTimeout(() => {
      djPageSearch(t).then(h => { if (n === seq.current) setHits(h) }, e => { if (n === seq.current) { setHits([]); setError(profileErrorText(e)) } })
    }, 250)
    return () => clearTimeout(id)
  }, [q])
  async function send(e) {
    e.preventDefault(); e.stopPropagation()
    const handle = normalizeIgHandle(ig)
    if (!pick) return setError('Pick your page, or “I’m not listed”.')
    if (pick === 'new' && newName.trim().length < 2) return setError(profileErrorText({ code: 'bad_name' }))
    if (!handle) return setError(profileErrorText({ code: 'bad_ig_handle' }))
    setBusy(true); setError('')
    try { await saveExtraSocials(prof, extra) } catch { /* optional socials never block the request */ }
    try { await requestDjRole({ igHandle: handle, personId: pick === 'new' ? null : pick.person_id, newName: pick === 'new' ? newName.trim() : null, note: note.trim() || null }) }
    catch (err) { setError(profileErrorText(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={send} className={compact ? 'space-y-3' : 'card space-y-3 p-4'} data-testid="dj-apply">
      {denied && (
        <p className="rounded-control bg-raised/70 px-3 py-2 text-sm text-gray-300" data-testid="dj-denied">
          Your last request wasn’t approved{denied.review_note ? ': “' + denied.review_note + '”' : '.'} You can send a new one.
        </p>
      )}
      {!pick && (
        <div className="space-y-2">
          <label className="block text-sm text-gray-300" htmlFor="dj-search">Find your DJ page</label>
          <div className="relative">
            <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input id="dj-search" value={q} onChange={e => setQ(e.target.value)} className={fieldCls + ' pl-9'} placeholder="Your DJ name or @instagram" autoComplete="off" data-testid="dj-search" />
          </div>
          {hits && hits.length === 0 && <p className="text-sm text-gray-400">No page with that name yet.</p>}
          {hits && hits.length > 0 && (
            <ul className="overflow-hidden rounded-control ring-1 ring-white/10" data-testid="dj-results">
              {hits.map(h => {
                const taken = h.claimed && !h.mine
                return (
                  <li key={h.person_id} className="flex items-center gap-3 border-t border-white/10 px-3 py-2 first:border-t-0">
                    <Avatar url={h.image_url} name={h.name} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{h.name}</p>
                      <p className="truncate text-[12px] text-gray-400">{[h.ig_handle && '@' + h.ig_handle, h.city, h.events + ' event' + (h.events === 1 ? '' : 's')].filter(Boolean).join(' · ')}</p>
                    </div>
                    {taken ? <span className="shrink-0 text-[11px] text-gray-500">Managed</span>
                      : <button type="button" onClick={() => { setPick(h); if (!ig && h.ig_handle) setIg('@' + h.ig_handle) }} className="touch shrink-0 rounded-control bg-brand px-3 text-sm font-bold text-brand-fg" data-testid="dj-this-is-me">This is me</button>}
                  </li>
                )
              })}
            </ul>
          )}
          <button type="button" onClick={() => { setPick('new'); setNewName(q.trim()) }} className="min-h-[40px] text-sm font-medium text-primary" data-testid="dj-not-listed">I’m not listed: start a new page</button>
        </div>
      )}
      {pick && (
        <div className="flex items-center gap-3 rounded-control bg-raised/70 px-3 py-2">
          <CheckIcon width="16" height="16" className="shrink-0 text-primary" />
          {pick === 'new'
            ? <input value={newName} onChange={e => setNewName(e.target.value.slice(0, 60))} className="min-h-[40px] flex-1 bg-transparent text-base outline-none" placeholder="Your DJ name" aria-label="DJ name for your new page" data-testid="dj-new-name" />
            : <p className="min-w-0 flex-1 truncate font-medium">{pick.name} <span className="text-[12px] text-gray-400">· {pick.events} events</span></p>}
          <button type="button" onClick={() => setPick(null)} className="shrink-0 text-sm text-gray-400">Change</button>
        </div>
      )}
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="dj-ig">Your Instagram</label>
        <div className="relative">
          <InstagramIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input id="dj-ig" value={ig} onChange={e => setIg(e.target.value)} className={fieldCls + ' pl-9'} placeholder="@yourname" autoCapitalize="none" autoComplete="off" data-testid="dj-ig" />
        </div>
        {normalizeIgHandle(ig) && <a href={igUrl(normalizeIgHandle(ig))} target="_blank" rel="noopener noreferrer" className="text-[12px] text-gray-400 underline-offset-2 hover:underline">Check it opens your account</a>}
      </div>
      <ExtraSocials profile={prof} value={extra} onChange={setExtra} idPrefix="dj-social" />
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="dj-note">Note (optional)</label>
        <textarea id="dj-note" value={note} onChange={e => setNote(e.target.value.slice(0, DJ_NOTE_MAX))} rows={2} className={fieldCls + ' py-2'} placeholder="Residencies, crews, anything that helps us match you" />
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="dj-send">{busy ? 'Sending…' : 'Send for approval'}</button>
    </form>
  )
}
