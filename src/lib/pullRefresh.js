// Pull-down-to-refresh on the phone events screen: the decision logic only (no DOM), so it can be unit tested.
//
// A gesture starts as 'pending'. After a few pixels of movement it is judged ONCE and locked:
//   'pull' : a mostly vertical, downward drag that began while the card scroller was at its top, with no sheet / menu /
//            search dropdown open. The finger then drives the indicator (with resistance).
//   'none' : anything else (a horizontal flyer swipe, an upward scroll, a drag that starts mid-scroll, an overlay open).
// Once 'none', the gesture never becomes a pull, so the horizontal Embla swipe and normal scrolling are untouched.
export const DECIDE_PX = 8          // movement needed before judging the direction
export const VERTICAL_RATIO = 1.4   // |dy| must be at least this many times |dx|
export const THRESHOLD = 70         // indicator travel (px) that triggers a refresh on release
export const MAX_PULL = 112         // indicator travel cap
export const RESIST = 0.5           // finger px -> indicator px

export function judgeGesture({ dx, dy, atTop, blocked }) {
  if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return 'pending'
  if (blocked || !atTop) return 'none'
  if (dy <= 0) return 'none'                       // upward
  if (dy < Math.abs(dx) * VERTICAL_RATIO) return 'none' // sideways or diagonal: the flyer swipe
  return 'pull'
}

// Resistance: linear at first, easing towards the cap so it never runs away.
export function pullDistance(dy) {
  if (!(dy > 0)) return 0
  const d = dy * RESIST
  return d <= THRESHOLD ? d : Math.min(MAX_PULL, THRESHOLD + (d - THRESHOLD) * 0.45)
}

export const shouldRefresh = (pull) => pull >= THRESHOLD

// Where a refresh lands: no focused event, so the swiper opens on its default card (initialIndex: the event happening now,
// else the next upcoming one). It never keeps the card that was on screen.
export const pullFocusId = () => null
