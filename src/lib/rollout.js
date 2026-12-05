// Owner media editor helpers. (The viewer's media list lives in media.js.)
// Owner reorder: move ids[i] one step (dir -1 up / +1 down). Returns a new array; out-of-range moves are no-ops.
export function moveItem(ids, i, dir) {
  const j = i + dir
  if (!Array.isArray(ids) || i < 0 || i >= ids.length || j < 0 || j >= ids.length) return ids
  const out = ids.slice(); [out[i], out[j]] = [out[j], out[i]]
  return out
}
