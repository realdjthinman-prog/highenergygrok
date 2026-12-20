// "Claim your venue" (user profiles phase 2): find the venue among the ones already on the site, or add it with the same fields the edit
// page has, add the venue's Instagram, send. Only the site owner approves (Admin -> Access -> Venues): approval makes you its manager.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Avatar from '../Avatar'
import { SearchIcon, CheckIcon, InstagramIcon } from '../Icons'
import { venuePageSearch, requestVenueClaim } from '../../lib/accountApi'
import { VENUE_COPY, venueForm, venueProblems, venueRequestState } from '../../lib/account'
import { profileErrorCode, profileErrorText, DJ_NOTE_MAX } from '../../lib/profile'
import { normalizeIgHandle, when } from '../../lib/roles'
import { venuePath } from '../../lib/pageUrls'
import { fieldCls } from './ProfileFields'
import ExtraSocials, { saveExtraSocials, useProfileSocials } from './ExtraSocials'
import VenueFields from './VenueFields'

const errText = (e) => { const c = profileErrorCode(e) || e?.code; return VENUE_COPY[c] || profileErrorText(e) }

export default function VenueClaim({ mine, onSent }) {
  const r = mine?.request
  const st = venueRequestState(r)
  if (st === 'pending') {
    return (
      <div className="card p-4 text-sm" data-testid="venue-pending">
        <p className="font-semibold">Venue request sent <span className="ml-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] text-amber-300">Pending</span></p>
        <p className="mt-1 text-gray-400">{r.venue_name || 'Your venue'}{r.ig_handle ? ' · @' + r.ig_handle : ''}{r.created_at ? ' · ' + when(r.created_at) : ''}</p>
        <p className="mt-2 text-gray-400">We check the venue’s Instagram and approve it ourselves, usually within a day or two.</p>
      </div>
    )
  }
  return (
    <>
      {mine?.venues?.length > 0 && (
        <div className="card p-4 text-sm" data-testid="venue-managed">
          <p className="font-semibold text-primary">You manage {mine.venues.length === 1 ? 'a venue page' : mine.venues.length + ' venue pages'}</p>
          {mine.venues.map(v => <Link key={v.venue_id} to={venuePath(v.name)} className="mt-1 flex min-h-[40px] items-center font-medium text-primary">{v.name} →</Link>)}
          <p className="mt-1 text-gray-400">Claim another one below.</p>
        </div>
      )}
      <ClaimForm denied={st === 'denied' ? r : null} onSent={onSent} />
    </>
  )
}

