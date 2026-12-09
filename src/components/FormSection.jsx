import { useEffect, useId, useState } from 'react'

// One collapsible block of a form. Closed: the title, a one-line summary of the current values and a chevron. Tap to open and
// edit. `problem` (a missing required value or a validation error) opens it by itself and keeps it open; `check` shows a small
// "Check" tag on a closed section whose value the flyer reading was unsure about. The children are only rendered while open,
// so the page stays short; the form state lives in the parent and is not lost when a section closes.
export default function FormSection({ id, title, summary, problem = false, check = false, defaultOpen = false, children, className = '' }) {
  const [open, setOpen] = useState(defaultOpen || problem)
  const uid = useId()
  useEffect(() => { if (problem) setOpen(true) }, [problem])
  const shown = open || problem
  return (
    <section className={`rounded-control bg-surface ring-1 ${problem ? 'ring-red-400/70' : 'ring-white/10'} ${className}`} data-testid={`section-${id}`} data-open={shown ? 'true' : 'false'}>
      <h3 className="m-0">
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={shown} aria-controls={`${uid}-body`}
          className="flex min-h-[48px] w-full items-center gap-3 px-3 py-2 text-left">
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium text-gray-400">{title}{problem && <span className="ml-2 text-red-400">Needs attention</span>}{!problem && check && <span className="ml-2 rounded-full bg-amber-500/20 px-2 py-0.5 text-amber-300" data-testid={`check-${id}`}>Check</span>}</span>
            {!shown && <span className={`block truncate text-sm ${/^Not set$/.test(summary || '') ? 'text-gray-500' : 'text-white'}`} data-testid={`summary-${id}`}>{summary}</span>}
          </span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            className={`shrink-0 text-gray-400 transition-transform ${shown ? 'rotate-180' : ''}`}><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </h3>
      {shown && <div id={`${uid}-body`} role="region" aria-label={title} className="space-y-3 px-3 pb-3">{children}</div>}
    </section>
  )
}
