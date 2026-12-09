import { useEffect } from 'react'

// Generic "a bottom sheet is up" signal. Any bottom sheet calls useSheetPresence() while it is mounted; the body gets
// data-sheet-open="<count>" and the CSS variable --sheet-top (the top edge of the highest open sheet, in px from the
// viewport top). The events screen uses both to fit the flyer into the space above the sheet (see EventSwiper).
// Sheets in other branches only need the same one-line hook; nothing else is shared.
let open = 0

function measure() {
  const sheets = [...document.querySelectorAll('.badge-sheet, [data-bottom-sheet]')]
  const tops = sheets.map(s => s.getBoundingClientRect().top).filter(t => t > 0 && t < window.innerHeight)
  if (tops.length) document.body.style.setProperty('--sheet-top', `${Math.round(Math.min(...tops))}px`)
  else document.body.style.removeProperty('--sheet-top')
}

function sync() {
  if (open > 0) { document.body.dataset.sheetOpen = String(open); document.body.classList.add('sheet-open') }
  else { delete document.body.dataset.sheetOpen; document.body.style.removeProperty('--sheet-top'); document.body.classList.remove('sheet-open') }
}

export function useSheetPresence(active = true) {
  useEffect(() => {
    if (!active) return
    open += 1
    sync()
    // The sheet animates in, so measure on the next frames and whenever it resizes (content change, keyboard).
    const raf = requestAnimationFrame(measure)
    const t = setTimeout(measure, 320)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    document.querySelectorAll('.badge-sheet, [data-bottom-sheet]').forEach(s => ro?.observe(s))
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf); clearTimeout(t); ro?.disconnect(); window.removeEventListener('resize', measure)
      open = Math.max(0, open - 1)
      sync()
      if (open > 0) measure()
    }
  }, [active])
}
