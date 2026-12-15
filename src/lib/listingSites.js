// The outside event calendars the Listing kit (/admin/events/<id>/listings) prepares copy for. ONE place for every site's facts:
// where to submit, what it costs, what it takes, the limits, the image size, whether it may link back to highenergy.app.
// Researched Dec 15 2026; the sources are in docs/marketing/LISTING_KIT.md. Pure data, no React.
//
//   group    'link'       : the listing may point to highenergy.app for the RSVP / tickets (a ticket-URL or RSVP-link field)
//            'restricted' : the site wants the RSVP / tickets on ITS OWN checkout. We still prepare the copy (with our link in the text where
//                           allowed) but the page says so loudly. Use these only when the user is fine splitting RSVPs.
//   account  true = the user creates a free account ONCE; false = no account needed.
//   how      'form' (web form), 'email' (a prefilled email the user sends), 'dashboard' (a logged-in event builder)
//   limits   { title, short, words }: the site's stated caps (chars, chars, words); a key is absent when the site publishes none.
//   images   [{ id, label, w, h, maxBytes }]; w/h null = keep the flyer's own shape (long edge capped at 2000 px).
//   fields   what to copy, in the site's own order: key names are the builders in listingKit.js (FIELD_BUILDERS).

const MB = 1024 * 1024

