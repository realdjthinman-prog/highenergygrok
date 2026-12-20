// Create Event: who this event is posted as. Verified promoters see their promoter name + verified mark and recent venues as
// one-tap pills; verified venues see "Posting for <venue>" and a "Your venue" tag while their own venue is filled in.
import Avatar from './Avatar'
import VerifiedMark from './VerifiedMark'
import { MapPinIcon } from './Icons'
import { recentVenuePills, isOwnVenue, venuePillPatch } from '../lib/creatorDefaults'

export default function CreatorPostingBanner({ kind, pages, form, onPickVenue }) {
  if (kind === 'promoter') {
    const name = pages?.promoter_page?.name
    if (!name) return null
    const pills = recentVenuePills(pages)
    return (
      <div className="mb-3 flex items-center gap-3 rounded-[1.2rem] bg-white/[0.045] px-3 py-2.5 ring-1 ring-white/10" data-testid="posting-as-promoter">
        <Avatar url={pages?.promoter_page?.image_url} name={name} size={40} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold text-white"><span className="truncate">Posting as {name}</span><VerifiedMark roles={['promoter']} size={14} /></p>
          {pills.length > 0 && (
            <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5" data-testid="recent-venues">
              {pills.map(v => (
                <button key={v.name} type="button" onClick={() => onPickVenue?.(venuePillPatch(v))}
                  className={'inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] ring-1 ' + (String(form?.venue || '').trim().toLowerCase() === v.name.toLowerCase() ? 'bg-brand/15 text-brand ring-brand/40' : 'bg-white/[0.06] text-white/75 ring-white/10')}>
                  <MapPinIcon width="11" height="11" /> {v.name}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }
  if (kind === 'venue') {
    const name = pages?.venues?.[0]?.name
    if (!name) return null
    return (
      <div className="mb-3 flex items-center gap-3 rounded-[1.2rem] bg-white/[0.045] px-3 py-2.5 ring-1 ring-white/10" data-testid="posting-for-venue">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand"><MapPinIcon width="18" height="18" /></span>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[15px] font-semibold text-white"><span className="truncate">Posting for {name}</span><VerifiedMark roles={['venue']} size={14} /></p>
          <p className="text-[12px] text-white/55">{isOwnVenue(pages, form) ? 'Venue filled in from your venue page' : 'Tap the venue to change it for an off-site event'}</p>
        </div>
      </div>
    )
  }
  return null
}

export function YourVenueTag({ show }) {
  if (!show) return null
  return <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-brand/15 px-2 text-[11px] text-brand" data-testid="your-venue-tag">✓ Your venue</span>
}
