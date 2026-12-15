// The desktop (lg+) layout shared by Create (review step) and Edit, so the two can never drift apart ("Edit must always match Create"):
// the flyer in a sticky left column, the rows / sections in the main column. Below lg none of these apply and both screens are the
// single column they always were. Tailwind sees these strings because it scans src/**/*.js.
export const FORM_WIDE = 'lg:max-w-5xl'
export const FORM_GRID = 'lg:grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start lg:gap-x-10'
export const FORM_MEDIA = 'lg:col-start-1 lg:row-start-1 lg:sticky lg:top-24'
export const FORM_MAIN = 'min-w-0 lg:col-start-2 lg:row-start-1'
