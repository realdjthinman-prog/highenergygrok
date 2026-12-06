import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { loadMemorial } from '../lib/events'
import { memorialImg, memorialPhoto, memorialPath } from '../lib/memorial'
import { formatDay, formatTimeRange } from '../lib/eventTime'
import { directionsUrl } from '../lib/maps'
import { downloadIcs } from '../lib/calendar'
import { shareLink } from '../lib/share'
import { showToast } from '../lib/toast'
import MemorialImage from '../components/MemorialImage'
import { CalendarPlusIcon, MapPinIcon, ShareIcon } from '../components/Icons'

// One memorial: the honoree as printed, then every part (nine night, viewing, service, repass ...) in date / time order,
// each with its own date, time, place, directions, printed details and Add to calendar. No tickets, prices, promoters or DJ chips.
export default function MemorialView() {
  const { id } = useParams()
  const [state, setState] = useState({ loading: true, group: null, parts: [], error: '' })
  useEffect(() => {
    let live = true
    loadMemorial(id).then(r => { if (live) setState({ loading: false, ...r }) })
    return () => { live = false }
  }, [id])

  const { loading, group, parts, error } = state
  if (loading) return <div className="mx-auto max-w-xl px-4 pt-6" aria-busy="true"><div className="skeleton h-40 w-full" /></div>
  if (error || !group) {
    return (
      <div className="mx-auto max-w-xl px-4 pt-10 text-center">
        <p className="mb-4 text-muted-foreground">This memorial could not be found.</p>
        <Link to="/" className="text-brand underline">Back to events</Link>
      </div>
    )
  }

  const photo = memorialImg(memorialPhoto(group, parts), 960)
  const fallback = memorialImg(parts.find(p => p.flyer_url && !p.flyer_url.startsWith('/memorial/'))?.flyer_url || '', 960)
  const share = async () => {
    const url = `${window.location.origin}${memorialPath(group.id)}`
    const text = [group.name, group.life_dates].filter(Boolean).join('\n')
    const r = await shareLink({ title: group.name, text, url, copyText: `${text}\n${url}` })
    if (r === 'copied') showToast({ text: 'Link copied', ms: 2500 })
  }

  return (
    <div className="mx-auto max-w-xl px-4 pb-28 pt-4" data-testid="memorial-view">
      <header className="text-center">
        <MemorialImage sources={[photo, fallback]} alt={group.name} className="mx-auto max-h-[52vh] w-auto rounded-2xl object-contain ring-1 ring-white/10" data-testid="memorial-photo" />
        <h1 className="mt-4 font-serif text-2xl italic leading-snug text-white/90">{group.name}</h1>
        {group.life_dates && <p className="mt-1 text-sm tracking-wide text-white/60">{group.life_dates}</p>}
        {group.details && <p className="mt-3 whitespace-pre-line text-sm text-white/70" data-testid="memorial-details">{group.details}</p>}
        <button type="button" onClick={share} className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/15 px-4 text-sm text-white/80" data-testid="memorial-share">
          <ShareIcon width="16" height="16" /> Share
        </button>
      </header>

      <ol className="mt-6 space-y-3">
        {parts.map(p => {
          const when = [formatDay(p.event_date), formatTimeRange(p.start_time, p.end_time)].filter(Boolean).join(' · ')
          const map = directionsUrl(p)
          return (
            <li key={p.id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4" data-testid="memorial-part">
              <p className="text-[11px] uppercase tracking-wider text-white/50">{when}</p>
              <h2 className="mt-1 text-base font-semibold text-white/90">{p.title}</h2>
              {(p.venue || p.venue_address) && (
                map ? (
                  <a href={map} target="_blank" rel="noopener noreferrer" className="mt-1 flex items-start gap-1.5 text-sm text-white/75 underline-offset-2 hover:underline" data-testid="memorial-directions">
                    <MapPinIcon width="15" height="15" className="mt-0.5 shrink-0" />
                    <span>{[p.venue, p.venue_address].filter(Boolean).join(' · ')}</span>
                  </a>
                ) : <p className="mt-1 text-sm text-white/75">{p.venue}</p>
              )}
              {p.description && <p className="mt-2 whitespace-pre-line text-sm text-white/65">{p.description}</p>}
              <button type="button" onClick={() => downloadIcs(p)} className="mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-white/15 px-3 text-xs text-white/75" data-testid="memorial-calendar">
                <CalendarPlusIcon width="15" height="15" /> Add to calendar
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
