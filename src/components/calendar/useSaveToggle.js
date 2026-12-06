import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../lib/supabase'
import { savedStore } from '../../lib/savedStore'
import { missingTable } from '../../lib/savedEvents'
import { showToast } from '../../lib/toast'

// Save / un-save from a calendar row (same store as the card's Calendar pill). Signed out it saves on the device
// and offers sign-in once per save.
export function useSaveToggle(signedIn, back = '/me/calendar') {
  const navigate = useNavigate()
  return useCallback(async (ev) => {
    const r = await savedStore.toggle(supabase, ev.id)
    if (r.error) { showToast({ text: missingTable(r.error) ? 'Saving events isn’t switched on yet' : 'Couldn’t update your calendar', ms: 3000 }); return }
    if (r.saved && r.where === 'local' && !signedIn) {
      showToast({ text: 'Saved on this phone', actionLabel: 'Sign in to sync', onAction: () => navigate(`/signin?next=${encodeURIComponent(back)}`), ms: 4500 })
      return
    }
    showToast({ text: r.saved ? 'Saved to your calendar' : 'Removed from your calendar', ms: 2200 })
  }, [signedIn, navigate, back])
}
