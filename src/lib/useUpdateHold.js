import { useEffect } from 'react'
import { holdStore } from './updateGuard'

// Hold quiet app updates while active (a half-filled Create / Edit form, a flyer upload in progress).
// The update applies itself as soon as the last hold is released (saved, cancelled, or left the screen).
export function useUpdateHold(active = true) {
  useEffect(() => {
    if (!active) return undefined
    return holdStore.add()
  }, [active])
}
