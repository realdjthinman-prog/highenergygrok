// Swipe down on the phone event screen (/?focus=<id>, opened from the category landing or search) to go back to the
// category Home landing. Decision logic only (no DOM), so it can be unit tested.
//
// A gesture starts as 'pending'. After a few pixels of movement it is judged ONCE and locked:
//   'down' : a mostly vertical, downward drag that began while the card scroller was at its top, with no sheet, menu,
//            search dropdown or full-screen flyer viewer open.
//   'none' : anything else (a sideways swipe between events, an upward drag, a drag that starts mid-scroll, an overlay).
// Once 'none', the gesture never becomes a go-home, so the horizontal event swipe and normal scrolling are untouched.
// Going Home needs a clear, intentional swipe: at least HOME_PX of downward travel when the finger lifts.
export const DECIDE_PX = 10
export const VERTICAL_RATIO = 1.4
export const HOME_PX = 110
export const MAX_SHIFT = 180

export function judgeSwipeDown({ dx, dy, atTop, blocked }) {
  if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return 'pending'
  if (blocked || !atTop) return 'none'
  if (dy <= 0) return 'none'
  if (dy < Math.abs(dx) * VERTICAL_RATIO) return 'none'
  return 'down'
}

// The screen follows the finger with a little resistance, capped.
export function followShift(dy) {
  if (!(dy > 0)) return 0
  return Math.min(MAX_SHIFT, dy * 0.6)
}

export const shouldGoHome = (dy) => dy >= HOME_PX

// Only the phone event screen opened with ?focus=<id>. The landing, filtered swiper views and wider screens keep their
// own pull-down behaviour.
export function swipeDownHomeActive({ width, pathname, search }) {
  if (!(width < 768)) return false
  if (pathname !== '/') return false
  return !!new URLSearchParams(search || '').get('focus')
}
