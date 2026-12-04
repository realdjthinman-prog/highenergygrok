import { useEffect, useRef, useState } from 'react'
import {
  eventStatus, relativeLabel, formatDay, formatTimeRange, formatPrice, mapsUrl, dateKey, todayKey, dayDiff, seriesLabel,
} from '../lib/eventTime'
import { eventTitle, calmTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { externalUrl } from '../lib/url'
import { entertainersOf } from '../lib/follow'
import { useFlyerAccent } from '../lib/useAccent'
import EntertainerChip from './EntertainerChip'
import ActionRail from './ActionRail'
import { MapPinIcon, StarIcon } from './Icons'

const STATUS = {
  past: { text: 'Past', chip: 'bg-white/[0.08] text-gray-300' },
  live: { text: 'Happening now', chip: 'bg-red-500 text-white' },
  upcoming: { text: 'Upcoming', chip: 'bg-emerald-500/15 text-emerald-300' },
}

// Date colour mirrors the original's "proximity" cue: tonight orange, tomorrow amber, this week yellow, else gold.
function dateColor(ev, status, now) {
  if (status === 'past') return 'text-gray-400'
  if (status === 'live') return 'text-red-400'
  const diff = dayDiff(todayKey(ev.event_tz || 'America/Detroit', now), dateKey(ev.event_date))
  if (diff === 0) return 'text-orange-400'
  if (diff === 1) return 'text-amber-400'
  if (diff <= 7) return 'text-yellow-300'
  return 'text-brand'
}

const categoryLabel = (c) => {
  const s = String(c || '').replace(/_/g, ' ').trim()
  return !s || s === 'nightlife' ? '' : s[0].toUpperCase() + s.slice(1)
}

function useFlash(ms = 1800) {
  const [on, setOn] = useState(false)
  const [burst, setBurst] = useState(0)
  const t = useRef(0)
  useEffect(() => () => clearTimeout(t.current), [])
  return [on, burst, () => { setOn(true); setBurst(b => b + 1); clearTimeout(t.current); t.current = setTimeout(() => setOn(false), ms) }]
}

// One event as its own ID card: accent edge, status/category header, flyer with the action rail beside it, a title
// strip, then the facts. Calm sentence-case type throughout.
export default function EventSlide({
  ev, now, selected, follows, shareCue, onToggleFollow, onToggleAll, onShare, onCalendar, onOpenFlyer,
}) {
  const status = eventStatus(ev, now)
  const st = STATUS[status]
  const rel = relativeLabel(ev, status, now)
  const title = eventTitle(ev)
  const entertainers = entertainersOf(ev)
  const followedN = entertainers.filter(e => follows.has(e.key)).length
  const followed = entertainers.filter(e => follows.has(e.key))
  const accent = useFlyerAccent(flyerSrc(ev.flyer_url, { w: 400 }))
  const tiers = Array.isArray(ev.ticket_pricing_tiers) ? ev.ticket_pricing_tiers.filter(t => t && (t.name || t.price != null)) : []
  let prices = tiers.map(t => [t.name, formatPrice(t.price)].filter(Boolean).join(' ')).join(' · ')
  if (!prices && ev.ticket_price != null && ev.ticket_price !== '') prices = Number(ev.ticket_price) === 0 ? 'Free entry' : `Entry ${formatPrice(ev.ticket_price)}`
  const ticketUrl = externalUrl(ev.ticket_url)
  const time = formatTimeRange(ev.start_time, ev.end_time)
  const place = [ev.city, ev.state].filter(Boolean).join(', ')
  const address = [ev.venue_address, place].filter(Boolean).join(', ')
  const cancelled = ev.status === 'cancelled' || ev.status === 'postponed'
  const category = categoryLabel(ev.category)
  const src = flyerSrc(ev.flyer_url, { w: 700 })

  const [expanded, setExpanded] = useState(false)
  const [shareDone, shareBurst, flashShare] = useFlash()
  const [calDone, calBurst, flashCal] = useFlash()
  const [followBurst, setFollowBurst] = useState(0)

  async function share() {
    const r = await onShare(ev)
    if (r === 'shared' || r === 'copied') flashShare()
  }
  const allFollowed = entertainers.length > 0 && followedN === entertainers.length
  const followLabel = allFollowed
    ? `Following ${entertainers.length === 1 ? entertainers[0].name : `${entertainers.length} entertainers`}. Tap to unfollow`
    : `Follow ${entertainers.length === 1 ? entertainers[0].name : `all ${entertainers.length} entertainers`}`

  return (
    <article
      aria-label={`${title}, ${st.text}`}
      data-status={status}
      data-testid="event-slide"
      style={{ '--accent': `${accent.h} ${accent.s}% ${accent.l}%`, '--accent-text': `${accent.h} ${Math.min(accent.s, 80)}% 74%`, '--accent-fg': accent.fg }}
      className="relative mx-auto max-w-[34rem] overflow-hidden rounded-[1.75rem] bg-surface ring-1 ring-white/10 shadow-[0_22px_44px_-20px_rgba(0,0,0,0.9)]"
    >
      {/* accent edge + a faint wash of the flyer's colour */}
      <div className="h-1 w-full bg-gradient-to-r from-[hsl(var(--accent))] via-[hsl(var(--accent)/0.45)] to-transparent" aria-hidden="true" />
      <div className="pointer-events-none absolute inset-x-0 top-1 h-40 bg-[radial-gradient(90%_100%_at_50%_0%,hsl(var(--accent)/0.16),transparent)]" aria-hidden="true" />

      <div className="relative p-3 sm:p-4">
        <div className="mb-2.5 flex items-center justify-between gap-2 px-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className={`rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${st.chip} ${status === 'live' ? 'animate-pulse' : ''}`} data-testid="status-chip">{st.text}</span>
            {rel && status !== 'live' && <span className="truncate text-xs text-gray-400">{rel}</span>}
          </div>
          {followed.length > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[hsl(var(--accent-text))]" data-testid="following-badge">
              <StarIcon width="12" height="12" /> You follow {followed.length === 1 ? followed[0].name.split(' ')[0] : followed.length}
            </span>
          ) : category && <span className="shrink-0 text-xs text-gray-500">{category}</span>}
        </div>

        <div className="flex items-stretch gap-2">
          <button
            type="button"
            onClick={() => ev.flyer_url && onOpenFlyer(ev)}
            className="relative flex min-w-0 flex-1 cursor-zoom-in items-center justify-center rounded-2xl bg-black/35 p-1 ring-1 ring-white/10"
            aria-label={`View flyer for ${title}`}
          >
            {src ? (
              <img src={src} alt="" loading="lazy" draggable="false" className={`block h-auto max-h-[21rem] w-full rounded-xl object-contain ${status === 'past' ? 'opacity-85' : ''}`} />
            ) : (
              <span className="flex aspect-[4/5] w-full items-center justify-center rounded-xl bg-[hsl(var(--accent)/0.12)] text-xs text-gray-500">No flyer</span>
            )}
            {cancelled && (
              <span className={`absolute inset-x-3 top-3 rounded-md px-3 py-1.5 text-center text-sm font-semibold capitalize ${ev.status === 'cancelled' ? 'bg-red-600 text-white' : 'bg-amber-500 text-black'}`}>{ev.status}</span>
            )}
          </button>
          <ActionRail
            title={title}
            canFollow={entertainers.length > 0}
            followAll={allFollowed}
            followSome={followedN > 0 && !allFollowed}
            followLabel={followLabel}
            shareDone={shareDone}
            shareBurst={shareBurst}
            cue={shareCue}
            calDone={calDone}
            calBurst={calBurst}
            followBurst={followBurst}
            expanded={expanded}
            upcoming={status !== 'past'}
            onShare={share}
            onFollow={() => { onToggleAll(ev, entertainers); setFollowBurst(b => b + 1) }}
            onCalendar={() => { onCalendar(ev); flashCal() }}
            onInfo={() => setExpanded(v => !v)}
          />
        </div>

        <div className="mt-3 rounded-xl bg-white/[0.06] px-3 py-2">
          <h2 className="text-lg font-semibold leading-snug tracking-tight text-balance break-words line-clamp-2">{title}</h2>
          {ev.promoter && <p className="truncate text-xs text-gray-400">Presented by {ev.promoter}</p>}
        </div>

        {ev.description && <p className={`mt-2.5 px-1 text-sm leading-relaxed text-gray-300 ${expanded ? '' : 'line-clamp-2'}`}>{ev.description}</p>}
        {expanded && ev.special_details && <p className="mt-2 px-1 text-sm leading-relaxed text-gray-300">{ev.special_details}</p>}
        <div className="mx-1 mt-3 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent" aria-hidden="true" />

        <div className="space-y-2 px-1 pt-3">
          <p className={`text-base font-semibold leading-snug ${dateColor(ev, status, now)}`} data-testid="slide-date">
            {[formatDay(ev.event_date, now), time].filter(Boolean).join(' at ')}
          </p>
          {seriesLabel(ev) && <p className="-mt-1.5 text-xs text-gray-400" data-testid="series-label">{seriesLabel(ev)}</p>}

          {(ev.venue || address) && (
            <div>
              {ev.venue && <p className="break-words text-sm font-medium">{calmTitle(ev.venue)}</p>}
              <a
                href={mapsUrl(ev.venue, ev.venue_address, ev.city, ev.state)}
                target="_blank"
                rel="noopener noreferrer"
                className="-my-2.5 inline-flex min-h-[44px] items-center gap-1 break-words text-sm text-gray-400 underline decoration-white/20 underline-offset-2"
              >
                <MapPinIcon width="14" height="14" className="shrink-0" /> {address || 'Open map'}
              </a>
            </div>
          )}

          {entertainers.length > 0 && (
            <div className="flex flex-wrap gap-x-1.5 pt-1" data-testid="entertainers">
              {entertainers.map(e => (
                <EntertainerChip key={e.key} name={e.name} following={follows.has(e.key)} onToggle={() => { onToggleFollow(e); }} />
              ))}
            </div>
          )}

          {(prices || ev.age_restriction || ev.dress_code || ticketUrl) && (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-gray-400">
              {[prices, ev.age_restriction, ev.dress_code].filter(Boolean).join(' · ')}
              {ticketUrl && (
                <a href={ticketUrl} target="_blank" rel="noopener noreferrer" className="-my-2.5 inline-flex min-h-[44px] items-center underline decoration-white/20 underline-offset-2" data-testid="tickets-link">Tickets ↗</a>
              )}
            </p>
          )}
        </div>
      </div>
    </article>
  )
}
