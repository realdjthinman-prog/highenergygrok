// Natural aspect ratio of a flyer, so the card can show the WHOLE flyer (no crop) and still reserve exactly the right
// space before the image arrives (no layout shift).
//   0. The flyer's stored pixel size (flyer_width x flyer_height on the event row), when the upload recorded it. Exact,
//      and there before any byte of the flyer is fetched, so a flyer without a blur preview does not grow from 4:5 to
//      its real shape while you swipe to it.
//   1. blur_data_url: its tiny WebP keeps the flyer's proportions (20x25 for a 1200x1500 flyer), so its header tells us
//      the ratio before any flyer byte is fetched.
//   2. A ratio remembered from an earlier load of this flyer (localStorage).
//   3. Otherwise 4:5 (the most common flyer shape) until the image loads, then its real size.
export const DEFAULT_RATIO = 4 / 5
const MIN = 0.4, MAX = 2.2 // sanity clamp: nothing absurdly thin or wide takes over the card

const b64 = (s) => (typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'))

// {w,h} from a WebP data URL (lossy VP8, lossless VP8L or extended VP8X), or null.
export function webpSize(dataUrl) {
  const m = /^data:image\/webp;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''))
  if (!m) return null
  let bin
  try { bin = b64(m[1].slice(0, 96)) } catch { return null }
  const u = (i) => bin.charCodeAt(i)
  if (bin.length < 30 || bin.slice(0, 4) !== 'RIFF' || bin.slice(8, 12) !== 'WEBP') return null
  const kind = bin.slice(12, 16)
  if (kind === 'VP8 ') {
    if (u(23) !== 0x9d || u(24) !== 0x01 || u(25) !== 0x2a) return null
    return { w: (u(26) | (u(27) << 8)) & 0x3fff, h: (u(28) | (u(29) << 8)) & 0x3fff }
  }
  if (kind === 'VP8L') {
    if (u(20) !== 0x2f) return null
    const bits = u(21) | (u(22) << 8) | (u(23) << 16) | (u(24) << 24)
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 }
  }
  if (kind === 'VP8X') {
    return { w: 1 + (u(24) | (u(25) << 8) | (u(26) << 16)), h: 1 + (u(27) | (u(28) << 8) | (u(29) << 16)) }
  }
  return null
}

export const clampRatio = (r) => (Number.isFinite(r) && r > 0 ? Math.min(MAX, Math.max(MIN, r)) : DEFAULT_RATIO)

const KEY = 'he-flyer-ratio-v1'
const mem = new Map()
let loaded = false
function load() {
  if (loaded) return
  loaded = true
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}'))) mem.set(k, v) } catch { /* private mode */ }
}
let saveTimer = 0
function persist() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      const entries = [...mem.entries()].slice(-600) // newest 600 flyers
      localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)))
    } catch { /* quota / private mode */ }
  }, 500)
}

// {ratio (w/h), width (source px, when known)} for an event's flyer. Pure apart from the remembered-ratio cache.
export function knownFlyerSize(ev) {
  load()
  const hit = mem.get(ev?.flyer_url)
  if (hit) return { ratio: clampRatio(hit.w / hit.h), width: hit.w, exact: true }
  const sw = Number(ev?.flyer_width), sh = Number(ev?.flyer_height)
  if (sw > 0 && sh > 0) return { ratio: clampRatio(sw / sh), width: 0, exact: false }
  const b = webpSize(ev?.blur_data_url)
  if (b && b.w > 0 && b.h > 0) return { ratio: clampRatio(b.w / b.h), width: 0, exact: false }
  return { ratio: DEFAULT_RATIO, width: 0, exact: false }
}

// Remember the real size once the image has loaded (naturalWidth/Height of the resized copy keep the same ratio; the
// proxy never upscales, so its width is a lower bound for the original and is only used to avoid upscaling small files).
export function rememberFlyerSize(url, w, h) {
  if (!url || !(w > 0) || !(h > 0)) return
  load()
  mem.delete(url)
  mem.set(url, { w, h })
  persist()
}
