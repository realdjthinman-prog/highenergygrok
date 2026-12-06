import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { loadMemorial } from '../lib/events'
import { memorialImg, memorialPhoto, memorialPath, partFlyer, uniquePartFlyers, sameFlyer } from '../lib/memorial'
import { dateLines, formatDateRange, formatTimeRange, isMultiDate } from '../lib/eventTime'
import { knownFlyerSize } from '../lib/flyerRatio'
import { directionsUrl } from '../lib/maps'
import { downloadIcs } from '../lib/calendar'
import { shareLink } from '../lib/share'
import { showToast } from '../lib/toast'
import MemorialImage from '../components/MemorialImage'
import MemorialFlyerViewer from '../components/MemorialFlyerViewer'
import { CalendarPlusIcon, MapPinIcon, ShareIcon } from '../components/Icons'

const THUMB_W = 88

// One memorial: the honoree as printed, then every part (nine night, viewing, service, repass ...) in date / time order,
// each with its own date, time, place, directions, printed details and Add to calendar. No tickets, prices, promoters or DJ chips.
// A section with its own flyer (not the program photo already in the header) shows a small thumbnail; tap opens a
// full-screen viewer you can swipe through the group's flyers in section order.
export default function MemorialView() {
  const { id } = useParams()
  const [state, setState] = useState({ loading: true, group: null, parts: [], error: '' })
  const [viewer, setViewer] = useState(null)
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
  const flyers = uniquePartFlyers(parts, group)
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
          // a part that spans several dates reads 'Sun, Dec 6 – Mon, Dec 7' with each date's label and time below (the range, then the parts)
          const partLines = dateLines(p)
          const when = [formatDateRange(p), isMultiDate(p) && partLines.length ? '' : formatTimeRange(p.start_time, p.end_time)].filter(Boolean).join(' · ')
          const map = directionsUrl(p)
          const thumbUrl = partFlyer(p, group, parts)
          const flyerIndex = thumbUrl ? flyers.findIndex(f => sameFlyer(f.flyer_url, thumbUrl)) : -1
          const ratio = knownFlyerSize(p).ratio
          return (
            <li key={p.id} className="flex gap-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4" data-testid="memorial-part">
              {thumbUrl && flyerIndex >= 0 && (
                <button
                  type="button"
                  onClick={() => setViewer(flyerIndex)}
                  className="shrink-0 self-start overflow-hidden rounded-lg ring-1 ring-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/60"
                  style={{ width: THUMB_W, aspectRatio: ratio }}
                  aria-label={`View flyer for ${p.title}`}
                  data-testid="memorial-flyer-thumb"
                >
                  <img
                    src={memorialImg(thumbUrl, 320)}
                    alt=""
                    width={THUMB_W}
                    height={Math.round(THUMB_W / ratio)}
                    className="h-full w-full object-contain bg-black/40"
                    loading="lazy"
                  />
                </button>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wider text-white/50">{when}</p>
                {partLines.length > 0 && <ul className="mt-0.5 space-y-0.5 text-[11px] text-white/50" data-testid="memorial-part-dates">{partLines.map((l, i) => <li key={`${l.date}-${i}`}>{[l.day, l.label, l.time].filter(Boolean).join(' · ')}</li>)}</ul>}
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
              </div>
            </li>
          )
        })}
      </ol>
      {viewer !== null && flyers.length > 0 && (
        <MemorialFlyerViewer items={flyers} index={viewer} onClose={() => setViewer(null)} />
      )}
    </div>
  )
}
