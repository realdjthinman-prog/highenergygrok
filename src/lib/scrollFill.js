// How "filled in" the floating action pills are: 0 at the top of a card, 1 at the end of its scroll.
// A card that has nothing to scroll counts as fully read (1), so its actions are bold.
export function fillProgress(scrollTop, scrollHeight, clientHeight) {
  const max = scrollHeight - clientHeight
  if (!(max > 4)) return 1
  const p = scrollTop / max
  return p < 0 ? 0 : p > 1 ? 1 : p
}

// prefers-reduced-motion: a fixed mid state that does not follow the scroll.
export const REDUCED_FILL = 0.5
