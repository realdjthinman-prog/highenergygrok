// Admin Analytics: turns the rows of public.admin_action_summary into what the page shows (totals vs the previous period, a daily
// series, channel breakdowns). Pure: no React, no network. The RPC is asked for TWICE the range (current + previous period) and split here,
// so no new SQL is needed. Days are Detroit calendar days (the RPC groups by America/Detroit).
export const ACTIONS = [
  { key: 'share', label: 'Shares' },
  { key: 'share_open', label: 'Link opens' },
  { key: 'ticket_tap', label: 'Ticket taps' },
  { key: 'reserve_tap', label: 'Reserve taps' },
  { key: 'calendar_save', label: 'Calendar saves' },
]
export const RANGES = [7, 30, 90]
export const TOP_ACTIONS = ['share', 'share_open', 'ticket_tap', 'reserve_tap', 'calendar_save']
export const TRACKING_STARTED = 'Dec 14, 2026'

export const CHANNEL_LABELS = {
  native: 'Phone share sheet', copy: 'Copy link', whatsapp: 'WhatsApp', instagram: 'Instagram Story', facebook: 'Facebook', x: 'X', sms: 'Text message', flyer_image: 'Flyer image', story: 'Instagram Story', story_download: 'Story image saved',
  wa: 'WhatsApp link', share: 'Share sheet link', qr: 'QR code', sheet: 'Tickets sheet', link: 'Ticket link', sheet_get: 'Get tickets button', card: 'Card',
  device: 'This device', account: 'Account', '-': 'No channel',
}
export const channelLabel = (c) => CHANNEL_LABELS[c] || String(c || 'No channel')

const key = (t) => { const d = new Date(t); return d.toISOString().slice(0, 10) }
const addDaysKey = (k, n) => { const [y, m, d] = k.split('-').map(Number); return key(Date.UTC(y, m - 1, d + n)) }
// The last `days` day keys ending at `today` (oldest first).
export const dayKeys = (days, today) => Array.from({ length: days }, (_, i) => addDaysKey(today, i - (days - 1)))

// % change vs the previous period. null = no previous data to compare (shown as "new"); 0 when both are 0.
export const pctChange = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : (cur > 0 ? null : 0))

export function buildAnalytics(rows, days, today) {
  const list = Array.isArray(rows) ? rows : []
  const keys = dayKeys(days, today)
  const curSet = new Set(keys)
  const prevKeys = dayKeys(days, addDaysKey(today, -days))
  const prevSet = new Set(prevKeys)
  const cur = {}, prev = {}, series = {}
  const channels = { share: new Map(), share_open: new Map() }
  for (const a of ACTIONS) { cur[a.key] = 0; prev[a.key] = 0; series[a.key] = keys.map(() => 0) }
  const idx = new Map(keys.map((k, i) => [k, i]))
  for (const r of list) {
    const a = r?.action
    if (!(a in cur)) continue
    const n = Number(r.n) || 0
    const day = String(r.day || '').slice(0, 10)
    if (curSet.has(day)) {
      cur[a] += n; series[a][idx.get(day)] += n
      if (channels[a]) channels[a].set(r.channel || '-', (channels[a].get(r.channel || '-') || 0) + n)
    } else if (prevSet.has(day)) prev[a] += n
  }
  const change = {}
  for (const a of ACTIONS) change[a.key] = pctChange(cur[a.key], prev[a.key])
  const sortCh = (m) => [...m].map(([channel, n]) => ({ channel, n })).sort((x, y) => y.n - x.n)
  const all = keys.map((_, i) => ACTIONS.reduce((s, a) => s + series[a.key][i], 0))
  return {
    keys, cur, prev, change, series: { ...series, all }, empty: ACTIONS.every(a => cur[a.key] === 0 && prev[a.key] === 0),
    channels: { share: sortCh(channels.share), share_open: sortCh(channels.share_open) },
  }
}

export const VERCEL_ANALYTICS_URL = 'https://vercel.com/energy-b257/highenergygrok/analytics'
export const SEARCH_CONSOLE_URL = 'https://search.google.com/search-console?resource_id=sc-domain:highenergy.app'

// ---- paid tickets (public.admin_ticket_sales_summary / admin_ticket_sales_top_events, migration 20270104000000) ----
export const money = (cents) => (Number(cents || 0) / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' })

// rows: { day, paid_orders, paid_tickets, gross_cents, refunded_tickets, refunded_cents } for 2 x days days. Same split as buildAnalytics.
export function buildSales(rows, days, today) {
  const list = Array.isArray(rows) ? rows : []
  const keys = dayKeys(days, today)
  const curSet = new Set(keys)
  const prevSet = new Set(dayKeys(days, addDaysKey(today, -days)))
  const idx = new Map(keys.map((k, i) => [k, i]))
  const fields = ['paid_orders', 'paid_tickets', 'gross_cents', 'refunded_tickets', 'refunded_cents']
  const cur = {}, prev = {}
  for (const f of fields) { cur[f] = 0; prev[f] = 0 }
  const series = { tickets: keys.map(() => 0), revenue: keys.map(() => 0) }
  for (const r of list) {
    const day = String(r?.day || '').slice(0, 10)
    const bucket = curSet.has(day) ? cur : prevSet.has(day) ? prev : null
    if (!bucket) continue
    for (const f of fields) bucket[f] += Number(r[f]) || 0
    if (bucket === cur) { series.tickets[idx.get(day)] += Number(r.paid_tickets) || 0; series.revenue[idx.get(day)] += Number(r.gross_cents) || 0 }
  }
  const change = {}
  for (const f of fields) change[f] = pctChange(cur[f], prev[f])
  return { cur, prev, change, series, empty: fields.every(f => cur[f] === 0 && prev[f] === 0) }
}

// Funnel for the period: link opens -> ticket taps -> paid orders. pct = share of the previous step (null when the previous step is 0).
export function buildFunnel(opens, taps, paidOrders) {
  const steps = [{ key: 'share_open', label: 'Link opens', n: Number(opens) || 0 }, { key: 'ticket_tap', label: 'Ticket taps', n: Number(taps) || 0 }, { key: 'paid_orders', label: 'Paid orders', n: Number(paidOrders) || 0 }]
  return steps.map((s, i) => ({ ...s, pct: i === 0 ? null : (steps[i - 1].n > 0 ? Math.round((s.n / steps[i - 1].n) * 100) : null) }))
}
