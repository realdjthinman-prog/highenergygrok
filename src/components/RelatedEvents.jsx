import { cardDateLine, proximityTone } from '../lib/eventTime'
import { eventTitle } from '../lib/text'
import { flyerSrc } from '../lib/flyer'
import { MapPinIcon, UserIcon, CalendarIcon } from './Icons'

// The section under the full-screen card (see lib/related.js): one horizontal rail per reason (same venue, same promoter, same weekend).
// Header = icon + the venue / promoter name / the dates, no other words. The whole flyer shows (object-contain). Tap = that event's card.
const TONE = { past: 'text-muted-foreground', today: 'text-orange-500', tomorrow: 'text-amber-500', week: 'text-yellow-500', later: 'text-foreground/80' }
const ICON = { pin: MapPinIcon, user: UserIcon, cal: CalendarIcon }

export default function RelatedEvents({ rails, now, onPick }) {
  if (!rails.length) return null
  return (
    <div className="pt-[68px]" data-testid="related">
      {rails.map(r => {
        const Icon = ICON[r.icon] || CalendarIcon
        return (
          <section key={r.key} className="mb-4" aria-label={r.label} data-testid={`related-${r.key}`}>
            <h3 className="flex items-center gap-2 px-4 pb-2 text-base font-semibold text-white/90"><Icon width="20" height="20" className="shrink-0 text-primary" /><span className="truncate">{r.label}</span></h3>
            <ul className="flex snap-x scroll-px-4 gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style={{ touchAction: 'pan-x pan-y' }}>
              {r.items.map(e => (
                <li key={e.id} className="w-[148px] shrink-0 snap-start">
                  <button type="button" onClick={() => onPick(e.id)} className="block w-full text-left active:scale-[0.98]" aria-label={`${eventTitle(e)}, ${cardDateLine(e, now)}`} data-testid="related-card">
                    <span className="relative block aspect-[4/5] overflow-hidden rounded-2xl bg-white/5 ring-1 ring-white/10">
                      {e.flyer_url && <img src={flyerSrc(e.flyer_url, { w: 320 })} alt="" loading="lazy" decoding="async" draggable="false" className="h-full w-full object-contain" />}
                    </span>
                    <span className="mt-1.5 line-clamp-2 text-base font-semibold leading-tight">{eventTitle(e)}</span>
                    <span className={`mt-0.5 line-clamp-2 block text-sm font-bold uppercase leading-tight tracking-wide ${TONE[proximityTone(e, now)]}`}>{cardDateLine(e, now)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
