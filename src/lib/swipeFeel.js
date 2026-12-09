// One swipe feel for every Embla carousel in the app (feed, calendars). See EventSwiper for the history:
// `duration` drives arrow / programmatic jumps; on finger release Embla 8 uses its own speed, which we soften to 30.
export const SNAP_DURATION = 28
export const RELEASE_DURATION = 30
// The events feed only. Embla's release is a spring (velocity += gap / duration, velocity *= 0.68), so a high duration means a
// long slow "cushion" at the end. 30 (softer than Embla's own 25) took ~1.1s from finger-up to a full stop, the last 5% alone
// ~0.6s. 16 is the crisp release the feed used before it was softened (33a03b0 -> c6af3fa): ~0.35s to a full stop, no overshoot.
// The original site never overrode the release, so it settled with Embla's own 25 (~0.9s). The calendar keeps 30.
export const FEED_SNAP_DURATION = 20
export const FEED_RELEASE_DURATION = 16
export const REDUCED_DURATION = 4
