import { useEffect, useRef, useState } from 'react'
import { eventMedia, videoPlaybackSources, videoPreloadMode } from '../lib/flyerMedia'
import { motionPlanOf } from '../lib/motionPlan'
import { useDesktop } from '../lib/useMedia'
import FlyerCanvasMotion from './FlyerCanvasMotion'

// True while `ref` is on screen (always true where IntersectionObserver is missing).
function useInView(ref, rootMargin = '0px') {
  const [inView, setInView] = useState(true)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver !== 'function') return undefined
    const io = new IntersectionObserver(([e]) => setInView(!!e?.isIntersecting), { rootMargin })
    io.observe(el)
    return () => io.disconnect()
  }, [ref, rootMargin])
  return inView
}

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// Moving flyer laid over the static poster (the poster <img> stays underneath, so a failed / unsupported video just
// keeps showing the poster). Video: <video muted loop playsInline>. On phones, plays the compact <stem>-og.mp4 copy
// first (~811 KB, immutable-cached) and falls back to the original URL if no compact copy exists, without preload="auto"
// on the full-size original. GIF / animated WebP: overlays the poster only while active and in view.
// Defaults to object-contain so the video occupies the exact same pixels as the static poster underneath (no size jump).
// Renders nothing for a plain image flyer.
export default function FlyerMotion({ ev, active = true, near = false, className = 'absolute inset-0 h-full w-full rounded-xl object-contain' }) {
  const media = eventMedia(ev)
  const plan = motionPlanOf(ev)
  const desktop = useDesktop()
  const sources = media.type === 'video' ? videoPlaybackSources(media.mediaUrl, { compact: !desktop }) : []
  const boxRef = useRef(null)
  const videoRef = useRef(null)
  const inView = useInView(boxRef)
  const [srcIndex, setSrcIndex] = useState(0)
  const [failed, setFailed] = useState(false)
  const reduce = reducedMotion()
  const want = active && inView && !reduce
  const shouldArm = want || ((active || near) && !reduce)
  const [armed, setArmed] = useState(() => !reduce && (active || near))
  const [playing, setPlaying] = useState(false)
  useEffect(() => { setSrcIndex(0); setFailed(false); setPlaying(false) }, [media.mediaUrl, desktop])

  const videoSrc = sources[srcIndex] || media.mediaUrl
  const usingCompact = !desktop && sources.length > 1 && srcIndex === 0

  // Start loading immediately when active or near; a few seconds after it is no longer near/wanted (swiped away),
  // drop the <video> so a long swipe through the timeline never keeps dozens of buffered videos in memory.
  useEffect(() => {
    if (shouldArm) { setArmed(true); return undefined }
    const t = setTimeout(() => { setArmed(false); setPlaying(false) }, 4000)
    return () => clearTimeout(t)
  }, [shouldArm])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (want) {
      const p = v.play()
      if (p && p.catch) p.catch(() => setPlaying(false)) // autoplay refused (battery saver): the poster stays
    } else {
      v.pause()
    }
  }, [want, armed, videoSrc])

  const onVideoError = () => {
    if (srcIndex + 1 < sources.length) {
      setPlaying(false)
      setSrcIndex(i => i + 1)
    } else {
      setFailed(true)
    }
  }

  if (media.type === 'image' || failed) {
    return plan ? <FlyerCanvasMotion plan={plan} active={active} className={className} /> : null
  }
  return (
    <span ref={boxRef} className="pointer-events-none absolute inset-0 block" aria-hidden="true">
      {media.type === 'video' && armed && (
        <video
          key={videoSrc}
          ref={videoRef}
          src={videoSrc}
          autoPlay={want}
          muted
          loop
          playsInline
          preload={videoPreloadMode({ want, desktop, usingCompact })}
          disablePictureInPicture
          draggable="false"
          onPlaying={() => setPlaying(true)}
          onError={onVideoError}
          className={`${className} transition-opacity duration-200 ${playing ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
      {media.type === 'gif' && armed && want && (
        <img
          src={media.mediaUrl}
          alt=""
          decoding="async"
          draggable="false"
          onLoad={() => setPlaying(true)}
          onError={() => setFailed(true)}
          className={`${className} transition-opacity duration-200 ${playing ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </span>
  )
}
