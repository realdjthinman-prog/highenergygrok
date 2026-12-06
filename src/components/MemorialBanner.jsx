import { Link } from 'react-router-dom'
import { memorialImg, memorialPhoto, memorialPath } from '../lib/memorial'
import MemorialImage from './MemorialImage'

// The memorial banner at the top of the main screen (instead of party cards in the feed). Soft and quiet: the photo,
// the printed wording, the printed life dates, and a tap through to the memorial view.
export default function MemorialBanner({ group }) {
  const photo = memorialImg(memorialPhoto(group), 320)
  const fallback = memorialImg(group.parts?.find(p => p.flyer_url && !p.flyer_url.startsWith('/memorial/'))?.flyer_url || '', 320)
  return (
    <Link to={memorialPath(group.id)} data-testid="memorial-banner"
      className="mx-auto mb-2 flex w-full max-w-xl items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2.5 text-left">
      <MemorialImage sources={[photo, fallback]} alt="" width="48" height="48" draggable="false"
        className="h-12 w-12 shrink-0 rounded-full object-cover object-top ring-1 ring-white/20" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 block font-serif text-[15px] italic leading-tight text-white/90" data-testid="memorial-name">{group.name}</span>
        {group.life_dates && <span className="mt-0.5 block truncate text-[11px] tracking-wide text-white/55" data-testid="memorial-dates">{group.life_dates}</span>}
      </span>
      <span className="shrink-0 text-lg leading-none text-white/40" aria-hidden="true">&rsaquo;</span>
    </Link>
  )
}
