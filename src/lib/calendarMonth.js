// Month grid maths for the calendars. Pure, date-key based (YYYY-MM-DD / YYYY-MM), Sunday-first like the original.
const pad = (n) => String(n).padStart(2, '0')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const monthOf = (day) => String(day || '').slice(0, 7)
export function shiftMonth(ym, n) {
  const [y, m] = ym.split('-').map(Number)
  const t = (y * 12 + (m - 1)) + n
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`
}
export function monthsBetween(a, b) { // inclusive list a..b
  const out = []
  for (let ym = a, n = 0; ym <= b && n < 600; ym = shiftMonth(ym, 1), n++) out.push(ym)
  return out
}
export function monthLabel(ym, thisYear) {
  const [y, m] = ym.split('-').map(Number)
  return y === Number(thisYear) ? MONTHS[m - 1] : `${MONTHS[m - 1]} ${y}`
}
export const daysInMonth = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate() }
export const firstDow = (ym) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1, 1)).getUTCDay() }

// Always 6 rows of 7 (so every month is the same height and the carousel never jumps). Outside days are null.
export function monthWeeks(ym) {
  const lead = firstDow(ym), n = daysInMonth(ym)
  const cells = []
  for (let i = 0; i < 42; i++) {
    const d = i - lead + 1
    cells.push(d >= 1 && d <= n ? `${ym}-${pad(d)}` : null)
  }
  return Array.from({ length: 6 }, (_, r) => cells.slice(r * 7, r * 7 + 7))
}

// Holiday bands for one week row: runs of consecutive holiday days -> [{ from, to, openLeft, openRight }] (column
// indexes). openLeft/Right = the run carries on past the row edge (a season crossing a week), so that end stays square.
export function weekBands(week, isHoliday, prevDay, nextDay) {
  const out = []
  let run = null
  week.forEach((day, col) => {
    const on = !!day && isHoliday(day)
    if (on && !run) run = { from: col, to: col }
    else if (on) run.to = col
    if ((!on || col === 6) && run) {
      const first = week[run.from], last = week[run.to]
      out.push({ ...run, openLeft: run.from === 0 && !!first && isHoliday(prevDay(first)), openRight: run.to === 6 && !!last && isHoliday(nextDay(last)) })
      run = null
    }
  })
  return out
}
