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

// The floating heading, chevrons and top-edge fade go from fully visible (1) at the top of the
// card to gone (0). They fade over the first 120px of scroll, or the whole range if the card is
// shorter than that, so they are gone by the time you are reading the details. A short card with
// nothing to scroll stays visible (unlike fillProgress, which treats that as "fully read").
export const HEADING_FADE_PX = 120
// Reduced motion: snap hidden once the card has moved this many pixels, with no interpolation.
export const HEADING_FADE_SNAP_PX = 8

export function headingFade(scrollTop, scrollHeight, clientHeight, { reduced = false } = {}) {
  if (reduced) return scrollTop > HEADING_FADE_SNAP_PX ? 0 : 1
  const max = scrollHeight - clientHeight
  if (!(max > 4) || !(scrollTop > 0)) return scrollTop > 0 ? 0 : 1
  const fadeEnd = Math.min(HEADING_FADE_PX, max)
  const t = scrollTop / fadeEnd
  const p = t < 0 ? 0 : t > 1 ? 1 : t
  return 1 - p
}
