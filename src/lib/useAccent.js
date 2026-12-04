import { useEffect, useState } from 'react'
import { BRAND_ACCENT, flyerAccent } from './color'

// The flyer's dominant colour (or brand gold until it is known / when it can't be read).
export function useFlyerAccent(src) {
  const [accent, setAccent] = useState(BRAND_ACCENT)
  useEffect(() => {
    let live = true
    setAccent(BRAND_ACCENT)
    flyerAccent(src).then(a => { if (live && a) setAccent(a) })
    return () => { live = false }
  }, [src])
  return accent
}
