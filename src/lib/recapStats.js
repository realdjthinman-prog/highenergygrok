export function mergeRecapStats(previous, incoming) {
  if (!incoming || Object.keys(incoming).length === 0) return previous
  return { ...previous, ...incoming }
}

export function recapButtonCount(stat) {
  const n = Number(stat?.recap_media_count)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}
