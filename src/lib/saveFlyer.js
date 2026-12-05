// "Save image": the flyer as an image FILE the user keeps.
//   Phones: the native share sheet with the file, so iOS offers "Save Image" (to Photos) and Android offers Save/Drive.
//   Desktop: a normal file download.
// Same approach as PR #18 (flyer viewer download): fetch /api/flyer?...&download=1 (original quality once #18's API change
// is deployed; until then the proxy ignores the flag and returns its largest resized WebP, which is still a fine file).
import { flyerSrc } from './flyer.js'
import { eventTitle } from './text.js'

const slug = (s) => String(s || 'flyer').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'flyer'

export function flyerFileUrl(url, name) {
  const base = flyerSrc(url, { w: 1280 })
  if (!base) return ''
  return base.startsWith('/api/flyer') ? `${base}&download=1&name=${encodeURIComponent(name)}` : base
}

// Resolves 'shared' | 'saved' | 'cancelled' | 'failed'
export async function saveFlyer(ev) {
  const name = slug(ev.slug || eventTitle(ev))
  const href = flyerFileUrl(ev.flyer_url, name)
  if (!href) return 'failed'
  try {
    const res = await fetch(href)
    if (!res.ok) throw new Error(String(res.status))
    const blob = await res.blob()
    const ext = (blob.type.split('/')[1] || 'jpg').replace('jpeg', 'jpg')
    const file = new File([blob], `${name}.${ext}`, { type: blob.type })
    if (navigator.canShare?.({ files: [file] }) && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: eventTitle(ev) }); return 'shared' } catch (e) { if (e?.name === 'AbortError') return 'cancelled' }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = file.name
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 4000)
    return 'saved'
  } catch {
    return 'failed'
  }
}
