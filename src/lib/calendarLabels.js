import { dayHeadingLabel } from './timelineTabs.js'

const LONG = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })
export const DOW_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
// Today / Tomorrow / Yesterday only (the feed's words); other days already read as a date.
export const relDay = (day, today) => { const r = dayHeadingLabel(day, today); return ['Today', 'Tomorrow', 'Yesterday'].includes(r) ? r : '' }
export const longDay = (k) => { const [y, m, d] = k.split('-').map(Number); return LONG.format(new Date(Date.UTC(y, m - 1, d))) }
