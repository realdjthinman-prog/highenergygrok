// Venue and promoter follows for "From people you follow". There is no follow data for venues or promoters yet
// (only entertainer follows, on this device, in lib/follow.js), so these return empty Sets. When the backend adds
// them (see the calendars report: user_follows), swap these for a real source; MyCalendar needs no other change.
const EMPTY = new Set()
export const useFollowedVenues = () => EMPTY
export const useFollowedPromoters = () => EMPTY
