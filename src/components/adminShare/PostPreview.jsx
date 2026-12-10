// Live preview of the post as it would look: a swipeable carousel (scroll-snap), dots, the account line and caption.
// Slides are whole flyers letterboxed on a blur (the backend's composed slide when we have one).
import { useEffect, useRef, useState } from 'react'
import { Letterbox } from './bits'

export default function PostPreview({ items, caption, platform, accountName, size, onSize }) {
  const track = useRef(null)
  const [idx, setIdx] = useState(0)
  const orderKey = items.map(i => i.event.id).join(',')
  useEffect(() => { setIdx(0); track.current?.scrollTo({ left: 0 }) }, [orderKey, platform, size])
  function onScroll() {
    const el = track.current
    if (el) setIdx(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)))
  }
  const go = (d) => { const el = track.current; if (el) el.scrollTo({ left: (idx + d) * el.clientWidth, behavior: 'smooth' }) }
  const ratio = size === 'story' ? '9 / 16' : '4 / 5'
  const handle = platform === 'instagram' ? (accountName || 'your_instagram') : (accountName || 'Your Facebook Page')
  const [more, setMore] = useState(false)
  return (
    <div data-testid="as-preview">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex gap-1 rounded-full bg-white/[0.06] p-1 text-xs ring-1 ring-white/10" role="tablist" aria-label="Slide size">
          {[['feed', 'Feed 4:5'], ['story', 'Story 9:16']].map(([v, l]) => (
            <button key={v} type="button" role="tab" aria-selected={size === v} onClick={() => onSize(v)} className={`min-h-[32px] rounded-full px-3 ${size === v ? 'bg-brand font-semibold text-brand-fg' : 'text-gray-300'}`}>{l}</button>
          ))}
        </div>
        {size === 'story' && <span className="text-[11px] text-gray-500">Story: preview and download only</span>}
      </div>
      <div className={`mx-auto overflow-hidden rounded-2xl bg-black ring-1 ring-white/10 ${size === 'story' ? 'max-w-[260px]' : 'max-w-[420px]'}`}>
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-brand to-amber-700 text-[10px] font-black text-brand-fg">HE</span>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{handle}</span>
          <span className="text-[11px] text-gray-500">{platform === 'instagram' ? (items.length > 1 ? 'Carousel' : 'Post') : (items.length > 1 ? `${items.length} photos` : 'Photo')}</span>
        </div>
        <div className="relative">
          <div ref={track} onScroll={onScroll} className="flex snap-x snap-mandatory overflow-x-auto scrollbar-hide" style={{ scrollBehavior: 'auto', overflowAnchor: 'none' }} aria-roledescription="carousel">
            {items.map((it, i) => (
              <div key={it.event.id} className="w-full shrink-0 snap-center" aria-label={`Slide ${i + 1} of ${items.length}`}>
                <Letterbox url={it.event.flyer_url} slideUrl={size === 'story' ? it.storyUrl : it.slideUrl} ratio={ratio} w={960} eager={i < 2} alt={it.event.title} />
              </div>
            ))}
          </div>
          {items.length > 1 && (
            <>
              <span className="absolute right-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums backdrop-blur">{idx + 1}/{items.length}</span>
              {idx > 0 && <button type="button" onClick={() => go(-1)} aria-label="Previous slide" className="absolute left-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-lg backdrop-blur">‹</button>}
              {idx < items.length - 1 && <button type="button" onClick={() => go(1)} aria-label="Next slide" className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-lg backdrop-blur">›</button>}
            </>
          )}
        </div>
        {items.length > 1 && (
          <div className="flex justify-center gap-1 py-2" aria-hidden="true">
            {items.map((it, i) => <span key={it.event.id} className={`h-1.5 rounded-full transition-all ${i === idx ? 'w-4 bg-brand' : 'w-1.5 bg-white/30'}`} />)}
          </div>
        )}
        {size === 'feed' && caption && (
          <div className="px-3 pb-3 pt-1 text-[13px] leading-snug text-gray-200">
            <p className={`whitespace-pre-line ${more ? '' : 'line-clamp-3'}`}><b className="mr-1">{handle}</b>{caption}</p>
            {!more && caption.split('\n').length > 3 && <button type="button" onClick={() => setMore(true)} className="mt-0.5 text-gray-500">more</button>}
          </div>
        )}
      </div>
    </div>
  )
}
