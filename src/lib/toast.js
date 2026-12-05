// Tiny app-wide toast bus (survives navigation). showToast({ text, actionLabel?, onAction?, ms? })
const subs = new Set()
export function showToast(t) { const item = { id: Date.now() + Math.random(), ms: 6000, ...t }; subs.forEach(fn => fn(item)); return item.id }
export function onToast(fn) { subs.add(fn); return () => subs.delete(fn) }
