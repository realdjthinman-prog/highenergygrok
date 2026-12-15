import { useCallback, useEffect, useMemo, useState } from 'react'
import { pt } from '../lib/pointerCopy'
import { Link } from 'react-router-dom'
import { loadCalendarEvents, loadEventsByIds } from '../lib/events'
import { todayKey, sortChronological, nextDay, lastDay } from '../lib/eventTime'
import { buildTabs } from '../lib/timelineTabs'
import { holidaysOn } from '../lib/holidays'
import { monthOf, monthsBetween, shiftMonth, monthLabel } from '../lib/calendarMonth'
import { eventsByDay, suggestions } from '../lib/calendarData'
import { downloadIcs } from '../lib/calendar'
import { useSaved } from '../lib/savedStore'
import { useAuth } from '../lib/auth'
import { useFollows } from '../lib/follow'
import { useFollowedVenues, useFollowedPromoters } from '../lib/followsMore'
import MonthCarousel from '../components/calendar/MonthCarousel'
import MonthGrid from '../components/calendar/MonthGrid'
import CalEventRow from '../components/calendar/CalEventRow'
import { useSaveToggle } from '../components/calendar/useSaveToggle'
import { useHolidayDays, longDay, relDay } from './EventCalendar'
import { CalendarIcon, CloseIcon } from '../components/Icons'

