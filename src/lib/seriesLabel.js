// Pure helpers for recurring-event labels (no network), so they can be unit-tested in Node.

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const NTH = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', 5: 'fifth', '-1': 'last' }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function ordinalDay(n) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th')
  return `${n}${s}`
}

// YYYY-MM-DD (or ISO) -> { y, m, d, dow } without time-zone shifts.
function ymd(date) {
  const k = String(date || '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return null
  const [y, m, d] = k.split('-').map(Number)
  return { y, m, d, dow: new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
}

// "Every Friday", "Every other Thursday", "First Thursday of the month", "Monthly on the 2nd", "Every year in July".
// Accepts the matcher's frequency names (monthly_nth, monthly_dom, ...) and the stored ones (weekly, monthly + ordinal).
// `date` (any occurrence) fills in what the stored columns leave out.
export function cadenceLabel({ frequency, day_of_week, monthly_ordinal, date } = {}) {
  const p = ymd(date)
  const dow = day_of_week ?? p?.dow
  const day = dow != null ? DAYS[dow] : null
  let f = frequency
  if (f === 'monthly') f = monthly_ordinal === -1 ? 'monthly_last' : monthly_ordinal ? 'monthly_nth' : 'monthly_dom'
  switch (f) {
    case 'weekly': return day ? `Every ${day}` : 'Weekly'
    case 'biweekly': return day ? `Every other ${day}` : 'Every two weeks'
    case 'monthly_nth': {
      const n = frequency === 'monthly_nth' && monthly_ordinal == null && p ? Math.ceil(p.d / 7) : monthly_ordinal
      return day && NTH[n] ? `${NTH[n][0].toUpperCase()}${NTH[n].slice(1)} ${day} of the month` : 'Monthly'
    }
    case 'monthly_last': return day ? `Last ${day} of the month` : 'Monthly'
    case 'monthly_dom': return p ? `Monthly on the ${ordinalDay(p.d)}` : 'Monthly'
    case 'annual': return p ? `Every year in ${MONTHS[p.m - 1]}` : 'Every year'
    default: return 'Recurring'
  }
}

