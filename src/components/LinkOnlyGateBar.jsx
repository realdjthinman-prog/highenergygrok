// Creator-only "Link-only · Add [missing] to list publicly ›" bar (Frame 2).
// Shown only to the event's owner / admin when any of title, date, or venue is missing.
import { linkOnlyGateText, firstMissingSection } from '../lib/publicGate'
import { LinkIcon, ChevronRightIcon } from './Icons'

export default function LinkOnlyGateBar({ ev, canEdit = false, onEdit, className = '' }) {
  if (!canEdit || !ev) return null
  const text = linkOnlyGateText(ev)
  if (!text) return null
  return (
    <button
      type="button"
      onClick={() => onEdit?.(ev, firstMissingSection(ev))}
      data-testid="link-only-gate-bar"
      className={`flex w-full items-center gap-2 rounded-full border border-brand/35 bg-black/75 px-3.5 py-2 text-left text-[13px] shadow-sm backdrop-blur-md transition active:scale-[0.99] ${className}`}
    >
      <LinkIcon width="14" height="14" className="shrink-0 text-brand" aria-hidden="true" />
      <span className="shrink-0 font-semibold text-brand">Link-only</span>
      <span className="text-white/35" aria-hidden="true">·</span>
      <span className="min-w-0 flex-1 truncate text-white/85">{text}</span>
      <ChevronRightIcon width="16" height="16" className="shrink-0 text-white/45" aria-hidden="true" />
    </button>
  )
}
