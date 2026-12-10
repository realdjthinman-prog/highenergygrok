// Caption box: prefilled by the backend caption builder (flyer fields only), editable, hashtags toggle (off by
// default), Rebuild, and Copy.
import { copyText } from '../../lib/clipboard'
import { useCopied } from './bits'

const IG_MAX = 2200

export default function CaptionEditor({ value, onChange, edited, hashtags, onHashtags, onRebuild, loading }) {
  const [copied, flash] = useCopied()
  const over = value.length > IG_MAX
  return (
    <div data-testid="as-caption">
      <textarea value={value} onChange={e => onChange(e.target.value)} rows={8} aria-label="Caption"
        placeholder={loading ? 'Building the caption from the flyers…' : 'Pick flyers to build a caption.'}
        className="w-full resize-y rounded-control bg-black/30 p-3 text-base leading-snug text-white ring-1 ring-white/10 placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-brand/60 sm:text-sm" />
      <div className="mt-1 flex items-center justify-between text-[11px] text-gray-500">
        <span>{edited ? 'Edited by you' : 'Built from the flyers only'}</span>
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
        <button type="button" onClick={onRebuild} className="touch rounded-control bg-raised px-3 text-sm">Rebuild</button>
        <button type="button" disabled={!value} onClick={async () => { if (await copyText(value)) flash() }} className="touch rounded-control bg-raised px-3 text-sm disabled:opacity-40">{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  )
}
