// Directions to a venue: Apple Maps on iPhone/iPad/Mac (it is the app they have), Google Maps everywhere else.
// Destination = "Venue, address, city, state" so a venue name alone, an address alone or both all resolve.
const IOS = /iPhone|iPad|iPod/i

export function isApplePlatform(nav = typeof navigator !== 'undefined' ? navigator : null) {
  if (!nav) return false
  if (IOS.test(nav.userAgent || '')) return true
  return nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1 // iPadOS reports a Mac user agent
}

export function directionsUrl(ev, nav) {
  const dest = [ev?.venue, ev?.venue_address, ev?.city, ev?.state].filter(Boolean).filter((x, i, a) => a.findIndex(y => String(y).toLowerCase() === String(x).toLowerCase()) === i).join(', ')
  if (!dest) return ''
  const q = encodeURIComponent(dest)
  return isApplePlatform(nav)
    ? `https://maps.apple.com/?daddr=${q}&dirflg=d`
    : `https://www.google.com/maps/dir/?api=1&destination=${q}`
}