// /me/calendar : the user's own calendar. Saved events (the card's Calendar pill), an Upcoming / Past agenda with
// the feed's headings, a month view, suggestions from followed DJs (venues / promoters once those follows exist),
// and a per-event .ics. Signed out it works from this device and offers sign-in to sync. No reminders, no counts.
export default function MyCalendar() {
  const now = useMemo(() => new Date(), [])
  const today = useMemo(() => todayKey('America/Detroit', now), [now])
  const { user, ready } = useAuth()
  const saved = useSaved()
  const toggleSave = useSaveToggle(!!user)
  const follows = useFollows()
  const venues = useFollowedVenues()
  const promoters = useFollowedPromoters()
  const [all, setAll] = useState(null)
  const [extra, setExtra] = useState([])
  const [tab, setTab] = useState('upcoming')
  const [day, setDay] = useState(null)

  useEffect(() => {
    let live = true
    loadCalendarEvents().then(r => { if (live) setAll(r.events) })
    return () => { live = false }
  }, [])
  // Saved events that are not in the calendar list (e.g. hidden since): fetch them so they still show.
  useEffect(() => {
    if (!all) return undefined
    const have = new Set(all.map(e => e.id))
    const missing = [...saved.ids].filter(id => !have.has(id) && !extra.some(e => e.id === id))
    if (!missing.length) return undefined
    let live = true
    loadEventsByIds(missing).then(rows => { if (live && rows.length) setExtra(x => [...x, ...rows]) })
    return () => { live = false }
  }, [all, saved.ids]) // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useMemo(() => {
    if (!all) return []
    const pool = new Map([...all, ...extra].map(e => [e.id, e]))
    return sortChronological([...saved.ids].map(id => pool.get(id)).filter(Boolean), now)
  }, [all, extra, saved.ids, now])
  // Upcoming until its last day has passed (date-only in Detroit, like the feed).
  const upcoming = useMemo(() => mine.filter(e => lastDay(e) >= today), [mine, today])
  const past = useMemo(() => mine.filter(e => !upcoming.includes(e)), [mine, upcoming])
  const sugg = useMemo(() => suggestions(all || [], saved.ids, { djs: follows.keys, venues, promoters }, now).slice(0, 12), [all, saved.ids, follows.keys, venues, promoters, now])

  const savedByDay = useMemo(() => eventsByDay(mine), [mine])
  const suggByDay = useMemo(() => eventsByDay(sugg.map(s => s.ev)), [sugg])
  const months = useMemo(() => {
    const first = mine.length ? monthOf(mine[0].event_date) : monthOf(today)
    const last = mine.length ? monthOf(lastDay(mine[mine.length - 1])) : monthOf(today)
    const end = shiftMonth(monthOf(today), 6)
    return monthsBetween(first < monthOf(today) ? first : monthOf(today), last > end ? last : end)
  }, [mine, today])
  const isHoliday = useHolidayDays(months)
  const thisYear = today.slice(0, 4)
  const label = useCallback((ym) => monthLabel(ym, thisYear), [thisYear])
  const dayMark = useCallback((d) => {
    const s = savedByDay.get(d)?.length || 0
    if (s) return { dots: s, tone: 'saved', label: `${s} saved` }
    const g = suggByDay.get(d)?.length || 0
    return g ? { dots: 1, tone: 'suggested', label: 'suggested' } : null
  }, [savedByDay, suggByDay])
  const pick = useCallback((d) => {
    setDay(cur => (cur === d ? null : d)) // tap again to clear, like the original
    if (d < today) setTab('past'); else setTab('upcoming')
  }, [today])

  // Agenda groups: the feed's headings (Tonight, Tomorrow, This Weekend, Next Week, December ...).
  const list = tab === 'upcoming' ? upcoming : past
  const groups = useMemo(() => {
    if (day) return [{ id: 'day', label: relDay(day, today) || longDay(day), events: savedByDay.get(day) || [] }]
    // 'upcoming' is the feed's jump shortcut (a copy of the next event), not a group; each event shows once.
    const seen = new Set()
    const tabs = buildTabs(list, now).filter(t => t.id !== 'upcoming')
      .map(t => ({ id: t.id, label: t.label, events: t.items.filter(i => !seen.has(i) && seen.add(i)).map(i => list[i]) }))
    return tab === 'past' ? tabs.reverse().map(g => ({ ...g, events: [...g.events].reverse() })) : tabs
  }, [list, tab, day, savedByDay, now, today])
  const daySugg = day ? (suggByDay.get(day) || []) : null
  const dayHolidays = day ? holidaysOn(day) : []
  const localOnly = saved.mode === 'local'

  return (
    <div className="mx-auto max-w-xl space-y-3" data-testid="my-calendar">
      <h1 className="px-1 font-display text-2xl font-bold">My calendar</h1>

      {ready && !user && (
        <div className="flex items-center gap-3 rounded-2xl border border-primary/30 bg-primary/10 p-3" data-testid="signin-nudge">
          <p className="min-w-0 flex-1 text-[13px] leading-snug text-white/85">{pt("Saves stay on this phone. Sign in to keep your calendar on every device.")}</p>
          <Link to="/signin?next=%2Fme%2Fcalendar" className="flex min-h-[44px] shrink-0 items-center rounded-control bg-primary px-4 text-sm font-bold text-primary-foreground">Sign in</Link>
        </div>
      )}
      {ready && user && localOnly && saved.ready && (
        <p className="px-1 text-[12px] text-muted-foreground" data-testid="local-note">{pt("Saving on this phone for now. Your account calendar isn’t switched on yet.")}</p>
      )}

      {all === null ? <div className="skeleton h-[350px]" aria-label="Loading" /> : (
        <MonthCarousel months={months} initial={monthOf(today)} label={label}
          renderMonth={(ym) => <MonthGrid ym={ym} today={today} selected={day} onSelect={pick} isHoliday={isHoliday} dayMark={dayMark} labelFor={label} />} />
      )}

      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex rounded-full bg-white/5 p-1 ring-1 ring-white/10" role="tablist" aria-label="Saved events">
          {[['upcoming', 'Upcoming', upcoming.length], ['past', 'Past', past.length]].map(([id, l, n]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id && !day} onClick={() => { setTab(id); setDay(null) }} data-testid={`tab-${id}`}
              className={`min-h-[40px] rounded-full px-4 text-[13px] font-bold ${tab === id && !day ? 'bg-primary text-primary-foreground' : 'text-white/75'}`}>
              {l} <span className="tabular-nums opacity-80">{n}</span>
            </button>
          ))}
        </div>
        {day && (
          <button type="button" onClick={() => setDay(null)} className="flex min-h-[44px] items-center gap-1 rounded-full border border-primary/40 bg-primary/15 pl-3 pr-2 text-[13px] font-semibold text-primary" aria-label="Show all saved events">
            {longDay(day).replace(/^\w+, /, '')} <CloseIcon width="14" height="14" />
          </button>
        )}
      </div>

      {day && dayHolidays.length > 0 && <p className="px-1 text-[13px] text-primary/80">{dayHolidays.map(h => h.name).join(' · ')}</p>}

      <div className="space-y-4" data-testid="agenda">
        {groups.map(g => g.events.length > 0 && (
          <section key={g.id} aria-label={g.label}>
            <h2 className="mb-2 px-1 text-[14px] font-bold tracking-[0.02em] text-primary">{g.label}</h2>
            <ul className="space-y-2">
              {g.events.map(ev => <CalEventRow key={ev.id} ev={ev} day={day || nextDay(ev, today)} showDate saved onToggleSave={toggleSave} onIcs={tab === 'upcoming' || day ? downloadIcs : undefined} />)}
            </ul>
          </section>
        ))}
        {all !== null && !groups.some(g => g.events.length) && !(daySugg && daySugg.length) && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-surface/60 px-4 py-8 text-center" data-testid="agenda-empty">
            <CalendarIcon width="28" height="28" className="text-primary" />
            <p className="font-semibold">{day ? 'Nothing saved this day' : tab === 'upcoming' ? 'No saved events coming up' : 'No past saved events'}</p>
            {!day && tab === 'upcoming' && <p className="text-[13px] text-muted-foreground">{pt("Tap the calendar button on any event card to save it here.")}</p>}
            {!day && tab === 'upcoming' && <Link to="/calendar" className="mt-1 flex min-h-[44px] items-center rounded-control bg-raised px-4 text-sm">Browse the event calendar</Link>}
          </div>
        )}
      </div>

      {tab === 'upcoming' && (daySugg ? daySugg.length > 0 : sugg.length > 0) && (
        <section aria-label="Suggested" data-testid="suggested">
          <h2 className="mb-2 mt-2 px-1 text-[14px] font-bold tracking-[0.02em] text-white/70">From people you follow</h2>
          <ul className="space-y-2">
            {(daySugg ? sugg.filter(s => daySugg.includes(s.ev)) : sugg).map(({ ev, why }) => (
              <CalEventRow key={ev.id} ev={ev} day={nextDay(ev, today)} showDate suggested={why} faded onToggleSave={toggleSave} />
            ))}
          </ul>
        </section>
      )}
      {tab === 'upcoming' && !day && all !== null && !sugg.length && follows.items.length === 0 && (
        <p className="px-1 pt-1 text-[12px] text-muted-foreground" data-testid="suggest-hint">Follow DJs from an event card and their upcoming dates show up here.</p>
      )}
    </div>
  )
}
