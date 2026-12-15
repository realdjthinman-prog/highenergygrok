# Listing kit: posting each event to outside calendars

Researched **Dec 15, 2026**. Eventbrite and Resident Advisor were removed the same day at the user's request. Every limit below comes from the site's own page (linked) unless it says otherwise. Sites change their forms: if a field has moved, the copy in the kit is still right, just paste it where it now lives.

## How to use it

1. Sign in as an admin. Open **My events**, tap **Listing kit** on the event (or **Edit → Listing kit**). The page is `/admin/events/<id>/listings`. It is admin-only.
2. Fix anything in the yellow **Check before you post** box first (start time, address, age policy, flyer). The age policy box at the top changes the copy for every site (events do not store an age policy; it is read from the description when it says 21+, 18+ or all ages).
3. Per site: **Open submission page**, then tap **Copy** next to each field and paste. Tap **Download** under the flyer for that site's size. Tick **Posted** and paste the listing's address when it is live.
4. A recurring series gets one listing per night, each with that night's flyer. Open the kit from each occurrence; do not use a site's "repeats" option, so every night keeps its own flyer and tagged link.

Nothing is posted for you. The kit never creates accounts or sends email: the two email sites open a draft in your own mail app.

**Links.** Every listing points to `https://highenergy.app/e/<event id>?utm_source=<site>&utm_medium=listing&utm_campaign=<event-title>-<date>` so guests RSVP or buy on highenergy.app and we can see which site sent them. `<site>` is the id in the table below.

**Times.** America/Detroit, written like "10:00 PM – 2:00 AM (next day) · Detroit time (ET)". **Price.** "Free RSVP" when RSVP is on and nothing is priced, else the cheapest printed price.

**Flyer sizes.** Made in the browser: a fixed size puts the whole flyer, never cropped, over a blurred copy of itself; "same shape" sizes only shrink it. Files are saved as JPEG under each site's size cap.

