import { useEffect, useRef, useState } from 'react'
import { saveFlyer } from '../lib/shareFlyer'
import { eventTitle } from '../lib/text'
import { CheckIcon, DownloadIcon } from './Icons'

const railBtn = (pressed) =>
  `group relative flex h-9 w-9 items-center justify-center rounded-md transition-all duration-150 active:scale-90 disabled:opacity-40 ${
    pressed ? 'scale-105 bg-[hsl(var(--accent))] text-white shadow-md' : 'bg-muted/30 text-foreground/60 hover:bg-muted/50'
  }`

export function useSaveFlyer(ev) {
  const [state, setState] = useState('idle') // idle | saving | saved | failed
  const [burst, setBurst] = useState(0)
  const t = useRef(0)
  useEffect(() => () => clearTimeout(t.current), [])

  async function save(e) {
    e?.stopPropagation?.()
    if (!ev?.flyer_url || state === 'saving') return
    setState('saving')
    const r = await saveFlyer(ev)
    if (r === 'cancelled') { setState('idle'); return }
    if (r === 'shared' || r === 'downloaded') {
      setState('saved')
      setBurst(b => b + 1)
      clearTimeout(t.current)
      t.current = setTimeout(() => setState('idle'), 1800)
      return
    }
    setState('failed')
    clearTimeout(t.current)
    t.current = setTimeout(() => setState('idle'), 2200)
  }

  return { state, burst, save, available: !!ev?.flyer_url }
}

function Burst({ burst }) {
  if (!burst) return null
  return (
    <span key={burst} aria-hidden="true">
      <span className="burst-ring" />
      {[0, 60, 120, 180, 240, 300].map(a => <span key={a} className="burst-dot" style={{ '--a': `${a}deg` }} />)}
    </span>
  )
}

// variant="rail" sits in the 48px action rail; variant="sheet" is the labelled button on the flyer lightbox.
export default function SaveFlyerButton({ ev, variant = 'rail' }) {
  const { state, burst, save, available } = useSaveFlyer(ev)
  if (!available) return null
  const title = eventTitle(ev)
  const label = state === 'saving'
    ? 'Saving flyer'
    : state === 'saved'
      ? 'Flyer saved'
      : state === 'failed'
        ? 'Couldn’t save flyer'
        : `Save flyer for ${title}`
  const i = { width: 16, height: 16 }

  if (variant === 'sheet') {
    return (
      <button
        type="button"
        onClick={save}
        disabled={state === 'saving'}
        title={label}
        aria-label={label}
        aria-busy={state === 'saving'}
        data-testid="save-flyer"
        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-raised px-4 text-sm font-medium text-white shadow-lg ring-1 ring-white/15 backdrop-blur-xl disabled:opacity-60"
      >
        {state === 'saved' ? <CheckIcon {...i} /> : <DownloadIcon {...i} />}
        {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : state === 'failed' ? 'Couldn’t save' : 'Save flyer'}
      </button>
    )
  }

  return (
    <button
      type="button"
      onClick={save}
      disabled={state === 'saving'}
      title={label}
      aria-label={label}
      aria-busy={state === 'saving'}
      aria-pressed={state === 'saved'}
      data-testid="rail-save-flyer"
      className={`${railBtn(state === 'saved')} ${burst ? 'anim-pop' : ''}`}
    >
      {state === 'saved' ? <CheckIcon {...i} /> : <DownloadIcon {...i} />}
      <Burst burst={burst} />
      <span className="pointer-events-none absolute right-full mr-2 hidden whitespace-nowrap rounded-md bg-black/85 px-2 py-1 text-xs text-white opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:hover)]:block" aria-hidden="true">{label}</span>
    </button>
  )
}
