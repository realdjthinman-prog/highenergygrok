// The device cache for live QR secrets and guest access keys (API_CONTRACT §4.3). IndexedDB "he-tix" / store "kv", keys
// `he.tix.keys.<seat_id>` -> { seat_id, view_id, qr_secret, secret_version, server_offset_ms, saved_at } and `he.tix.access.<view_id>` -> key.
// Falls back to memory when IndexedDB isn't available (private mode). Sign-out clears everything (clearTicketKeys).
const mem = new Map()
let dbp = null
function db() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return (dbp ||= new Promise((resolve) => {
    try {
      const r = indexedDB.open('he-tix', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('kv')
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => resolve(null)
    } catch { resolve(null) }
  }))
}
async function tx(mode, fn) {
  const d = await db()
  if (!d) return fn(null)
  return new Promise((resolve) => {
    try {
      const t = d.transaction('kv', mode)
      const req = fn(t.objectStore('kv'))
      t.oncomplete = () => resolve(req?.result)
      t.onerror = () => resolve(undefined)
    } catch { resolve(undefined) }
  })
}
export async function getKv(k) { const v = await tx('readonly', s => (s ? s.get(k) : null)); return v ?? mem.get(k) ?? null }
export async function setKv(k, v) { mem.set(k, v); await tx('readwrite', s => (s ? s.put(v, k) : null)) }
export async function delKv(k) { mem.delete(k); await tx('readwrite', s => (s ? s.delete(k) : null)) }
export const seatKeyName = (seatId) => `he.tix.keys.${seatId}`
export const accessKeyName = (viewId) => `he.tix.access.${viewId}`

// Save the `code-key` answer; drop cached keys for seats it lists as unavailable or whose secret_version changed.
export async function saveCodeKeys(answer) {
  const offset = Number(answer?.server_time_ms) ? Number(answer.server_time_ms) - Date.now() : 0
  for (const k of answer?.keys || []) await setKv(seatKeyName(k.seat_id), { ...k, server_offset_ms: offset, saved_at: Date.now() })
  for (const u of answer?.unavailable || []) await delKv(seatKeyName(u.seat_id))
}
export async function clearTicketKeys() {
  mem.clear()
  const d = await db()
  if (d) await tx('readwrite', s => s.clear())
}
