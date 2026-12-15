// Copy that names a gesture ("Tap Reserve", "this phone") reads wrong on a laptop. pointerCopy swaps the words when the main input is a
// mouse or trackpad (hover + fine pointer); phones and touch tablets get the text exactly as written. Pure, so it is unit-tested
// (pointerCopy.test.mjs); pt() asks the browser once per call.
const RULES = [
  [/\bTapping\b/g, 'Clicking'], [/\btapping\b/g, 'clicking'],
  [/\bTaps\b/g, 'Clicks'], [/\btaps\b/g, 'clicks'],
  [/\bTap\b/g, 'Click'], [/\btap\b/g, 'click'],
  [/\bSwipe through\b/g, 'Browse'], [/\bswipe through\b/g, 'browse'],
  [/\bSwipe\b/g, 'Scroll'], [/\bswipe\b/g, 'scroll'],
  [/\bthis phone\b/g, 'this device'], [/\bThis phone\b/g, 'This device'],
  [/\byour phone\b/g, 'your device'], [/\bYour phone\b/g, 'Your device'],
]

export function pointerCopy(text, fine) {
  if (!fine || typeof text !== 'string') return text
  let out = text
  for (const [re, to] of RULES) out = out.replace(re, to)
  return out
}

export function isFinePointer() {
  try { return typeof window !== 'undefined' && !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches } catch { return false }
}

export const pt = (text) => pointerCopy(text, isFinePointer())
