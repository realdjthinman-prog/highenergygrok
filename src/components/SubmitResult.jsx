import { useState } from 'react'
import { describeResult, diffRows } from '../lib/submitResult'
import { flyerSrc } from '../lib/flyer'

export function DiffTable({ diff }) {
  const rows = diffRows(diff)
  if (!rows.length) return null
  return (
    <table className="w-full text-left text-sm" data-testid="diff-table">
      <thead className="text-xs text-gray-400"><tr><th className="py-1 pr-2 font-normal">Field</th><th className="py-1 pr-2 font-normal">Now</th><th className="py-1 font-normal">This flyer</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-t border-white/10 align-top">
            <td className="py-1.5 pr-2 text-gray-300">{r.label}</td>
            <td className="py-1.5 pr-2 text-gray-400">{r.kind === 'change' ? <s>{r.before}</s> : r.before}</td>
            <td className={`py-1.5 ${r.kind === 'change' ? 'font-semibold text-amber-300' : 'text-brand'}`}>{r.after}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// The answer to an upload that matched an existing event: duplicate / nothing new / pending / ask (with the diff).
export default function SubmitResult({ result, busy, onChoose, onCancel, onOpen, onReread }) {
  const d = describeResult(result)
  const [choice, setChoice] = useState(d.preselect || '')
  const ev = result?.event
  return (
    <section className={`card space-y-3 p-4 ${d.tone === 'ask' ? 'ring-2 ring-amber-400/60' : ''}`} aria-label={d.title} data-testid="submit-result">
      <div className="flex gap-3">
        {ev?.flyer_url && <img src={flyerSrc(ev.flyer_url, { w: 320 })} alt="" className="h-20 w-16 shrink-0 rounded-md object-cover" />}
        <div className="min-w-0">
          <h2 className="font-display text-lg font-bold">{d.title}</h2>
          {ev?.title && <p className="truncate text-sm text-gray-400">{ev.title}{ev.event_date ? ` · ${String(ev.event_date).slice(0, 10)}` : ''}</p>}
          {d.body && <p className="mt-1 text-sm text-gray-300">{d.body}</p>}
        </div>
      </div>
      <DiffTable diff={result?.diff} />
      {d.choices?.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="sr-only">What should happen?</legend>
          {d.choices.map(c => (
            <label key={c.value} className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-control px-3 ${choice === c.value ? 'bg-brand/15 ring-1 ring-brand' : 'bg-raised'}`}>
              <input type="radio" name="flyer-choice" value={c.value} checked={choice === c.value} onChange={() => setChoice(c.value)} />
              <span className="text-sm">{c.label}</span>
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        {d.choices?.length > 0 && (
          <button type="button" disabled={!choice || busy} onClick={() => onChoose(choice)} className="min-h-[48px] flex-1 rounded-control bg-brand px-4 font-bold text-brand-fg disabled:opacity-50">
            {busy ? 'Saving…' : 'Continue'}
          </button>
        )}
        {(d.links || []).includes('open') && result?.event_id && <button type="button" onClick={() => onOpen(result.event_id)} className="min-h-[48px] rounded-control bg-raised px-4">Open the event</button>}
        {(d.links || []).includes('reread') && result?.event_id && <button type="button" onClick={() => onReread(result.event_id)} className="min-h-[48px] rounded-control bg-raised px-4">Re-read this flyer</button>}
        <button type="button" onClick={onCancel} className="min-h-[48px] rounded-control bg-raised px-4">{d.cancel ? 'Cancel' : 'Done'}</button>
      </div>
    </section>
  )
}
