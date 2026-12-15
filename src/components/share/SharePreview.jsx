import { useState } from 'react'
import { pt } from '../../lib/pointerCopy'
import { shareImg } from '../../lib/socialShareApi'
import { InstagramIcon, FacebookIcon, CloseIcon, ChevronRightIcon } from '../Icons'
import { IG_MAX_HASHTAGS, countHashtags, captionLimit, sharePlatformName, itemKey } from '../../lib/socialShare'

// "How it will look" mocks. They are only an approximation of each app (labelled so), built from the same slides and
// caption the share will send. Instagram: every slide is padded to 4:5 with a soft blurred copy of the flyer (never
// cropped). Facebook: the photos as they are, in a Facebook-style grid.

const Avatar = ({ platform, size = 32 }) => {
  const Icon = platform === 'instagram' ? InstagramIcon : FacebookIcon
  return <span className="flex shrink-0 items-center justify-center rounded-full bg-raised text-brand ring-1 ring-white/10" style={{ width: size, height: size }}><Icon width={size * 0.55} height={size * 0.55} /></span>
}

function Padded({ src }) {
  return (
    <span className="relative block h-full w-full overflow-hidden bg-black">
      <img src={src} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-50 blur-xl" draggable="false" />
      <img src={src} alt="" className="relative h-full w-full object-contain" draggable="false" />
    </span>
  )
}

export function InstagramPost({ items, account, caption }) {
  const [at, setAt] = useState(0)
  const n = items.length
  return (
    <div className="mx-auto w-full max-w-[17.5rem] overflow-hidden rounded-xl border border-white/10 bg-black text-[12px]" data-testid="preview-instagram">
      <div className="flex items-center gap-2 px-2.5 py-2"><Avatar platform="instagram" size={26} /><span className="truncate font-semibold">{account || 'your_account'}</span></div>
      <div className="relative aspect-[4/5] w-full">
        <div className="scrollbar-hide flex h-full snap-x snap-mandatory overflow-x-auto" onScroll={e => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
          {items.map((it, i) => <div key={i} className="h-full w-full shrink-0 snap-center"><Padded src={shareImg(it.flyer_url, 640)} /></div>)}
        </div>
        {n > 1 && <span className="absolute right-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">{at + 1}/{n}</span>}
      </div>
      {n > 1 && <div className="flex justify-center gap-1 pt-2" aria-hidden="true">{items.map((_, i) => <i key={i} className={`block h-1.5 w-1.5 rounded-full ${i === at ? 'bg-primary' : 'bg-white/25'}`} />)}</div>}
      <div className="flex items-center gap-3 px-2.5 pt-2 text-white/80" aria-hidden="true">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M12 20s-7.5-4.6-7.5-10A4.5 4.5 0 0 1 12 7.2 4.5 4.5 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10Z" /></svg>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M20 12a8 8 0 0 1-11.7 7L4 20l1.1-4.1A8 8 0 1 1 20 12Z" /></svg>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d="M21 3 10.5 13.5M21 3l-6.5 18-4-7.5L3 9.5 21 3Z" /></svg>
      </div>
      <p className="line-clamp-3 whitespace-pre-line px-2.5 pb-3 pt-1.5 leading-snug text-white/90"><span className="font-semibold">{account || 'your_account'}</span> {caption || <span className="text-gray-500">No caption</span>}</p>
    </div>
  )
}

export function FacebookPost({ items, account, caption }) {
  const n = items.length
  const grid = items.slice(0, 4)
  const more = n > 4 ? n - 4 : 0
  const cls = n === 1 ? 'grid-cols-1' : 'grid-cols-2'
  return (
    <div className="mx-auto w-full max-w-[19rem] overflow-hidden rounded-xl border border-white/10 bg-surface text-[12px]" data-testid="preview-facebook">
      <div className="flex items-center gap-2 px-3 py-2.5"><Avatar platform="facebook_page" size={32} /><div className="min-w-0"><p className="truncate text-[13px] font-semibold">{account || 'Your Page'}</p><p className="text-[11px] text-gray-400">Just now</p></div></div>
      {caption ? <p className="line-clamp-4 whitespace-pre-line px-3 pb-2 text-[13px] leading-snug text-white/90">{caption}</p> : null}
      <div className={`grid gap-0.5 ${cls}`}>
        {grid.map((it, i) => (
          <span key={i} className={`relative block overflow-hidden bg-raised ${n === 1 ? 'aspect-[4/5]' : n === 3 && i === 0 ? 'col-span-2 aspect-[16/10]' : 'aspect-square'}`}>
            <img src={shareImg(it.flyer_url, 480)} alt="" className="h-full w-full object-cover" draggable="false" />
            {more > 0 && i === 3 && <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-2xl font-semibold text-white">+{more}</span>}
          </span>
        ))}
      </div>
      <div className="flex justify-around border-t border-white/10 py-2 text-[12px] text-gray-400" aria-hidden="true"><span>Like</span><span>Comment</span><span>Share</span></div>
    </div>
  )
}

/** Slides in post order, one tap to select, then move or remove. Items keep the order they are listed in. */
export function OrderStrip({ items, onMove, onRemove, disabled, flag = '' }) {
  const [sel, setSel] = useState(0)
  const flagged = flag ? items.findIndex(i => itemKey(i) === flag) : -1
  const at = Math.min(flagged >= 0 ? flagged : sel, items.length - 1)
  return (
    <section aria-label="Slide order" data-testid="order-strip">
      <div className="mb-2 flex items-baseline justify-between px-0.5"><h3 className="text-sm font-semibold">{items.length > 1 ? 'Order' : 'Your flyer'}</h3>{items.length > 1 && <span className="text-xs text-gray-400">{pt('Tap one to move it')}</span>}</div>
      <ul className="scrollbar-hide -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {items.map((it, i) => (
          <li key={it.event_id || it.flyer_key} className="shrink-0">
            <button type="button" onClick={() => setSel(i)} aria-pressed={i === at} aria-label={`Slide ${i + 1}: ${it.title || 'flyer'}`} disabled={disabled}
              className={`relative block h-[84px] w-[67px] overflow-hidden rounded-lg bg-raised ${i === flagged ? 'ring-2 ring-red-400' : i === at && items.length > 1 ? 'ring-2 ring-primary' : 'ring-1 ring-white/15'}`}>
              <img src={shareImg(it.flyer_url, 240)} alt="" className="h-full w-full object-cover" draggable="false" />
              <span className="absolute left-1 top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-black/70 px-1 text-[11px] font-bold text-primary">{i + 1}</span>
            </button>
          </li>
        ))}
      </ul>
      {items[at] && (
        <div className="mt-2 flex items-center gap-2" data-testid="order-controls">
          <p className="min-w-0 flex-1 truncate text-[13px] text-gray-300">{items[at].title}</p>
          {items.length > 1 && (
            <>
              <button type="button" onClick={() => { onMove(at, at - 1); setSel(at - 1) }} disabled={disabled || at === 0} aria-label="Move earlier" className="flex h-11 w-11 items-center justify-center rounded-control bg-raised disabled:opacity-35"><ChevronRightIcon width="18" height="18" className="rotate-180" /></button>
              <button type="button" onClick={() => { onMove(at, at + 1); setSel(at + 1) }} disabled={disabled || at === items.length - 1} aria-label="Move later" className="flex h-11 w-11 items-center justify-center rounded-control bg-raised disabled:opacity-35"><ChevronRightIcon width="18" height="18" /></button>
            </>
          )}
          <button type="button" onClick={() => onRemove(items[at])} disabled={disabled || items.length < 2} aria-label="Remove from this share" className="flex h-11 w-11 items-center justify-center rounded-control bg-raised text-gray-300 disabled:opacity-35"><CloseIcon width="16" height="16" /></button>
        </div>
      )}
    </section>
  )
}

