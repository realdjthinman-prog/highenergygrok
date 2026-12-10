// A lightly branded QR card for flyers and posters: the High Energy wordmark on top, a big QR code (error correction M,
// 4-module quiet zone) on a white tile with a thin gold frame, then a name (event / DJ / venue / promoter) and the short
// link as text. Takes ANY url, so the same card works for event pages now and for the /dj, /venue and /p pages later.
// Output: SVG (vector, for print) and a high-res PNG, both made in the browser.
import { qrPath } from './qr.js'
import { triggerDownload } from './shareFlyer.js'

export const CARD_W = 1200
export const CARD_H = 1560
export const PNG_SCALE = 2 // 2400 x 3120 px PNG
const GOLD = '#e0a812'
const BG = '#0b0906'
const FONT = '"Outfit Variable", Outfit, "Inter Variable", system-ui, sans-serif'

// Layout in card units (1200 x 1560).
export const QR_LAYOUT = {
  logo: { y: 70, w: 440 },
  tile: { x: 150, y: 250, size: 900 },
  titleY: 1290,
  subY: 1352,
  linkY: 1470,
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Shorten a url for printing under the code: drop the scheme and ?src= (the code itself keeps it).
export function linkLabel(url) {
  try {
    const u = new URL(url)
    u.searchParams.delete('src')
    const q = u.searchParams.toString()
    return `${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/$/, '')}${q ? `?${q}` : ''}`
  } catch {
    return String(url || '').replace(/^https?:\/\//, '')
  }
}

// The QR card as an SVG string. `logoHref` is the wordmark (a URL or data: URI); without it the name is set in gold text.
export function qrCardSvg({ url, title = '', subtitle = '', logoHref = '' }) {
  const q = qrPath(url)
  const T = QR_LAYOUT.tile
  const pad = 36 // white margin inside the gold frame, on top of the QR's own quiet zone
  const inner = T.size - pad * 2
  const logo = QR_LAYOUT.logo
  const logoH = Math.round(logo.w * 96 / 386)
  const brand = logoHref
    ? `<image href="${esc(logoHref)}" x="${(CARD_W - logo.w) / 2}" y="${logo.y}" width="${logo.w}" height="${logoH}" preserveAspectRatio="xMidYMid meet"/>`
    : `<text x="${CARD_W / 2}" y="${logo.y + logoH - 20}" text-anchor="middle" font-family='${FONT}' font-weight="800" font-size="84" fill="${GOLD}">HIGH ENERGY</text>`
  const text = (y, t, size, weight, fill) => (t ? `<text x="${CARD_W / 2}" y="${y}" text-anchor="middle" font-family='${FONT}' font-weight="${weight}" font-size="${size}" fill="${fill}">${esc(t)}</text>` : '')
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${CARD_W}" height="${CARD_H}" viewBox="0 0 ${CARD_W} ${CARD_H}">`
    + `<rect width="${CARD_W}" height="${CARD_H}" fill="${BG}"/>`
    + `<rect x="24" y="24" width="${CARD_W - 48}" height="${CARD_H - 48}" rx="48" fill="none" stroke="${GOLD}" stroke-opacity="0.55" stroke-width="6"/>`
    + brand
    + `<rect x="${T.x - 10}" y="${T.y - 10}" width="${T.size + 20}" height="${T.size + 20}" rx="44" fill="none" stroke="${GOLD}" stroke-width="8"/>`
    + `<rect x="${T.x}" y="${T.y}" width="${T.size}" height="${T.size}" rx="36" fill="#ffffff"/>`
    + `<g transform="translate(${T.x + pad} ${T.y + pad}) scale(${(inner / q.size).toFixed(4)})" shape-rendering="crispEdges"><path d="${q.d}" fill="#000000"/></g>`
    + text(QR_LAYOUT.titleY, title, 64, 700, '#ffffff')
    + text(QR_LAYOUT.subY, subtitle, 42, 500, 'rgba(255,255,255,0.8)')
    + text(QR_LAYOUT.linkY, linkLabel(url), 40, 600, GOLD)
    + `</svg>`
}

// Cut a label to roughly `max` characters on a word boundary, with an ellipsis.
export function fitLabel(text, max = 30) {
  const t = String(text || '').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const sp = cut.lastIndexOf(' ')
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`
}

async function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = reject
    r.readAsDataURL(blob)
  })
}

// The wordmark as a data: URI so the SVG file is self-contained (and drawing it into a canvas never taints it).
export async function logoDataUrl(deps = {}) {
  try {
    const res = await (deps.fetch || fetch)('/logo-wordmark.png')
    if (!res.ok) return ''
    return await blobToDataUrl(await res.blob())
  } catch { return '' }
}

function svgToImage(svg, deps = {}) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
    const img = new Image()
    img.onload = () => { URL.revokeObjectURL(url); resolve(img) }
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('svg')) }
    img.src = url
  })
}

// -> { svg, png } : the SVG string and a PNG Blob at PNG_SCALE x (2400 x 3120).
export async function makeQrCard(opts, deps = {}) {
  const doc = deps.document || document
  try { await doc.fonts?.load('700 64px "Outfit Variable"') } catch { /* system font */ }
  const logoHref = opts.logoHref ?? await logoDataUrl(deps)
  const svg = qrCardSvg({ ...opts, title: fitLabel(opts.title, 32), subtitle: fitLabel(opts.subtitle, 48), logoHref })
  const img = await svgToImage(svg, deps)
  const canvas = doc.createElement('canvas')
  canvas.width = CARD_W * PNG_SCALE
  canvas.height = CARD_H * PNG_SCALE
  const ctx = canvas.getContext('2d')
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const png = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob'))), 'image/png'))
  return { svg, png }
}

export function downloadBlob(blob, filename) {
  triggerDownload(blob, filename)
}