**Saving "Posted".** Kept in the browser. To also keep it in the database (so it follows you between devices) apply `supabase/migrations/20270108120000_event_listings.sql` (needs the owner's OK; not applied). The page works either way.

## Ranked by expected reach for Detroit nightlife

"Account once" = create a free account one time, then it is just paste. All listings below are free.

| # | Site (id) | Submit | Account | Review | Link back to highenergy.app | Limits and image |
|---|---|---|---|---|---|---|
| 1 | **Facebook Events** (facebook-events) | [facebook.com/events/create](https://www.facebook.com/events/create) | Once (Facebook + the High Energy page) | Not stated (normally live at once) | **Yes**, "Ticket link" field on a page event, free events included | Title 64 chars; cover 1920×1005; no published description cap |
| 2 | **AllEvents** (allevents) | [allevents.in/manage/create.php](https://allevents.in/manage/create.php) | Once | Not stated | **Yes**, Tickets → "Link to other ticketing website" | Title 3+ words / 10+ chars; ideal description 250–500 words; banner 1200×600 and thumbnail 600×600, 5 MB max |
| 3 | **Detroit Metro Times** (metro-times) | [community.metrotimes.com/detroit/events/addevent](https://community.metrotimes.com/detroit/events/addevent) | **None** | Up to 48 h; send 2+ weeks ahead for print | **Yes**, "Ticket URL" | Description **100 words max** (they edit for length); needs venue, time, price; no time given = listed at 9 pm; image jpg/png/webp 5 MB max, shown on promoted events only |
| 4 | **313.events** (313-events) | [313.events/submit.html](https://313.events/submit.html) | **None** | Checked by hand, no time promised | **Yes**, "Ticket / RSVP link" plus an "Event page link" | Price field is a number (ranges, fees and age go in the notes box); flyer JPG/PNG/WEBP/GIF 4 MB max |
| 5 | **Social Scene** (social-scene) | [socialscene.us/submit](https://www.socialscene.us/submit) | **None** | 24–48 h | **Yes**, ticket links go to the organizer's own seller | Name, organizer, dates/times, venue, address, categories, price, image, description; edits by email |
| 6 | **Visit Detroit** (visit-detroit) | [visitdetroit.com/events/submit-your-event](https://visitdetroit.com/events/submit-your-event/) | **None** | 5–7 business days; send 2+ weeks ahead | Likely (the form is hosted elsewhere and could not be read) | Public events in Wayne, Oakland or Macomb counties only; no promo-only or networking events; asks for a high-quality horizontal photo |
| 7 | **Live Reggae Music** (live-reggae-music) | [livereggaemusic.com/submit](https://livereggaemusic.com/submit/) | **None** (email) | A few days | **Yes**, they check your public ticket or RSVP page | Reggae, dancehall, soca, calypso, Afrobeats or amapiano must be the main music; weekly nights welcome |
| 8 | **Reggae Lime** (reggae-lime) | [reggaelime.com/submit](https://reggaelime.com/submit) | **None** | Not stated | **Yes** (ticketed events need a ticket link; from a search summary) | Reggae and dancehall only, "not a general Caribbean events directory"; image 1080×1350, JPG/PNG, 5 MB |
| 9 | **313 Current** (313-current) | [313current.com/join/events](https://313current.com/join/events) | Once (it makes one for you) | Reviewed by a person | Not confirmed: put our link in the description | Builds the listing as you type, starting with the event name |
| 10 | **Bandsintown** (bandsintown) | [artists.bandsintown.com](https://artists.bandsintown.com) | Once (DJ's artist page) | Not stated | **Yes**, ticket link + type (Tickets / RSVP / Free); they rewrite it to count clicks | Only for a DJ who has or claims an artist page; add the date to each DJ's page |
| 11 | **Detroit Hub** (detroit-hub) | [thedethub.com/submit](https://thedethub.com/submit/) | **None** (email) | A person checks it | **Yes**, they verify against your link | Leans to free and community events; they never mark an event free unless told; low reach |

### Which need an account set up once

Facebook (with the High Energy page, so the Ticket link button shows), AllEvents, 313 Current, Bandsintown (only if a DJ has an artist page). **No account at all:** Metro Times, 313.events, Social Scene, Visit Detroit, Live Reggae Music, Reggae Lime, Detroit Hub.

### Best first pass (most reach for the least work)

Facebook Events, AllEvents, Metro Times, 313.events, Social Scene. Add Live Reggae Music (and Reggae Lime for dancehall nights) for the genre fans. Visit Detroit only for bigger, earlier-planned nights.

## Facebook Events: can the Meta connection create the event?

**No.** Researched Dec 15, 2026 against Meta's current docs:

- The Graph API [Event reference](https://developers.facebook.com/docs/graph-api/reference/event/) says "Access to Events on Users and Pages is only available to Facebook Marketing Partners", and its Creating and Deleting sections read "You can't perform this operation on this endpoint." There is no Page-events edge in the [Page reference](https://developers.facebook.com/docs/graph-api/reference/page/) either (the page for `/{page-id}/events` is a 404).
- The one way to create events from software is the [Official Events API](https://developers.facebook.com/products/official-events-api/), for partner platforms. Meta's page says it is for approved partners and that onboarding of new partners is paused.
- Meta removed event management from the API long ago ([v3.3 endpoint deprecations](https://developers.facebook.com/docs/graph-api/changelog/4-30-2019-endpoint-deprecations/)).
- So it does not matter that our app is in Development mode or that the system-user token is a Page admin's: there is no permission to request. Our token has the Page-posting permissions (pages_manage_posts, pages_read_engagement, pages_show_list, instagram_basic, instagram_content_publish; see docs/admin-social/META_SETUP.md); none of them covers events. I did not call Meta (the token lives only in Vercel).

**What our connection can still do once the event exists (not built):**

- Reading the event back to fill in the Posted address: **no** (same Event limitation). Paste the address by hand; the Posted box takes it.
- Posting the event's link to the Page feed: **yes in principle**. `POST /{page-id}/feed` with `link` or `message` needs a Page token and pages_manage_posts ([Page feed reference](https://developers.facebook.com/docs/graph-api/reference/page/feed/)), which the admin posting code already uses for Page posts. Automatic Facebook / Instagram posting is parked until App Review, so this is only a description. Doing it by hand: open the event → Share → Share to a Page.

**Fastest manual path (what the kit's Facebook block does):** Open submission page (facebook.com/events/create) → switch to the High Energy page → cover first (download at 1920×1005) → copy fields top to bottom → Ticket link = our tagged address → paste the event's address into Posted. The order of Facebook's form could not be fetched (Meta's help pages time out), so it is from memory.

## Looked at and left out

| Site | Why |
|---|---|
| Eventbrite | User chose to skip, Dec 15, 2026. (Notes kept: its policy says events "must use Eventbrite to offer valid free or paid registrations or tickets", so no outside RSVP; [policy](https://www.eventbrite.com/help/en-us/articles/387904/what-is-eventbrites-policy-on-non-events/).) |
| Resident Advisor | User chose to skip, Dec 15, 2026. (Notes kept: electronic-music events only, tickets run through RA, an outside ticket link was not confirmed; [submitting events](https://support.ra.co/article/12-submitting-events).) |
| Posh | A listing on Posh can link out, but only to an approved ticketing platform (Eventbrite, Partiful, Dice, Ticketmaster): highenergy.app would be refused. Posh RSVP would split the guest list. [Posh help](https://support.posh.vip/en/articles/17299835-third-party-links-list-your-event-elsewhere-share-them-on-posh) |
| Luma | Registration happens on Luma; no external-link registration. Mostly tech and community events, little nightlife reach. [Luma help](https://help.luma.com/p/creating-an-event) |
| Dice | Promoters apply and sell on Dice; no external link. [Dice promoters](https://dice.fm/partners/work-with-us/promoters) |
| Songkick | Promoters and organizers cannot add ticket links; only artists via Tourbox. [Songkick](https://support.songkick.com/hc/en-us/articles/360012422994-Add-a-ticket-link-to-Songkick) |
| What's Happenin (Detroit) | Submissions are paused. [page](https://whatshappenin.app/detroit/submit) |
| Electronic Dispatch | Only official ticket outlets (AXS, RA, Tixr, DICE, Ticketmaster and similar) and mainly underground electronic; Detroit is "select coverage". [page](https://electronicdispatch.com/submit-event/) |
| Do313 | No public submission form found. |
| Detroit Free Press | "Promote your own event" has no public form; newsroom email only. |
| Eventful | No live submission page found; treated as dead. |

## Things to know

- Review times marked "Not stated" are not published by the site.
- Facebook's help pages timed out while researching; the 64-character event name and 1920×1005 cover size come from Facebook Help via search and [Sprout Social](https://sproutsocial.com/insights/facebook-event-cover-photos/). The "Ticket link" field on page events is described in several ticketing vendors' guides.
- Reggae Lime's and Visit Detroit's forms did not load their full field lists for us, so those sites' field lists are the best match, not a copy.
- Nothing in this kit spends money. Facebook, Metro Times and the others also sell paid promotion; the kit does not touch it.
