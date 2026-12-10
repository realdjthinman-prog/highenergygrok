import { useEffect } from 'react'

// Generic "a sheet is up" signal. Any sheet calls useSheetPresence() while it is mounted; the body gets data-sheet-open="<count>"
// and the class sheet-open (hooks for CSS, e.g. to hold a video). Sheets FLOAT OVER the flyer now: nothing is measured or
// written per frame, and no custom property is set on <body>. (The first version wrote --sheet-top on <body> and let a
// FlyerStage resize the flyer to fit above the sheet; --sheet-top is inherited by every element, so each write restyled all
// ~6,700 elements of the 250-slide carousel, several times while the sheet animated in. See docs in the PR.)
let open = 0

function sync() {
  if (open > 0) { document.body.dataset.sheetOpen = String(open); document.body.classList.add('sheet-open') }
  else { delete document.body.dataset.sheetOpen; document.body.classList.remove('sheet-open') }
}

export function useSheetPresence(active = true) {
  useEffect(() => {
    if (!active) return undefined
    open += 1
    sync()
    return () => { open = Math.max(0, open - 1); sync() }
  }, [active])
}
