import { memo } from 'react'
import { monthWeeks, weekBands } from '../../lib/calendarMonth'
import { addDaysKey } from '../../lib/holidays'

const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S']
const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const prev = (d) => addDaysKey(d, -1)
const next = (d) => addDaysKey(d, 1)

// One month: Sunday-first, always 6 rows of 44px so months never change height while you swipe.
//   today    -> gold number (the original's bg-primary/10 + bold)
//   selected -> solid gold disc, dark number (the original's bg-primary text-primary-foreground)
//   holidays -> a soft gold band behind the days; seasons run as one band across the row (square where they carry on)
//   marks    -> dayMark(day) = { dots: 0-3, tone: 'event' | 'saved' | 'suggested' }
function MonthGrid({ ym, today, selected, onSelect, isHoliday, dayMark, labelFor, range = null }) {
  const weeks = monthWeeks(ym)
  return (
    <div className="select-none" data-testid={`month-${ym}`}>
      <div className="grid grid-cols-7 pb-1" aria-hidden="true">
        {DOW.map((d, i) => <span key={i} className="text-center text-[11px] font-semibold text-muted-foreground">{d}</span>)}
      </div>
      <div role="grid" aria-label={labelFor ? labelFor(ym) : ym}>
        {weeks.map((week, r) => (
          <div key={r} role="row" className="relative grid h-11 grid-cols-7">
            {weekBands(week, isHoliday, prev, next).map(b => (
              <span key={b.from} aria-hidden="true" className="cal-band"
                style={{ left: `calc(${(b.from / 7) * 100}% + ${b.openLeft ? 0 : 3}px)`, right: `calc(${((6 - b.to) / 7) * 100}% + ${b.openRight ? 0 : 3}px)`,
                  borderTopLeftRadius: b.openLeft ? 0 : undefined, borderBottomLeftRadius: b.openLeft ? 0 : undefined,
                  borderTopRightRadius: b.openRight ? 0 : undefined, borderBottomRightRadius: b.openRight ? 0 : undefined }} />
            ))}
            {week.map((day, c) => {
              if (!day) return <span key={c} role="gridcell" />
              const mark = dayMark ? dayMark(day) : null
              const rs = range?.start, re = range ? (range.end || null) : null
              const isEdge = !!range && (day === rs || day === re)
              const inSpan = !!range && day >= rs && (!re || day <= re) && !(rs === re)
              const isSel = range ? isEdge : day === selected, isToday = day === today
              const n = Number(day.slice(8))
              const label = `${DOW_LONG[c]}, ${day}${isToday ? ', today' : ''}${mark?.dots ? `, ${mark.label || 'has events'}` : ''}${isHoliday(day) ? ', holiday' : ''}${range ? (day === rs ? ', range start' : day === re ? ', range end' : inSpan ? ', in range' : '') : ''}`
              return (
                <span key={c} role="gridcell" className="relative flex items-center justify-center">
                  {inSpan && <i aria-hidden="true" className={`absolute inset-y-[3px] ${re ? 'bg-primary/25' : 'bg-primary/15'} ${day === rs ? 'left-1/2 right-0' : day === re ? 'left-0 right-1/2' : 'inset-x-0'} ${c === 0 && day !== rs ? 'rounded-l-full' : ''} ${c === 6 && day !== re ? 'rounded-r-full' : ''}`} />}
                  <button type="button" onClick={() => onSelect(day)} aria-pressed={isSel} aria-label={label} data-day={day}
                    className={`no-press relative flex h-11 w-11 flex-col items-center justify-center rounded-full text-[15px] tabular-nums transition-colors
                      ${isSel ? 'bg-primary font-bold text-primary-foreground shadow-[0_4px_14px_hsl(var(--brand)/0.35)]' : isToday ? 'font-bold text-primary' : 'text-foreground/90'}`}>
                    <span className="leading-none">{n}</span>
                    {mark?.dots ? (
                      <span className="absolute bottom-[5px] flex gap-[3px]" aria-hidden="true">
                        {Array.from({ length: Math.min(3, mark.dots) }, (_, i) => (
                          <i key={i} className={`block h-[5px] w-[5px] rounded-full ${isSel ? 'bg-primary-foreground/80'
                            : mark.tone === 'suggested' ? 'border border-primary/80' : mark.tone === 'saved' ? 'bg-primary' : 'bg-primary/75'}`} />
                        ))}
                      </span>
                    ) : null}
                  </button>
                </span>
              )
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
export default memo(MonthGrid)
