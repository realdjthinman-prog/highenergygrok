import { tabForIndex } from './timelineTabs.js'

// Headings the floating arrows walk: the TimelineTabs groups, minus the unused
// lone "Upcoming" placeholder. prev/next are the neighbouring groups; jump to
// their `.first` index (the first flyer in that heading). A swipe still moves one flyer.
export function headingNeighbors(tabs, selectedIndex) {
  const headings = (tabs || []).filter(t => t.id !== 'upcoming')
  const currentId = tabForIndex(tabs, selectedIndex)
  const idx = headings.findIndex(t => t.id === currentId)
  return {
    current: idx >= 0 ? headings[idx] : null,
    prev: idx > 0 ? headings[idx - 1] : null,
    next: idx >= 0 && idx < headings.length - 1 ? headings[idx + 1] : null,
  }
}
