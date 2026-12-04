import { useEffect, useState } from 'react'
import { BRAND_ACCENT, flyerAccent } from './color'

// The flyer's dominant colour (or brand gold until it is known / when it can't be read).
// `src` is only set for the slide on screen, and sampling waits until the swipe has settled, so decoding a second
// copy of the image never competes with the slide animation.
export function useFlyerAccent(src) {
  const [accent, setAccent] = useState(BRAND_ACCENT)
  useEffect(() => {
    if (!src) return undefined
    let live = true
    const t = setTimeout(() => { flyerAccent(src).then(a => { if (live && a) setAccent(a) }) }, 450)
    return () => { live = false; clearTimeout(t) }
  }, [src])
  return accent
}
