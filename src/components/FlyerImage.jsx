import { useState } from 'react'
import { normalizeFlyerUrl } from '../lib/flyer'

// Flyer <img> that never shows a broken-image icon: if the link is missing or fails to load, a neutral placeholder is shown.
export default function FlyerImage({ src, alt = '', className = '' }) {
  const [failed, setFailed] = useState(false)
  const url = normalizeFlyerUrl(src)
  if (!url || failed) {
    return (
      <div className={`${className} bg-zinc-800 flex items-center justify-center text-zinc-600 text-xs`} role="img" aria-label={alt || 'Flyer unavailable'}>
        Flyer unavailable
      </div>
    )
  }
  return <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} className={`${className} bg-zinc-800`} />
}
