// The dates of one event that is printed on several dates (a funeral program: viewing Sunday, service Monday): one row per printed
// date with its own start / end time and the label exactly as printed. The event runs from the earliest to the latest row.
// Used by the post form and the edit form; the rows live in form.dates (see lib/myEvents.js: effectiveForm, addDateRow, removeDateRow).
const input = 'mt-1 w-full min-h-[44px] rounded-control bg-raised px-3 text-base'

export default function DateRowsEditor({ rows, onChange, onAdd, onRemove, error, flag = false }) {
  return (
    <fieldset className="text-sm" data-testid="dates-list">
      <legend className="text-gray-400">Dates (the event runs from the earliest to the latest)</legend>
      {rows.map((r, i) => (
        <div key={i} className="mt-2 rounded-control bg-raised/50 p-2" data-testid="date-row">
          <div className="grid grid-cols-3 gap-2">
            <input aria-label={`Date ${i + 1}`} type="date" value={r.date} onChange={e => onChange(i, 'date', e.target.value)} className={`${input} ${error || flag ? (error ? 'ring-2 ring-red-400' : 'ring-2 ring-amber-400') : ''}`} />
            <input aria-label={`Date ${i + 1} starts`} type="time" value={r.start_time} onChange={e => onChange(i, 'start_time', e.target.value)} className={input} />
            <input aria-label={`Date ${i + 1} ends`} type="time" value={r.end_time} onChange={e => onChange(i, 'end_time', e.target.value)} className={input} />
          </div>
          <div className="mt-1 flex gap-2">
            <input aria-label={`Date ${i + 1} label`} value={r.label} onChange={e => onChange(i, 'label', e.target.value)} placeholder="Label as printed (optional)" className="min-h-[44px] min-w-0 flex-1 rounded-control bg-raised px-3 text-base" />
            <button type="button" aria-label={`Remove date ${i + 1}`} onClick={() => onRemove(i)} className="touch rounded-control bg-raised px-3 text-red-300">✕</button>
          </div>
        </div>
      ))}
      {error && <span className="mt-1 block text-xs text-red-400" role="alert">{error}</span>}
      <button type="button" onClick={onAdd} className="mt-2 text-xs text-brand underline">Add a date</button>
    </fieldset>
  )
}
