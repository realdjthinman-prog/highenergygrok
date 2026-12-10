import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadOccurrences, loadSeriesInfo, cadenceLabel, lineupPreview, seriesStatusNote } from '../lib/series'
import { formatDay } from '../lib/eventTime'
import { RefreshIcon } from './Icons'
import { applyPrimaryMedia } from '../lib/primaryMedia'
import { EVENT_SELECT } from '../lib/eventColumns'

// The occurrence a series card is showing. The feed gives one card per series (its representative occurrence);
// previous / next swap the card to the neighbouring occurrence, each with its own flyer and details.
export function useSeriesOccurrence(baseEv, selected) {
  const [list, setList] = useState([])
  const [shown, setShown] = useState(null)
  const [info, setInfo] = useState(null)
  const group = baseEv?.recurring_group_id

  useEffect(() => { setShown(null) }, [baseEv?.id])
  useEffect(() => {
    if (!group || !selected || list.length) return
    let off = false
    loadOccurrences(baseEv.id).then(rows => { if (!off) setList(rows) })
    return () => { off = true }
  }, [group, selected, baseEv?.id, list.length])

  useEffect(() => {
    if (!group || !selected || info) return
    let off = false
    loadSeriesInfo(baseEv.id).then(r => { if (!off) setInfo(r) })
    return () => { off = true }
  }, [group, selected, baseEv?.id, info])

  const ev = shown || baseEv
  const i = list.findIndex(o => o.id === ev.id)
  const prev = i > 0 ? list[i - 1] : null
  const next = i >= 0 && i < list.length - 1 ? list[i + 1] : null

  async function go(o) {
    if (!o) return
    if (o.id === baseEv.id) return setShown(null)
    const { data } = await supabase.from('events').select(EVENT_SELECT).eq('id', o.id).maybeSingle()
    if (data) setShown((await applyPrimaryMedia(supabase, [data]))[0])
  }
  return { ev, list, prev, next, go, info, isSeries: !!group }
}

// "🔁 Every Friday · 12 dates   ‹ Nov 27 · Dec 11 ›"
export default function SeriesNav({ ev, list, prev, next, go, info, now }) {
  const label = ev.recurring_frequency
    ? cadenceLabel({ frequency: ev.recurring_frequency, day_of_week: ev.recurring_day_of_week, monthly_ordinal: ev.recurring_monthly_ordinal, date: ev.event_date })
    : 'Part of a series'
  const note = seriesStatusNote(info, d => formatDay(d, now))
  // This date's own lineup, never a neighbour's: an unannounced lineup stays unannounced.
  const lineup = lineupPreview(ev.performers ?? ev.entertainers, 3)
  const btn = 'inline-flex min-h-[36px] items-center rounded-full px-2.5 text-xs text-gray-300 ring-1 ring-white/10 hover:text-white disabled:opacity-30'
  return (
    <div className="flex flex-wrap items-center justify-between gap-2" data-testid="series-nav">
      <span className="inline-flex items-center gap-1 text-xs text-gray-400">
        <RefreshIcon width="13" height="13" /> {label}{list.length > 1 ? ` · ${list.length} dates` : ''}
      </span>
      {list.length > 1 && (
        <span className="flex gap-1.5">
          <button type="button" className={btn} disabled={!prev} onClick={() => go(prev)} title={prev ? lineupPreview(prev.performers) || 'Lineup not announced' : undefined} aria-label={prev ? `Previous date, ${formatDay(prev.event_day, now)}${lineupPreview(prev.performers) ? `, ${lineupPreview(prev.performers)}` : ''}` : 'No earlier date'}>
            ‹ {prev ? formatDay(prev.event_day, now) : 'Previous'}
          </button>
          <button type="button" className={btn} disabled={!next} onClick={() => go(next)} title={next ? lineupPreview(next.performers) || 'Lineup not announced' : undefined} aria-label={next ? `Next date, ${formatDay(next.event_day, now)}${lineupPreview(next.performers) ? `, ${lineupPreview(next.performers)}` : ''}` : 'No later date'}>
            {next ? formatDay(next.event_day, now) : 'Next'} ›
          </button>
        </span>
      )}
      {(note || !lineup) && (
        <span className="basis-full text-xs text-gray-500" data-testid="series-note">
          {[note, lineup ? '' : 'Lineup not announced for this date'].filter(Boolean).join(' · ')}
        </span>
      )}
    </div>
  )
}