export const SITES = [
  {
    id: 'facebook-events', rank: 1, group: 'link', name: 'Facebook Events', how: 'dashboard', account: true,
    submitUrl: 'https://www.facebook.com/events/create', free: true, review: 'Not stated (normally live at once)',
    linkOut: 'Yes: the Ticket link field (page events). Free events can use it too.',
    summary: 'Biggest reach for a Detroit party. Create it as an event on the High Energy page (not a personal profile) so the Ticket link button shows.',
    limits: { title: 64 },
    images: [{ id: 'cover', label: 'Event cover 1920×1005', w: 1920, h: 1005, maxBytes: 8 * MB }],
    fields: ['title', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'longDesc', 'ticketLink', 'ageLine', 'priceLine', 'category'],
    sources: ['https://sproutsocial.com/insights/facebook-event-cover-photos/', 'https://www.facebook.com/help/152853131746337', 'https://www.facebook.com/business/help/307523053476429'],
    notes: ['Meta’s help pages timed out when fetched; the title cap (64) and cover size come from Facebook Help via search and Sprout Social. The field is labelled "Ticket link" / "Tickets URL".', 'Posting to the page from the web, not the app, shows every field.'],
  },
  {
    id: 'allevents', rank: 2, group: 'link', name: 'AllEvents', how: 'dashboard', account: true,
    submitUrl: 'https://allevents.in/manage/create.php', free: true, review: 'Not stated',
    linkOut: 'Yes: Tickets section, "Link to other ticketing website".',
    summary: 'Free, pulled into Google and city "things to do" pages. Create an organizer account once, then each event takes a few minutes.',
    limits: { title: 100 },
    images: [
      { id: 'banner', label: 'Banner 1200×600', w: 1200, h: 600, maxBytes: 5 * MB },
      { id: 'thumb', label: 'Thumbnail 600×600', w: 600, h: 600, maxBytes: 5 * MB },
    ],
    fields: ['title', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'longDesc', 'ticketLink', 'priceLine', 'ageLine', 'category'],
    sources: ['https://support.allevents.in/article/11-how-to-create-an-event-on-allevents', 'https://support.allevents.in/article/193-how-do-i-add-an-external-ticketing-link', 'https://allevents.in/pages/pricing'],
    notes: ['Title: at least 3 words / 10 characters. Ideal description: 250 to 500 words (ours is shorter; add lineup bios if you have them).', 'Choose Single Event for one night. Pick the Tickets option "Link to other ticketing website" and paste the link below.'],
  },
  {
    id: 'metro-times', rank: 3, group: 'link', name: 'Detroit Metro Times', how: 'form', account: false,
    submitUrl: 'https://community.metrotimes.com/detroit/events/addevent', free: true, review: 'Up to 48 hours (send 2+ weeks ahead for print)',
    linkOut: 'Yes: Ticket URL field.',
    summary: 'Detroit’s weekly paper calendar (print and web). No account. Send at least two weeks before the date.',
    limits: { title: 100, words: 100 },
    images: [{ id: 'flyer', label: 'Flyer', hint: 'jpg, png or webp · 5 MB max · only shown on promoted events', w: null, h: null, maxBytes: 5 * MB }],
    fields: ['title', 'category', 'venue', 'dateUS', 'startTime12', 'endTime12', 'shortWords', 'priceLine', 'ticketLink'],
    sources: ['https://community.metrotimes.com/detroit/events/addevent', 'https://www.metrotimes.com/detroit-calendarsubmissionguidelines-page/', 'https://www.metrotimes.com/detroit-faqs-page/'],
    notes: ['Description is capped at 100 words and they edit for length and style.', 'Music listings must include the venue, time and cover price. If you leave the start time blank they list 9 pm.', 'Find the venue in their list first; add it as a new location only if it is missing. The form also asks for your email (not shown publicly).'],
  },
  {
    id: '313-events', rank: 4, group: 'link', name: '313.events', how: 'form', account: false,
    submitUrl: 'https://313.events/submit.html', free: true, review: 'Checked by hand (no time promised)',
    linkOut: 'Yes: "Ticket / RSVP link" and an "Event page link".',
    summary: 'Detroit-area calendar, free, no account. Has a Repeats option, but post one listing per night so each gets its own flyer.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer', hint: 'JPG, PNG, WEBP or GIF · 4 MB max', w: null, h: null, maxBytes: 4 * MB }],
    fields: ['title', 'category', 'dateISO', 'startTime', 'venue', 'streetAddress', 'cityState', 'priceNumber', 'ticketLink', 'eventLink', 'detailsDesc', 'promoter'],
    sources: ['https://313.events/submit.html'],
    notes: ['Put age limits, fees and price ranges in the "What should attendees know?" box (the price field takes numbers only).', 'Leave "Ticket / RSVP link" as our link; the second link box is for a Facebook event or similar once it exists.'],
  },
  {
    id: 'social-scene', rank: 5, group: 'link', name: 'Social Scene', how: 'form', account: false,
    submitUrl: 'https://www.socialscene.us/submit', free: true, review: '24 to 48 hours',
    linkOut: 'Yes: ticket links go to wherever the organizer sells (our page is fine).',
    summary: 'Curated Detroit events list, no login. Includes day parties and live music.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer', w: null, h: null, maxBytes: 5 * MB }],
    fields: ['title', 'promoter', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'category', 'priceLine', 'ticketLink', 'longDesc'],
    sources: ['https://www.socialscene.us/submit', 'https://www.socialscene.us/faq'],
    notes: ['They pick "the good stuff", so a clear flyer and a full description help. Edits and cancellations go by email to submissions@socialscene.us.'],
  },
  {
    id: 'visit-detroit', rank: 6, group: 'link', name: 'Visit Detroit', how: 'form', account: false,
    submitUrl: 'https://visitdetroit.com/events/submit-your-event/', free: true, review: '5 to 7 business days (send 2+ weeks ahead)',
    linkOut: 'Likely (their form is hosted at forms.idss.com and was not readable here). Use the ticket link field if it is there.',
    summary: 'The city’s tourism calendar. Strict: public events in Wayne, Oakland and Macomb counties, entertainment counts, nightlife-only "party" events are hit and miss.',
    limits: { },
    images: [{ id: 'photo', label: 'Horizontal photo 1600×900', hint: 'they ask for a high-quality horizontal photo', w: 1600, h: 900, maxBytes: 5 * MB }],
    fields: ['title', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'longDesc', 'priceLine', 'ticketLink', 'ageLine'],
    sources: ['https://visitdetroit.com/events/submit-your-event/'],
    notes: ['Must be public (free or ticketed), in Wayne, Oakland or Macomb county, and not a promo-only or networking event. They ask for a high-quality horizontal photo.', 'The form itself loads from forms.idss.com, so these field names are our best match, not a copy of theirs.'],
  },
  {
    id: 'live-reggae-music', rank: 7, group: 'link', name: 'Live Reggae Music', how: 'email', account: false,
    submitUrl: 'https://livereggaemusic.com/submit/', free: true, review: 'Usually a few days',
    linkOut: 'Yes: they check the listing against your public ticket or RSVP page.',
    summary: 'Reggae, dancehall, soca and Afrobeats events in 48 US cities, including Detroit. The button builds an email; you press send.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer to attach', hint: 'attach it to the email', w: null, h: null, maxBytes: 5 * MB }],
    fields: ['title', 'dateLong', 'startTime', 'venue', 'streetAddress', 'cityState', 'priceRange', 'ticketLink', 'genres'],
    email: { to: 'shows@livereggaemusic.com', subject: 'Show submission' },
    sources: ['https://livereggaemusic.com/submit/'],
    notes: ['Only when reggae, dancehall, soca, calypso, Afrobeats or amapiano is the main music. Weekly or monthly nights are welcome: give the dates.'],
  },
  {
    id: 'reggae-lime', rank: 8, group: 'link', name: 'Reggae Lime', how: 'form', account: false,
    submitUrl: 'https://reggaelime.com/submit', free: true, review: 'Not stated',
    linkOut: 'Yes: ticketed events need a ticket link.',
    summary: 'Global reggae and dancehall guide, browse by state. Reggae and dancehall only (not a general Caribbean or Afrobeats directory), so skip pure Afrobeats nights.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer 1080×1350', hint: '4:5 · JPG or PNG · 5 MB max', w: 1080, h: 1350, maxBytes: 5 * MB }],
    fields: ['title', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'priceLine', 'ticketLink', 'longDesc'],
    sources: ['https://reggaelime.com/submit', 'https://reggaelime.com/about'],
    notes: ['Image rules: max 5 MB, 1080×1350 recommended, JPG or PNG. Oversized images may be rejected.', 'The ticket-link requirement comes from a search summary of their form; their form only showed the image rules and the Event Title field to us.'],
  },
  {
    id: '313-current', rank: 9, group: 'link', name: '313 Current', how: 'form', account: true,
    submitUrl: 'https://313current.com/join/events', free: true, review: 'Reviewed by a person',
    linkOut: 'Not confirmed. The form builds the listing as you type; add our link in the description at least.',
    summary: 'Free Detroit and Metro Detroit calendar and newsletter. It creates a small account for you to manage the listing.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer', w: null, h: null, maxBytes: 5 * MB }],
    fields: ['title', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'longDesc', 'priceLine', 'ticketLink'],
    sources: ['https://313current.com/join/events'],
    notes: ['The form starts with just the event name and then builds the listing step by step, so the rest of the field list is a best match.'],
  },
  {
    id: 'bandsintown', rank: 10, group: 'link', name: 'Bandsintown (DJ side)', how: 'dashboard', account: true,
    submitUrl: 'https://artists.bandsintown.com', free: true, review: 'Not stated',
    linkOut: 'Yes: Add Event takes a ticket link and a type (Tickets, RSVP, Free). They rewrite the link to count clicks.',
    summary: 'Only if a DJ on the bill has (or claims) a Bandsintown artist page. Add the date to each DJ’s page separately.',
    limits: { },
    images: [],
    fields: ['dateISO', 'startTime', 'venue', 'address', 'ticketLink', 'ticketType', 'lineupLine'],
    sources: ['https://help.artists.bandsintown.com/en/articles/7048859-ticket-links', 'https://help.artists.bandsintown.com/en/articles/7039442-add-an-event', 'https://help.artists.bandsintown.com/en/articles/7039333-create-an-artist-page'],
    notes: ['Bandsintown for Artists is for performers (DJs count). Only artists with Bandsintown pages show on the lineup, and the event has to be added to each artist’s page.', 'Ticket label: if you add more than one link, one must be labelled Tickets. A free event shows as Free.'],
  },
  {
    id: 'detroit-hub', rank: 11, group: 'link', name: 'Detroit Hub', how: 'email', account: false,
    submitUrl: 'https://thedethub.com/submit/', free: true, review: 'A person checks it (no time given)',
    linkOut: 'Yes: they check the date and venue against the link you send.',
    summary: 'Local events page that leans to free, community and non-ticket-site events. Low reach, two minutes by email.',
    limits: { },
    images: [],
    fields: ['title', 'dateLong', 'startTime', 'venue', 'address', 'priceLine', 'ticketLink'],
    email: { to: 'Contact@Irondigitalmi.com', subject: 'Event submission' },
    sources: ['https://thedethub.com/submit/'],
    notes: ['They never mark an event free unless you say so; say "Free RSVP" plainly.'],
  },
  // ---- restricted: the site wants the RSVP / tickets on its own checkout ----
  {
    id: 'eventbrite', rank: 12, group: 'restricted', name: 'Eventbrite', how: 'dashboard', account: true,
    submitUrl: 'https://www.eventbrite.com/create', free: true, review: 'Not stated (normally live at once)',
    linkOut: 'No. Eventbrite’s policy: an event must use Eventbrite to offer its free or paid registrations.',
    summary: 'Large audience, but RSVP happens on Eventbrite, not highenergy.app. Free events cost nothing. Use it only if you are happy to run RSVPs there (guests then won’t be in our guest list).',
    limits: { title: 75, short: 140 },
    images: [{ id: 'cover', label: 'Image 2160×1080', hint: '2:1 · JPG or PNG · 10 MB max', w: 2160, h: 1080, maxBytes: 10 * MB }],
    fields: ['title', 'shortDesc', 'dateLong', 'startTime', 'endTime', 'venue', 'address', 'longDesc', 'ageLine', 'priceLine'],
    sources: ['https://www.eventbrite.com/help/en-us/articles/387904/what-is-eventbrites-policy-on-non-events/', 'https://www.eventbrite.com/blog/how-to-create-an-event-page-that-attendees-love/'],
    notes: ['The description may mention our link, but the ticket / registration step has to be Eventbrite’s. If you use it, set quantity high and tell people in the text to RSVP at highenergy.app so we still get the guest list.'],
  },
  {
    id: 'resident-advisor', rank: 13, group: 'restricted', name: 'Resident Advisor', how: 'dashboard', account: true,
    submitUrl: 'https://ra.co/pro/event/create', free: true, review: 'About 24 hours',
    linkOut: 'Not confirmed. RA sells tickets through RA; a link in the description is our only sure route.',
    summary: 'The club-night listing for electronic music. Afrobeats, amapiano and dancehall are on RA’s genre list, but it must be a DJ/club-led night. Duplicates are removed, so list each night once.',
    limits: { },
    images: [{ id: 'flyer', label: 'Flyer', w: null, h: null, maxBytes: 10 * MB }],
    fields: ['raTitle', 'dateLong', 'startTime', 'endTime', 'venue', 'longDesc', 'lineupLine', 'promoter', 'ageLine'],
    sources: ['https://support.ra.co/article/12-submitting-events', 'https://support.ra.co/article/496-promoter-faqs'],
    notes: ['Title rules: simple, no venue, no date, no emojis, no "free entry". You can’t change the date, time or venue after submitting (3 days with no sales), so check them first.', 'Tag artists who have RA pages, and add your promoter page. Needs a free RA user account.'],
  },
]

export const siteById = (id) => SITES.find((s) => s.id === id) || null
export const LINK_SITES = SITES.filter((s) => s.group === 'link')
export const RESTRICTED_SITES = SITES.filter((s) => s.group === 'restricted')
