// Caption box: prefilled by the backend caption builder (flyer fields only), editable, hashtags toggle (off by
// default), a rebuild icon (lit when the flyers or their order changed under a hand-edited caption, or a build failed), and Copy.
import { copyText } from '../../lib/clipboard'
import { pt } from '../../lib/pointerCopy'
import { RefreshIcon } from '../Icons'
import { useCopied } from './bits'

const IG_MAX = 2200

export default function CaptionEditor({ value, onChange, edited, hashtags, onHashtags, onRebuild, loading, stale = false, error = '' }) {
  const [copied, flash] = useCopied()
  const over = value.length > IG_MAX
  return (
    <div data-testid="as-caption">
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={8} aria-label="Caption" aria-busy={loading}
        placeholder={loading ? 'Building the caption from the flyers…' : error ? pt('The caption didn’t build. Tap the refresh icon to retry.') : 'Pick flyers to build a caption.'}
        className={`${loading ? 'opacity-60 ' : ''}w-full resize-y rounded-control bg-black/30 p-3 text-base leading-snug text-white ring-1 ring-white/10 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand/60 sm:text-sm`} />
      {error && <p className="mt-1 text-xs text-red-300" role="alert" data-testid="as-caption-error">{error}</p>}
      <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
        <span className={stale ? 'text-amber-300' : ''}>{edited ? (stale ? 'Edited by you · flyers changed' : 'Edited by you') : stale ? 'Out of date' : 'Built from the flyers only'}</span>
        <span className={over ? 'text-red-300' : ''}>{value.length}/{IG_MAX}{over ? ' (too long for Instagram)' : ''}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className="flex min-h-[44px] flex-1 cursor-pointer items-center gap-2.5 text-sm">
          <span className="relative inline-flex h-6 w-11 shrink-0 items-center">
            <input type="checkbox" role="switch" checked={hashtags} onChange={e => onHashtags(e.target.checked)} className="peer sr-only" />
            <span className="absolute inset-0 rounded-full bg-white/15 transition-colors peer-checked:bg-brand peer-focus-visible:ring-2 peer-focus-visible:ring-brand/60" />
            <span className="absolute left-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform peer-checked:translate-x-5" />
          </span>
          <span title="Built from the venue and lineup names on the flyers">Hashtags</span>
        </label>
        <button type="button" onClick={onRebuild} aria-label="Rebuild the caption from the flyers" title="Rebuild the caption from the flyers" data-testid="as-caption-rebuild" data-stale={stale ? '1' : '0'}
          className={`touch relative rounded-control px-3 ${stale ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60' : 'bg-raised'}`}>
          <RefreshIcon className={`h-5 w-5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          {stale && <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400" aria-hidden="true" />}
        </button>
        <button type="button" disabled={!value} onClick={async () => { if (await copyText(value)) flash() }} className="touch rounded-control bg-raised px-3 text-sm disabled:opacity-40">{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  )
}
