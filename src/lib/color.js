// Dominant colour of a flyer, as a usable UI accent. `pickAccent` is pure (testable); `flyerAccent` samples an
// image through a tiny canvas. Sampling needs a same-origin or CORS-enabled image (legacy flyers come through the
// same-origin proxy, Supabase storage sends CORS); anything else resolves to null and the caller falls back to gold.

export const BRAND_ACCENT = { h: 43, s: 85, l: 50, fg: '#17120a' }

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
  const l = (max + min) / 2
  if (!d) return { h: 0, s: 0, l }
  const s = d / (1 - Math.abs(2 * l - 1))
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  h = (h * 60 + 360) % 360
  return { h, s, l }
}

const luminance = (h, s, l) => {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x]
  const f = v => { v += m; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

// pixels: RGBA bytes. Returns { h, s, l, fg } (s, l in percent, tuned for dark UI) or null for grey/black/white art.
export function pickAccent(pixels) {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, x: 0, y: 0, s: 0, l: 0 }))
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue
    const { h, s, l } = rgbToHsl(pixels[i], pixels[i + 1], pixels[i + 2])
    if (s < 0.28 || l < 0.14 || l > 0.9) continue
    const w = s * (1 - Math.abs(l - 0.5)) // vivid, mid-tone pixels count most
    const b = bins[Math.floor(h / 30) % 12]
    const rad = (h * Math.PI) / 180
    b.w += w; b.x += Math.cos(rad) * w; b.y += Math.sin(rad) * w; b.s += s * w; b.l += l * w
  }
  const best = bins.reduce((a, b) => (b.w > a.w ? b : a))
  if (best.w < 0.4) return null
  const h = ((Math.atan2(best.y, best.x) * 180) / Math.PI + 360) % 360
  const s = Math.min(0.88, Math.max(0.55, best.s / best.w))
  const l = Math.min(0.56, Math.max(0.42, best.l / best.w))
  const fg = luminance(h, s, l) > 0.4 ? '#14110a' : '#ffffff'
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100), fg }
}

const cache = new Map()
export function flyerAccent(src) {
  if (!src || typeof document === 'undefined') return Promise.resolve(null)
  if (!cache.has(src)) {
    cache.set(src, new Promise((resolve) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        try {
          const c = document.createElement('canvas')
          c.width = c.height = 32
          const ctx = c.getContext('2d', { willReadFrequently: true })
          ctx.drawImage(img, 0, 0, 32, 32)
          resolve(pickAccent(ctx.getImageData(0, 0, 32, 32).data))
        } catch { resolve(null) } // tainted canvas
      }
      img.onerror = () => resolve(null)
      img.src = src
    }))
  }
  return cache.get(src)
}
