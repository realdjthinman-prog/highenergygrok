// Keyboard rules for the desktop header: the "/" and Cmd/Ctrl+K search shortcuts, and arrow-key movement inside the account menu.
// Pure, so they are unit-tested (src/lib/desktop/headerKeys.test.mjs).

const TYPING = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

// "/" (or Cmd/Ctrl+K) opens search, unless the user is typing somewhere or a modifier makes it a different shortcut.
// e.target is { tagName, isContentEditable }.
export function isSearchHotkey(e) {
  if (!e || e.defaultPrevented || e.isComposing) return false
  const k = String(e.key || '')
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && k.toLowerCase() === 'k') return true
  if (k !== '/' || e.metaKey || e.ctrlKey || e.altKey) return false
  const t = e.target
  if (t && (TYPING.has(String(t.tagName || '').toUpperCase()) || t.isContentEditable)) return false
  return true
}

// Arrow / Home / End inside a menu of n items; returns the new index, or -1 when the key is not a menu key.
// cur is the focused index (-1 = none yet).
export function menuIndex(key, cur, n) {
  if (!n) return -1
  if (key === 'ArrowDown') return cur < 0 ? 0 : (cur + 1) % n
  if (key === 'ArrowUp') return cur < 0 ? n - 1 : (cur - 1 + n) % n
  if (key === 'Home') return 0
  if (key === 'End') return n - 1
  return -1
}
