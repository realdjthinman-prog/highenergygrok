import { useEffect, useRef, useState } from 'react'
import { eventMedia } from '../lib/flyerMedia'
import { flyerSrc, FLYER_FULLSCREEN_W } from '../lib/flyer'

// True while `ref` is on screen (always true where IntersectionObserver is missing).
function useInView(ref, rootMargin = '0px') {
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return undefined
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { rootMargin })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, rootMargin])
  return seen
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Moving flyer laid over the static poster (the poster <img> stays underneath, so a failed / unsupported video just
// keeps showing the poster). Video: <video muted loop playsinline poster>, downloaded and played only while the card is
// the one on screen (`active`) and in view; paused otherwise. GIF / animated WebP: the animated file replaces the poster
// only while active and in view, so a swipe through 100 cards never decodes 100 GIFs.
// Renders nothing for a plain image flyer.
export default function FlyerMotion({ ev, active = true, className = 'absolute inset-0 h-full w-full rounded-xl object-cover', posterW = 960 }) {
  const media = eventMedia(ev)
  const boxRef = useRef(null)
  const videoRef = useRef(null)
  const inView = useInView(boxRef)
  const [failed, setFailed] = useState(false)
  const [armed, setArmed] = useState(false) // has been wanted at least once: start downloading
  const [playing, setPlaying] = useState(false)
  const want = active && inView && !reducedMotion()

  // Start loading when wanted; a few seconds after it is not wanted any more (swiped away), drop the <video> so a long
  // swipe through the timeline never keeps dozens of buffered videos in memory. The poster underneath stays.
  useEffect(() => {
    if (want) { setArmed(true); return undefined }
    const t = setTimeout(() => { setArmed(false); setPlaying(false) }, 4000)
    return () => clearTimeout(t)
  }, [want])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (want) {
      const p = v.play()
      if (p && p.catch) p.catch(() => setPlaying(false)) // autoplay refused (battery saver): the poster stays
    } else {
      v.pause()
    }
  }, [want, armed])

  if (media.type === 'image' || failed) return null
  return (
    <span ref={boxRef} className="pointer-events-none absolute inset-0 block" aria-hidden="true">
      {media.type === 'video' && armed && (
        <video
          ref={videoRef}
          src={media.mediaUrl}
          poster={flyerSrc(media.posterUrl, { w: posterW })}
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          draggable="false"
          onPlaying={() => setPlaying(true)}
          onError={() => setFailed(true)}
          className={`${className} transition-opacity duration-300 ${playing ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {media.type === 'gif' && armed && want && (
        <img src={media.mediaUrl} alt="" decoding="async" draggable="false" onLoad={() => setPlaying(true)} onError={() => setFailed(true)} className={`${className} transition-opacity duration-300 ${playing ? 'opacity-100' : 'opacity-0'}`} />
      )}
    </span>
  )
}

// Full-screen viewer content: the moving flyer with controls (muted, loops), or the plain image.
export function FlyerLightboxMedia({ ev }) {
  const media = eventMedia(ev)
  const [failed, setFailed] = useState(false)
  const poster = flyerSrc(media.posterUrl, { w: FLYER_FULLSCREEN_W })
  const cls = 'max-h-full max-w-full rounded-2xl object-contain'
  if (media.type === 'video' && !failed) {
    return (
      <video
        src={media.mediaUrl}
        poster={poster}
        muted
        loop
        autoPlay={!reducedMotion()}
        playsInline
        controls
        preload="auto"
        onClick={(e) => e.stopPropagation()}
        onError={() => setFailed(true)}
        className={cls}
        aria-label={ev.title}
      />
    )
  }
  if (media.type === 'gif' && !failed) {
    return <img src={media.mediaUrl} alt={ev.title} onError={() => setFailed(true)} className={cls} />
  }
  return <img src={poster} alt={ev.title} className={cls} />
}
