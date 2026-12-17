// "Use AI to help design a flyer" (Create from details, and Edit -> Flyers). The event's details fill the brief by themselves; the
// creator picks a style, may add a vibe note, then previews, regenerates, or swaps in their own upload. The server does the work
// (POST /api/social/design-flyer, api/_lib/flyerDesigner.js) and returns the stored flyer; nothing is posted until the creator saves.
import { useMemo, useRef, useState } from 'react'
import { DESIGN_PRESETS, DEFAULT_PRESET, MAX_NOTE } from '../lib/flyerDesignerPresets'
import { designSummary, designBlocker } from '../lib/flyerDesignContext'
import { requestFlyerDesign } from '../lib/flyerDesignApi'

export default function FlyerDesigner({ context, design, onDesigned, onUploadOwn, uploadLabel = 'Use my own flyer instead', title = 'Use AI to help design a flyer', testid = 'flyer-designer', resultActions = null }) {
  const [preset, setPreset] = useState(design?.preset || DEFAULT_PRESET)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const abortRef = useRef(null)
  const body = useMemo(() => ({ ...context, preset, note: note.trim() || undefined }), [context, preset, note])
  const blocker = designBlocker(body)
  const using = designSummary(body)

  async function run() {
    if (busy || blocker) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setBusy(true); setError('')
    try {
      const out = await requestFlyerDesign(body, { signal: ctrl.signal })
      onDesigned?.({ ...out, preset: out.preset || preset })
    } catch (e) {
      if (e?.name !== 'AbortError') setError(e?.message || 'The flyer could not be designed. Try again.')
    } finally {
      if (abortRef.current === ctrl) setBusy(false)
    }
  }

  return (
    <section className="rounded-[1.4rem] bg-white/[0.045] p-4 ring-1 ring-white/10" data-testid={testid}>
      {title && <h3 className="mb-3 flex items-center gap-2 text-[15px] font-semibold text-white">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-brand" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z" /></svg>
        {title}
      </h3>}
      {design?.url && (
        <div className="overflow-hidden rounded-xl bg-black/30 ring-1 ring-white/10" data-testid="designed-flyer">
          <img src={design.url} alt="Your AI-designed flyer" className={'mx-auto max-h-[46dvh] w-auto object-contain transition-opacity ' + (busy ? 'opacity-40' : '')} />
        </div>
      )}
      {design?.url && resultActions && <div className="mt-3">{resultActions}</div>}
      <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-white/50">Style</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Flyer style">
        {DESIGN_PRESETS.map(p => (
          <button key={p.key} type="button" role="radio" aria-checked={preset === p.key} onClick={() => setPreset(p.key)} disabled={busy} data-testid={'preset-' + p.key}
            className={'rounded-xl p-2.5 text-left ring-1 transition ' + (preset === p.key ? 'bg-brand/15 ring-brand' : 'bg-white/[0.03] ring-white/10 hover:ring-white/25')}>
            <span className="flex gap-1" aria-hidden="true">{p.swatch.map(c => <span key={c} className="h-3 w-3 rounded-full ring-1 ring-white/20" style={{ background: c }} />)}</span>
            <span className="mt-1.5 block text-[13px] font-semibold text-white">{p.label}</span>
            <span className="block text-[11px] leading-snug text-white/50">{p.blurb}</span>
          </button>
        ))}
      </div>
      <label className="mt-3 block text-xs font-semibold uppercase tracking-wide text-white/50" htmlFor={testid + '-note'}>Vibe note (optional)</label>
      <textarea id={testid + '-note'} value={note} onChange={e => setNote(e.target.value.slice(0, MAX_NOTE))} rows={2} disabled={busy} data-testid="designer-note"
        placeholder="e.g. pink and gold, roses, rooftop at sunset"
        className="mt-1.5 w-full resize-none rounded-xl bg-black/30 px-3 py-2 text-sm text-white placeholder:text-white/30 ring-1 ring-white/10 focus:outline-none focus:ring-brand" />
      {using.length > 0 && <p className="mt-2 text-xs text-white/45" data-testid="designer-using">Using: {using.join(' · ')}</p>}
      {blocker && <p className="mt-2 text-xs text-amber-300" data-testid="designer-blocker">{blocker}</p>}
      {error && <p className="mt-2 text-sm text-red-400" role="alert" data-testid="designer-error">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={run} disabled={busy || !!blocker} data-testid="designer-run"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-control bg-brand px-4 text-sm font-bold text-brand-fg disabled:opacity-50">
          {busy && <span className="block h-4 w-4 animate-spin rounded-full border-2 border-brand-fg border-t-transparent" aria-hidden="true" />}
          {busy ? 'Designing… about 20 seconds' : design?.url ? 'Regenerate' : 'Design my flyer'}
        </button>
        {onUploadOwn && (
          <button type="button" onClick={onUploadOwn} disabled={busy} data-testid="designer-upload-own"
            className="inline-flex min-h-[44px] items-center rounded-control px-4 text-sm font-medium text-white ring-1 ring-white/20 hover:ring-white/40">{uploadLabel}</button>
        )}
      </div>
      <p className="mt-2 text-[11px] text-white/35">AI-designed flyers show a small “AI flyer” tag on the event.</p>
    </section>
  )
}
