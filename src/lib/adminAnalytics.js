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
  native: 'Phone share sheet', copy: 'Copy link', whatsapp: 'WhatsApp', flyer_image: 'Flyer image', story: 'Instagram Story', story_download: 'Story image saved',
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
