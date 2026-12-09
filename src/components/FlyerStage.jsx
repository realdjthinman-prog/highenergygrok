import { useLayoutEffect } from 'react'

// When a bottom sheet is up (body[data-sheet-open], see lib/sheetPresence.js) the flyer of the card on screen is scaled and
// moved so the WHOLE flyer sits in the space above the sheet. Phones only (< 768px). The transform is written straight onto
// the flyer element (no React state), and cleared when the sheet closes. Nothing about the layout changes: the transform
// does not reflow, so closing the sheet puts the flyer back exactly where it was.
const GAP = 10

const visibleSlide = () => {
  const slides = [...document.querySelectorAll('[data-testid="event-slide"]')]
  return slides.find(s => { const r = s.getBoundingClientRect(); return r.width > 0 && r.left >= -2 && r.right <= window.innerWidth + 2 }) || null
}

export default function FlyerStage({ watch }) {
  useLayoutEffect(() => {
    let flyer = null
    let raf = 0
    const clear = () => {
      if (flyer) { flyer.style.transform = ''; flyer.style.transition = ''; flyer.style.zIndex = ''; flyer.style.position = ''; flyer.classList.remove('flyer-stage-lifted') }
      flyer = null
    }
    const apply = () => {
      raf = 0
      const open = !!document.body.dataset.sheetOpen
      const phone = window.innerWidth < 768
      if (!open || !phone) { clear(); return }
      const slide = visibleSlide()
      const el = slide?.querySelector('.flyer-hit')
      if (!el) { clear(); return }
      if (flyer && flyer !== el) clear()
      flyer = el
      // Untransformed geometry: take the transform off for the measurement.
      const prev = el.style.transform
      el.style.transform = ''
      const r = el.getBoundingClientRect()
      el.style.transform = prev
      const sheetTop = parseFloat(document.body.style.getPropertyValue('--sheet-top')) || window.innerHeight
      const top = GAP
      const bottom = sheetTop - GAP
      const avail = bottom - top
      if (avail <= 40 || r.height <= 0) return
      const s = Math.min(1, avail / r.height)
      const h = r.height * s
      // Top-aligned when it cannot be centred nicely; centre it in the free space otherwise.
      const targetTop = top + Math.max(0, (avail - h) / 2)
      const dy = targetTop - r.top
      el.style.transformOrigin = '50% 0'
      el.style.transform = `translateY(${dy.toFixed(1)}px) scale(${s.toFixed(4)})`
    }
    const schedule = () => { if (!raf) raf = requestAnimationFrame(apply) }
    const mo = new MutationObserver(schedule)
    mo.observe(document.body, { attributes: true, attributeFilter: ['data-sheet-open', 'style'] })
    window.addEventListener('resize', schedule)
    const sc = document.querySelector('.card-scroll')
    sc?.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      mo.disconnect(); window.removeEventListener('resize', schedule); sc?.removeEventListener('scroll', schedule)
      if (raf) cancelAnimationFrame(raf)
      clear()
    }
  }, [watch])
  return null
}
