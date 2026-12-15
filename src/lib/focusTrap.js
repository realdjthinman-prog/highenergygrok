import { useEffect } from 'react'

// Keeps Tab / Shift+Tab inside an open dialog (the floating sheets, which are centred dialogs on desktop). Esc is handled by each sheet.
// nextTabTarget is pure so it can be tested: given how many focusable elements the dialog holds and which one has focus (-1 = the
// dialog itself, or something outside it), it returns the index to focus, or null when the browser's own Tab does the right thing.
export function nextTabTarget(count, activeIndex, shift) {
  if (count <= 0) return -1                       // nothing focusable: keep focus on the dialog
  if (activeIndex < 0) return shift ? count - 1 : 0
  if (shift && activeIndex === 0) return count - 1
  if (!shift && activeIndex === count - 1) return 0
  return null
}

export const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'

function focusables(root) {
  return [...root.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
}

export function useFocusTrap(ref) {
  useEffect(() => {
    const root = ref.current
    if (!root) return undefined
    const onKey = (e) => {
      if (e.key !== 'Tab' || e.defaultPrevented) return
      const list = focusables(root)
      const at = list.indexOf(document.activeElement)
      const to = nextTabTarget(list.length, at, e.shiftKey)
      if (to === null) return
      e.preventDefault()
      if (to === -1) root.focus({ preventScroll: true })
      else list[to].focus({ preventScroll: true })
    }
    root.addEventListener('keydown', onKey)
    // focus that lands outside while the dialog is open (a click on the page behind, a script) is pulled back in on the next Tab
    const onOutside = (e) => { if (e.key === 'Tab' && !root.contains(document.activeElement)) { e.preventDefault(); const list = focusables(root); (list[e.shiftKey ? list.length - 1 : 0] || root).focus({ preventScroll: true }) } }
    document.addEventListener('keydown', onOutside)
    return () => { root.removeEventListener('keydown', onKey); document.removeEventListener('keydown', onOutside) }
  }, [ref])
}