function ClaimForm({ denied, onSent }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState(null)
  const [pick, setPick] = useState(null)        // a venue row, or 'new'
  const [form, setForm] = useState(venueForm(null))
  const [problems, setProblems] = useState({})
  const [ig, setIg] = useState(denied?.ig_handle ? '@' + denied.ig_handle : '')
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
      venuePageSearch(t).then(h => { if (n === seq.current) setHits(h) }, e => { if (n === seq.current) { setHits([]); setError(errText(e)) } })
    }, 250)
    return () => clearTimeout(id)
  }, [q])
  async function send(e) {
    e.preventDefault(); e.stopPropagation()
    // a new venue: its Instagram field in the venue details is the one we check; a listed venue: the field below
    const handle = normalizeIgHandle(pick === 'new' ? form.instagram : ig)
    if (!pick) return setError('Pick your venue, or “It’s not listed”.')
    if (pick === 'new') { const p = venueProblems(form); setProblems(p); if (Object.keys(p).length) return setError('Check the venue details above.') }
    if (!handle) return setError(VENUE_COPY.bad_ig_handle)
    setBusy(true); setError('')
    try { await saveExtraSocials(prof, extra) } catch { /* optional socials never block the request */ }
    try { await requestVenueClaim({ venueId: pick === 'new' ? null : pick.venue_id, newVenue: pick === 'new' ? form : null, igHandle: handle, note: note.trim() || null }); onSent?.() }
    catch (err) {
      const c = profileErrorCode(err) || err?.code
      if (c && c.startsWith('venue_')) setProblems({ [c.replace('venue_', '').replace('ig', 'instagram')]: c })
      setError(errText(err))
    } finally { setBusy(false) }
  }
  return (
    <form onSubmit={send} className="card space-y-3 p-4" data-testid="venue-claim" noValidate>
      {denied && (
        <p className="rounded-control bg-raised/70 px-3 py-2 text-sm text-gray-300" data-testid="venue-denied">
          Your last request wasn’t approved{denied.review_note ? ': “' + denied.review_note + '”' : '.'} You can send a new one.
        </p>
      )}
      {!pick && (
        <div className="space-y-2">
          <label className="block text-sm text-gray-300" htmlFor="venue-search">Find your venue</label>
          <div className="relative">
            <SearchIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
            <input id="venue-search" value={q} onChange={e => setQ(e.target.value)} className={fieldCls + ' pl-9'} placeholder="Venue name or street" autoComplete="off" data-testid="venue-search" />
          </div>
          {hits && hits.length === 0 && <p className="text-sm text-gray-400">No venue with that name yet.</p>}
          {hits && hits.length > 0 && (
            <ul className="overflow-hidden rounded-control ring-1 ring-white/10" data-testid="venue-results">
              {hits.map(h => {
                const taken = h.claimed && !h.mine
                return (
                  <li key={h.venue_id} className="flex items-center gap-3 border-t border-white/10 px-3 py-2 first:border-t-0">
                    <Avatar url={h.logo_url} name={h.name} size={36} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{h.name}</p>
                      <p className="truncate text-[12px] text-gray-400">{[h.address, h.city, h.events + ' event' + (h.events === 1 ? '' : 's')].filter(Boolean).join(' · ')}</p>
                    </div>
                    {h.mine ? <span className="shrink-0 text-[11px] text-primary">Yours</span>
                      : <button type="button" onClick={() => setPick(h)} className="touch shrink-0 rounded-control bg-brand px-3 text-sm font-bold text-brand-fg" data-testid="venue-this-one">{taken ? 'Also mine' : 'This is it'}</button>}
                  </li>
                )
              })}
            </ul>
          )}
          <button type="button" onClick={() => { setPick('new'); setForm(f => ({ ...f, name: q.trim() })) }} className="min-h-[40px] text-sm font-medium text-primary" data-testid="venue-not-listed">It’s not listed: add the venue</button>
        </div>
      )}
      {pick && pick !== 'new' && (
        <div className="flex items-center gap-3 rounded-control bg-raised/70 px-3 py-2">
          <CheckIcon width="16" height="16" className="shrink-0 text-primary" />
          <p className="min-w-0 flex-1 truncate font-medium">{pick.name} <span className="text-[12px] text-gray-400">· {pick.address || pick.city}</span></p>
          <button type="button" onClick={() => setPick(null)} className="shrink-0 text-sm text-gray-400">Change</button>
        </div>
      )}
      {pick && pick !== 'new' && pick.claimed && <p className="text-[12px] text-amber-300">Someone already manages this venue. We’ll check with you both before adding you.</p>}
      {pick === 'new' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between"><p className="text-sm font-semibold">New venue</p><button type="button" onClick={() => setPick(null)} className="text-sm text-gray-400">Search again</button></div>
          <VenueFields form={form} onChange={f => { setForm(f); setError(''); if (Object.keys(problems).length) setProblems(venueProblems(f)) }} problems={problems} idPrefix="claim" />
          <p className="text-[12px] text-gray-500">Add the venue’s Instagram above: we may DM it to check you work there.</p>
        </div>
      )}
      {pick !== 'new' && <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="venue-ig">The venue’s Instagram</label>
        <div className="relative">
          <InstagramIcon width="16" height="16" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
          <input id="venue-ig" value={ig} onChange={e => setIg(e.target.value)} className={fieldCls + ' pl-9'} placeholder="@venuename" autoCapitalize="none" autoComplete="off" data-testid="venue-ig" />
        </div>
        <p className="text-[12px] text-gray-500">We may DM it to check you work there.</p>
      </div>}
      <ExtraSocials profile={prof} value={extra} onChange={setExtra} idPrefix="venue-social" />
      <div className="space-y-1">
        <label className="block text-sm text-gray-300" htmlFor="venue-note">Note (optional)</label>
        <textarea id="venue-note" value={note} onChange={e => setNote(e.target.value.slice(0, DJ_NOTE_MAX))} rows={2} className={fieldCls + ' py-2'} placeholder="Your role at the venue, anything that helps us check" />
      </div>
      {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
      <button type="submit" disabled={busy} className="w-full min-h-[48px] rounded-control bg-brand font-bold text-brand-fg disabled:opacity-60" data-testid="venue-send">{busy ? 'Sending…' : 'Send for approval'}</button>
    </form>
  )
}
