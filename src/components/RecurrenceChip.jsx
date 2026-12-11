import { RefreshIcon } from './Icons'

// "🔁 Every Sunday": the same small line SeriesNav shows for a linked series, for an event whose flyer (or stored cadence) says it
// repeats. The text comes from lib/recurrence.js (never guessed); empty label -> nothing.
export default function RecurrenceChip({ label, className = '', testid = 'recurrence-chip' }) {
  if (!label) return null
  return (
    <span className={`inline-flex items-center gap-1 text-xs text-gray-400 ${className}`} data-testid={testid}>
      <RefreshIcon width="13" height="13" aria-hidden="true" /> {label}
    </span>
  )
}