export function CaptionBox({ value, onChange, dflt, platforms, issue, disabled }) {
  const limit = captionLimit(platforms)
  const len = value.length
  const ig = platforms.includes('instagram')
  const tags = countHashtags(value)
  const over = len > limit
  return (
    <section aria-label="Caption" data-testid="caption-box">
      <div className="mb-2 flex items-baseline justify-between px-0.5">
        <h3 className="text-sm font-semibold">Caption</h3>
        {value !== dflt && <button type="button" onClick={() => onChange(dflt)} disabled={disabled} className="min-h-[32px] text-xs font-medium text-primary" data-testid="caption-reset">Reset to the default</button>}
      </div>
      <textarea spellCheck={false} value={value} onChange={e => onChange(e.target.value)} disabled={disabled} rows={7} aria-label="Caption" aria-invalid={!!issue} data-testid="caption"
        placeholder="No caption. Your flyers post on their own."
        className={`w-full resize-y rounded-control bg-raised p-3 text-[15px] leading-snug text-foreground outline-none ring-1 placeholder:text-gray-500 focus:ring-primary/60 ${issue ? 'ring-red-400/60' : 'ring-white/10'}`} />
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-0.5 text-xs">
        <span className="text-gray-400">{value === dflt ? 'Built from your event details only.' : 'Edited. The same caption goes to every account.'}</span>
        <span className="flex items-center gap-3 tabular-nums">
          {ig && <span className={tags > IG_MAX_HASHTAGS ? 'text-red-300' : 'text-gray-400'} data-testid="hashtag-count">{tags}/{IG_MAX_HASHTAGS} hashtags</span>}
          <span className={over ? 'font-semibold text-red-300' : len > limit * 0.9 ? 'text-orange-300' : 'text-gray-400'} data-testid="caption-count">{len.toLocaleString('en-US')} / {limit.toLocaleString('en-US')}</span>
        </span>
      </div>
      {issue && <p className="mt-2 rounded-control border border-red-400/30 bg-red-500/10 p-3 text-[13px] leading-snug text-red-200" role="alert" data-testid="caption-issue">{issue.message}</p>}
    </section>
  )
}
export { sharePlatformName }
