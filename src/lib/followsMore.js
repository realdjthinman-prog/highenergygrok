// Venue and promoter follows for "From people you follow" on My calendar. Same store as entertainer follows
// (lib/follow.js): on the device when signed out, user_follows once signed in. Keys are normalizeName() values.
import { useFollows } from './follow.js'

export const useFollowedVenues = () => useFollows().venues
export const useFollowedPromoters = () => useFollows().promoters
