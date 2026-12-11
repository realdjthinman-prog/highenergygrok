// Results: a thumbnail grid of flyers with checkboxes (the number shows the slide order once picked).
import { Letterbox, whenLine } from './bits'

export default function ResultsGrid({ cards, selected, onToggle }) {
  return (
    <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5" data-testid="as-results">
      {cards.map(c => {
        const pos = selected.indexOf(c.id)
        const on = pos >= 0
        return (
          <li key={c.id}>
            <button type="button" onClick={() => onToggle(c.id)} aria-pressed={on} aria-label={`${on ? 'Remove' : 'Add'} ${c.title}`}
              className={`press group block w-full overflow-hidden rounded-xl text-left ring-2 transition-shadow ${on ? 'ring-brand shadow-[0_0_18px_-4px_hsl(var(--brand)/0.7)]' : 'ring-transparent'}`}>
              <div className="relative">
                <Letterbox url={c.flyer_url} alt="" w={320} />
                <span className={`absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-md text-xs font-bold ${on ? 'bg-brand text-brand-fg' : 'bg-black/55 ring-1 ring-white/50 backdrop-blur'}`} aria-hidden="true">
                  {on ? pos + 1 : ''}
                </span>
              </div>
              <div className="bg-surface px-1.5 py-1.5">
                <p className="truncate text-xs font-semibold leading-tight">{c.title}</p>
                <p className="truncate text-[11px] leading-tight text-gray-400">{whenLine(c).split(' · ')[0]}{c.venue ? ` · ${c.venue}` : ''}</p>
              </div>
            </button>
          </li>
        )
      })}
    </ul>
  )
}
