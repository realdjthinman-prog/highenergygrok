import { useState } from 'react'
import { Link } from 'react-router-dom'
import { starterSteps, showStarter, readDismissed, writeDismissed } from '../lib/creatorPolish'
import { CheckIcon, CloseIcon } from './Icons'

const store = () => { try { return window.localStorage } catch { return null } }

/** The four-step starter on /me/events, worked out from the creator's real events. Dismissible (localStorage); gone once all four are done. */
export default function CreatorStarter({ events, stats, canCreate, isAdmin }) {
  const [dismissed, setDismissed] = useState(() => readDismissed(store()))
  if (!Array.isArray(events)) return null   // still loading
  const s = starterSteps(events, stats)
  if (!showStarter({ canCreate, isAdmin, eventCount: events.filter((e) => e.status !== 'removed' && !e.removed_at).length, dismissed, complete: s.complete })) return null
  const next = s.steps.find((x) => !x.done)
  return (
    <section className="card p-4" aria-label="Get started" data-testid="creator-starter">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-base font-bold">Get your first event rolling</p>
          <p className="mt-0.5 text-xs text-gray-400">{s.done} of {s.total} done</p>
        </div>
        <button type="button" onClick={() => { writeDismissed(store()); setDismissed(true) }} aria-label="Hide checklist" data-testid="starter-dismiss" className="-mr-2 -mt-2 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white/60"><CloseIcon width="16" height="16" /></button>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true"><div className="h-full rounded-full bg-brand transition-all" style={{ width: (s.done / s.total) * 100 + '%' }} /></div>
      <ol className="mt-3 space-y-2">
        {s.steps.map((x) => (
          <li key={x.id} className="flex items-start gap-3" data-testid={'starter-' + x.id} data-done={x.done ? '1' : '0'}>
            <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${x.done ? 'bg-brand text-brand-fg' : 'ring-1 ring-white/25'}`} aria-hidden="true">{x.done && <CheckIcon width="13" height="13" />}</span>
            <div className="min-w-0 flex-1">
              <p className={`text-sm ${x.done ? 'text-gray-500 line-through' : 'font-medium text-foreground'}`}>{x.label}</p>
              {!x.done && x.hint && x === next && <p className="text-xs text-gray-400">{x.hint}</p>}
            </div>
            {!x.done && x.to && <Link to={x.to} className="touch shrink-0 rounded-control bg-brand px-3 text-xs font-bold text-brand-fg">Go</Link>}
          </li>
        ))}
      </ol>
    </section>
  )
}
