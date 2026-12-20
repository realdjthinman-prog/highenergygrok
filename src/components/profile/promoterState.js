// Verified promoter request state for the Profile row and /profile/promoter.
export function promoterRequestState(mine) {
  if (!mine) return 'none'
  if (mine.is_promoter) return 'approved'
  const s = mine.request?.status
  return s === 'pending' ? 'pending' : s === 'denied' ? 'denied' : 'none'
}

