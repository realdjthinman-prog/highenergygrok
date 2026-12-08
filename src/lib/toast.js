// Tiny app-wide toast bus (survives navigation). showToast({ text, actionLabel?, onAction?, ms? })
// A toast fired before any Toaster is listening (e.g. the OAuth return landing while the page is still loading) is held
// and delivered when the first Toaster subscribes, instead of being lost.
const subs = new Set()
let pending = []
export function showToast(t) {
  const item = { id: Date.now() + Math.random(), ms: 6000, ...t }
  if (subs.size === 0) pending.push(item)
  else subs.forEach(fn => fn(item))
  return item.id
}
export function onToast(fn) {
  subs.add(fn)
  if (pending.length) { const held = pending; pending = []; held.forEach(t => fn(t)) }
  return () => subs.delete(fn)
}
