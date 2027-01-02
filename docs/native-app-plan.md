# High Energy native app plan (iOS + Android)

Status: proposal plus a starter scaffold on branch app/capacitor-shell. Nothing here is merged, submitted to a store, or applied to the database.
Written Jan 2, 2027. Prices and requirements were checked against the linked pages on that date; re-check before relying on them.

## 1. Summary

- **Approach:** a [Capacitor](https://capacitorjs.com/docs) shell (Capacitor 9). The current starter scaffold in [native/](../native/README.md) loads https://highenergy.app for development. Before the first store release, bundle the website inside the app and deliver web updates over the air, so the app and the door screen still open when the venue has no signal (section 6).
- **Updates stay easy:** website changes reach the app without store review: on the next launch in the live-site scaffold, or through an over-the-air update downloaded in the background in the bundled app. Only native pieces (push, Tap to Pay, icon and splash, permissions, new plugins) need a new build uploaded to Apple and Google.
- **Tap to Pay:** use **Stripe Terminal Tap to Pay on iPhone and Tap to Pay on Android**, through the maintained Capacitor plugin [@capacitor-community/stripe-terminal](https://github.com/capacitor-community/stripe) (v9 supports Capacitor 9 and Tap to Pay on both platforms). The site already runs ticketing, door charges and walk-up pay on Stripe, so door payments stay in one Stripe account, one dashboard and one set of records. Keep the Bluetooth Clover reader as it is used today (with Clover's own app) as a backup; do not integrate the Clover SDK for now.
- **Push notifications:** the Capacitor Push Notifications plugin gives an APNs token on iPhone and an FCM token on Android. Tokens are saved in a new device_tokens table (proposed SQL in [supabase/deploy/native-app/](../supabase/deploy/native-app/README.md), **not applied**). Sending happens server-side from a Supabase edge function, next to the existing follow-alerts sender.
- **Accounts:** Thinman confirmed he has an LLC, so use **organization accounts under that LLC for both Apple and Google**. Apple only lets the Account Holder of an organization account request the Tap to Pay on iPhone entitlement. Both stores need the LLC's free D-U-N-S number.

## 2. Recommended approach: Capacitor shell

### Options considered

| Option | What it is | Verdict |
| --- | --- | --- |
| Capacitor shell loading the live site (server.url) | Native iOS/Android project with a WebView pointed at https://highenergy.app, plus native plugins | Current scaffold; use for development only. |
| Capacitor with bundled web assets | The Vite build (dist/) is copied into the app | **Recommended for release**, with over-the-air updates. Opens offline and starts faster; web changes reach users without a store update. |
| React Native or fully native rewrite | Rebuild the UI natively | Not worth it: months of work and two UIs to maintain. |
| PWA only (already shipped) | Add to Home Screen | Already works, and web push works on iPhone only from the Home Screen app. But a PWA cannot use Tap to Pay (it needs native NFC APIs) and is not listed in the stores. |

### Live site vs bundled

- The scaffold sets server.url to https://highenergy.app in [native/capacitor.config.json](../native/capacitor.config.json). Capacitor's own docs say server.url is meant for live reload during development and is "not intended for use in production" ([config docs](https://capacitorjs.com/docs/config)). Many teams still ship it, but the trade-offs are real: the app needs a connection on every launch, starts slower, and shows nothing if the site is down. The scaffold includes www/offline.html (server.errorPath) so an offline launch shows a "You're offline / Try again" screen instead of a blank page.
- **Bundled plus live updates** is the more robust production setup: the web build ships inside the app, and later web changes are pushed over the air to the installed app without store review, stored locally, and still work offline ([comparison](https://capawesome.io/blog/the-right-way-to-update-your-capacitor-app-remotely/)). It keeps "changes are easy" while removing the offline problem.
- **Plan:** keep using the live-site scaffold for development. Before store submission, remove server.url, serve the Vite build from the app, and add over-the-air updates (section 6). Either way the web code is the same site.

### Apple guideline 4.2 (minimum functionality) risk

App Store Review Guideline [4.2](https://developer.apple.com/app-store/review/guidelines/) says an app "should include features, content, and UI that elevate it beyond a repackaged website." A WebView that only shows the site is the classic rejection case.

How the native features address it:

- **Push notifications** for new events, reminders and recaps (native permission prompt, native delivery).
- **Tap to Pay** at the door: the phone becomes a card reader, which a website cannot do.
- **Native share sheet, camera QR scanning for door check-in, app icon, splash screen, and universal links** that open event links straight in the app.
- A proper offline screen, and no website-style browser chrome.

Also relevant: tickets are for real-world events consumed outside the app, so they are paid with Stripe, not Apple in-app purchase (see guidelines 3.1.3(e) and 3.1.5(a)). Keep it that way.

Google Play is more relaxed about WebView apps, but its policies still expect a useful, stable app.

## 3. How updates work

| Change | How it reaches app users | Store review? |
| --- | --- | --- |
| Website change (UI, events, tickets, door screen, bug fixes) | Live-site shell: next app launch. Bundled plus live updates: background download, then next restart. | No |
| Native change (new plugin, permission text, icon, splash, push setup, Tap to Pay SDK) | New build uploaded to App Store Connect / Play Console | Yes (often about a day on Apple, hours to a few days on Google) |
| Yearly Apple/Google SDK minimums | New build | Yes |

Rule of thumb: keep logic in the web app and API; touch the native project only for device features.

### Things to handle in the shell (found in the current code)

- **Stripe Checkout redirects.** Ticket, reserve, pass and walk-up pay flows send the browser to Stripe's hosted page (for example window.location.assign(out.checkout_url) in src/components/tix/TierPickerSheet.jsx, ReserveSheet.jsx and src/pages/tix/EventPayPage.jsx). The scaffold's allowNavigation lists only highenergy.app and www.highenergy.app, so Capacitor opens other hosts in the system browser. Paying outside the app and returning to it needs testing on real phones; the likely fix is allowing checkout.stripe.com inside the WebView, or returning through a universal link / app link.
- **Social sign-in.** src/lib/auth.jsx uses supabase.auth.signInWithOAuth. Google blocks OAuth inside embedded WebViews, so Google/Apple/Facebook sign-in in the app should open in the system browser (@capacitor/browser, already in the scaffold) and return through a deep link, or the app can lean on email and phone sign-in.
- **Web push vs native push.** The site already has web push for follow alerts (src/lib/pushSupport.js, public/push-sw.js, public.push_subscriptions). Inside the native shell, the "phone alerts" switch should register for native push instead.
- **Camera / QR.** The door scanner (src/components/RsvpScanner.jsx) uses the browser camera. The app must declare camera use (iOS NSCameraUsageDescription, Android CAMERA permission).
- **Service worker.** The PWA service worker also runs inside the WebView; check that it never serves a stale shell inside the app.

## 4. Tap to Pay

### Stripe Terminal Tap to Pay (recommended)

- Stripe supports Tap to Pay on iPhone and Tap to Pay on Android in its Terminal SDKs ([Stripe Tap to Pay docs](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay)). Both accept contactless Visa, Mastercard, American Express and Discover cards and NFC wallets (Apple Pay, Google Pay), and PIN entry is supported. The US is supported on both.
- **iPhone requirements:** iPhone XS or later with a passcode, running a recent iOS version; PIN entry needs iOS 16.4 or later. Not on beta iOS. The app needs Apple's entitlement (below).
- **Android requirements:** Android 13 or later, NFC, Google Mobile Services and the Play Store, not rooted, bootloader locked, a security update from the past 12 months, Developer options off, hardware-backed keystore. Emulators are not supported. Stripe lists supported phones (Pixel, Samsung Galaxy, Motorola and others) on the Android version of the same page.
- **Capacitor:** [@capacitor-community/stripe-terminal](https://github.com/capacitor-community/stripe) v9.0.4 (published Dec 2026, requires Capacitor 9) wraps the Stripe Terminal SDK and documents Tap to Pay on Android and iOS (TerminalConnectTypes.TapToPay; isTapToPayAccountLinked on iOS). Flow: the backend creates a connection token and a card_present PaymentIntent; the app discovers and connects the Tap to Pay reader, collects and confirms. Secret keys stay on the server. iOS needs NSLocationWhenInUseUsageDescription; Android needs location permission, and Stripe also lists MODIFY_AUDIO_SETTINGS.
- **Server side for High Energy:** add Terminal endpoints next to the existing door charges (api/_lib/doorCharges.js): a connection-token endpoint, an endpoint that creates a card_present PaymentIntent for a door charge amount tied to the event, and webhook handling that marks the door charge paid and admits the guests, reusing the door permission checks (requireDoor, allow_collect). A Stripe Terminal Location must exist in the Stripe Dashboard.
- **Fees (US):** Stripe Terminal is 2.7% + 5¢ per successful card transaction, **plus 10¢ per authorization for Tap to Pay**, plus 1.5% for international cards ([Stripe Terminal pricing](https://stripe.com/us/terminal)). No reader hardware to buy.

### Apple Tap to Pay on iPhone entitlement

From [Apple: Setting up Tap to Pay on iPhone](https://developer.apple.com/documentation/proximityreader/setting-up-the-entitlement-for-tap-to-pay-on-iphone):

1. Request the entitlement with Apple's request form. Apple: "you need to have an organization-level Apple Developer account and be logged in as the Account Holder." Individual accounts cannot request it ([overview of the two stages](https://docs.whop.com/tap-to-pay/entitlement)).
2. Apple grants a **development** entitlement first, for building and testing on your own devices.
3. Enable "Tap to Pay on iPhone" on the App ID (Certificates, IDs & Profiles, Identifiers, Additional Capabilities), regenerate provisioning profiles, and add com.apple.developer.proximity-reader.payment.acceptance = true to the app's entitlements file.
4. After internal testing, **reply to Apple's original email** to request the **distribution** entitlement needed for TestFlight and the App Store ([Apple DTS note](https://developer.apple.com/forums/thread/794192)). Apple reviews the app against its Tap to Pay requirements; allow one to two weeks, possibly with feedback rounds.
5. Stripe also asks apps to follow Apple's Tap to Pay design and marketing guidelines.

### Clover (the Bluetooth reader already owned)

- The Clover Go SDK lets native iOS and Android apps talk to Clover Go Bluetooth readers, but it ships no pre-built UI, and Clover states it is **not compatible with responsive web apps running on mobile devices** ([Clover Go SDK](https://docs.clover.com/dev/docs/clover-go-sdk)). Using it means a native integration, a Clover developer account and OAuth, and payments settling in the Clover merchant account instead of Stripe.
- **Verdict:** keep the Clover reader as a separate backup at the door, used as it is today. Integrating it would split door payments and reporting across two processors.

### Recommendation

Stripe Terminal Tap to Pay on both platforms. The site's ticketing, door charges and walk-up pay already run on Stripe, so there is one dashboard and one payout stream; a maintained Capacitor plugin exists; and no extra hardware is needed. The gating item is Apple's organization requirement for the entitlement, so settle the Apple enrollment type first.

## 5. Push notifications

### Pieces

- **App:** [@capacitor/push-notifications](https://capacitorjs.com/docs/apis/push-notifications) (already in the scaffold). Ask permission at a sensible moment (after sign-in, or when the user turns on alerts, not on first launch), call register(), receive the token in the registration event, and send it to the backend with the platform and app version. Handle pushNotificationActionPerformed to open the event, recap or door page named in the notification.
- **iPhone:** APNs. In the Apple Developer account, enable Push Notifications on the App ID and create an APNs authentication key (.p8). Simplest route: upload that key to Firebase and send everything through FCM HTTP v1, which delivers to both Android and iOS.
- **Android:** Firebase Cloud Messaging. Needs a Firebase project and google-services.json in native/android/app/ (added once the project exists). Android 13 and later require the runtime notification permission.
- **Database (proposed, not applied):** public.device_tokens plus register_device_token / unregister_device_token functions, in [supabase/deploy/native-app/device_tokens.sql](../supabase/deploy/native-app/device_tokens.sql). Per-type opt-ins can extend the existing notification_settings table.
- **Sending:** a Supabase edge function, like supabase/functions/follow-alerts, reads queued deliveries and calls FCM HTTP v1 with a Firebase service account kept as a function secret. The database decides who gets what, as follow alerts already do. Tokens that FCM reports as unregistered are removed. (A Vercel API route could send too; the edge function keeps it beside the existing sender.)

### Which notifications make sense

| Notification | Who gets it | Trigger | Notes |
| --- | --- | --- | --- |
| New event from a DJ, venue or promoter you follow | Followers | Existing follow alerts (built for web push and email) | Add native tokens as another delivery channel. |
| New events in your city | Users who picked a city and opted in | Event becomes publicly visible | Send as a digest (for example weekly) to avoid spam; use the site's city grouping (Toledo, Windsor and Leamington with Detroit; Laurel with Baltimore). |
| RSVP / ticket reminder | People who RSVP'd or hold tickets | Day before, and a few hours before start | Use the event's time zone. |
| Ticket or reservation confirmed | Buyer | Payment webhook or reservation | Links to the ticket. |
| Recap posted | Attendees and followers of the event's DJs or venue | Recap media approved | "See the recap from ..." after the event; encourages uploads. |
| Door staff | Door staff for an event | Added as door staff, event day start | Only people with door access to that event. |
| Host / admin | Event owner | Sales milestones, items waiting for review | Low volume. |

Every notification type needs an in-app switch to turn it off; quiet hours are worth adding.

## 6. Fallbacks and redundancy

**How the app wrapper helps.** A native shell can start from files stored on the phone, scan tickets into encrypted local storage, and use Bluetooth card readers through native payment SDKs. Switching to the wrapper does not by itself create any internet connection: if the phone has no signal at all, only data or actions saved on that phone can be used until it reconnects. The current scaffold still loads the live site, so most of the items below are proposed work.

### 6.1 App availability

| Option | If the site or venue signal is down | Web updates |
| --- | --- | --- |
| Live-URL shell (current scaffold) | An already open page keeps running if its data is cached. A fresh launch shows only the offline page. That page on Android cannot use Capacitor plugins ([Capacitor config](https://capacitorjs.com/docs/config)). | Immediate on next launch |
| Bundled web assets + over-the-air updates | The app opens from its own files and shows cached events, tickets and the door screen. New data, sign-in and online payments still need the backend. | Downloaded in the background; applied on next safe restart |

Over-the-air options:
- **Capgo:** hosted updater with channels and automatic reverts. Solo is $14/month for 2,000 monthly active users, or prepaid credits are available; there is no permanent free plan ([pricing](https://capgo.app/pricing/)). Its plugin can also use a [self-hosted update server](https://capgo.app/docs/plugins/updater/self-hosted/getting-started/), but several hosted features then have to be built ourselves.
- **Capawesome Live Updates:** can download bundles from any URL, supports signing, and rolls back if a new bundle fails to start ([docs](https://capawesome.io/docs/sdks/capacitor/live-update/)).
- **Ionic Appflow Live Updates:** Ionic's own service, with separate channels for native versions ([docs](https://ionic.io/docs/appflow/tutorial/live_updates)).

**Recommendation:** switch to **bundled web assets plus signed over-the-air updates before the first store release**. Try Capawesome or Capgo against Capacitor 9 first. Prefer a hosted updater if it saves maintenance; a self-hosted channel on Cloudflare R2 avoids a subscription and also works when Vercel is down. Capacitor itself marks server.url as not intended for production.

- Publish the same tested Vite build to the website and the update channel. Roll out to a test channel first, keep the previous bundle, and revert automatically if the new one fails to start. Add a minimum supported app version for cases where a store update is required.
- Never apply an update during an active payment or check-in. Apply after queues are saved, and preserve queued data across updates. Freeze updates on door phones on event night until the event closes.
- Over-the-air updates should only update the existing web features. Don't use them to change the app's purpose or bypass review ([Apple 2.5.2](https://developer.apple.com/app-store/review/guidelines/)).
- **Migration work:** a bundled app runs on its own local origin. Relative /api calls must point to https://highenergy.app; API CORS must allow the app origin; and door-staff session cookies, storage and redirects must be tested from that origin ([door links](../api/_lib/doorLinks.js)). Avoid having the PWA service worker and the updater fight over which bundle loads.

### 6.2 Offline door mode

**What exists today.** The door screen (/door/:eventId) already caches the full guest list in IndexedDB after each unfiltered load. Offline, staff can search by name and manually admit paid, free or comp guests; those admissions are queued with idempotency keys and retried when online. Network errors and server errors are retried; refused admissions are shown to staff ([DoorGuests.jsx](../src/components/tix/DoorGuests.jsx), [ticketEngine.js](../src/lib/ticketEngine.js)). QR scanning itself still needs a connection ([API contract](ticketing/API_CONTRACT.md)). Collecting payment in person also requires being online. Door-link staff phones receive a reduced list and wipe their cache when access is removed ([doorLinks.js](../api/_lib/doorLinks.js)).

**Extend it as follows:**
1. **Prepare before doors.** Add a "Prepare this phone" step to the door screen that downloads the event's guest list, tickets, RSVPs and passes, and shows the download time and a ready indicator. Refresh every minute or so while online and when the app returns to the foreground. Include only what that staff member may see: display name, ticket or pass type, party size, entry and payment status, and pass validity/re-entry rules. Keep the stricter privacy rules for door-link staff.
2. **Storage.** Use encrypted native SQLite, with the key in the iOS Keychain or Android Keystore ([Capacitor SQLite encryption](https://github.com/capacitor-community/sqlite/blob/master/docs/DatabaseEncryption.md)). Show saved data as offline and how old it is. Delete the event data after the event once synced.
3. **Offline QR check-in.** Tickets currently use a code that rotates every 30 seconds and is verified on the server with a per-seat secret HMAC ([ticketCode.js](../api/_lib/ticketCode.js)). Do not copy those secrets to every staff phone. Add a compact offline-verifiable credential signed by the server (for example Ed25519), covering event, seat or pass, and expiry. Door phones store only the public verification key and the cached list of valid, refunded and used credentials. Keep the existing online QR flow. Test that issued tickets remain usable during the transition; older tickets can still be admitted by name offline. A pass is valid only if its cached validity and use rules allow it.
4. **Queue.** Give every scan a unique scan id and save the event, ticket, staff member, device, scan time (corrected using the last known server time offset) and action. Write the scan and the local admission together so a crash can't save one without the other. Mark local admissions "checked in offline, waiting to sync".
5. **Sync and conflicts.** Upload in batches when any request succeeds again, not only when the phone reports a network change. The server processes each scan id once.
   - First valid admission recorded by the server wins for a single-entry ticket. A second offline admission of the same ticket from another device is kept in the audit log and flagged as a duplicate for the host.
   - If the ticket was refunded, transferred or cancelled after the phone downloaded its list, keep the offline admission in the log, flag a conflict, and don't silently undo the refund or transfer.
   - Respect group tickets (count each admitted person) and permitted re-entry.
   - Never discard an unsynced item silently. Show rejected items to the host.
6. **Multiple staff devices.** Every download includes admissions synced by other devices. While all phones are offline they cannot know about each other's scans, so duplicates can only be detected later. Assign separate doors or sections if a duplicate is a concern. Later, phones on the same local Wi-Fi could exchange scans, but don't depend on venue Wi-Fi.
7. **Last resort.** Bring a charged second phone on a different carrier, and print the guest list shortly before doors open. For a device whose access was revoked while offline, the phone must stop showing cached data when its offline access expires, even if it hasn't reached the server yet.

### 6.3 Payments when the internet is down

| Method | Works with no internet? | Details |
| --- | --- | --- |
| **Stripe Tap to Pay on iPhone** | **Normally no** | Stripe lists Tap to Pay on iPhone offline mode as a **private preview in the United States**, requiring a request to Stripe. The preview supports only Visa, Mastercard, Discover and American Express contactless cards. Don't plan around it. |
| **Stripe Tap to Pay on Android** | **No** | Stripe: "Tap to Pay on Android doesn't support offline mode." Stripe's Android Tap to Pay requirements also include a stable internet connection ([Android requirements](https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay?platform=android)). |
| **Stripe Bluetooth readers** | **Yes, store-and-forward** | BBPOS Chipper 2X BT, Stripe Reader M2 and BBPOS WisePad 3, through the iOS, Android or React Native SDKs. |
| **Stripe smart readers** | **Yes, store-and-forward** | Stripe Reader T600, S700/S710, BBPOS WisePOS E, Verifone V660p, UX700, P630 and M425. The S710 also has its own cellular connection ([offline overview](https://docs.stripe.com/terminal/features/operate-offline/overview), [S700/S710](https://docs.stripe.com/terminal/readers/stripe-reader-s700)). |
| **Clover Bluetooth reader** | **No through the Clover Go SDK** | Clover says the Go SDK needs an active network connection and does not support offline payments or store-and-forward ([Clover Go offline payments](https://docs.clover.com/dev/docs/clover-go-offline-payments)). Clover's general [offline payments help](https://www.clover.com/help/accept-offline-payments) describes an optional setting for a "Clover device": up to 7 days, with per-payment and total limits, and the merchant bears declines. It doesn't say whether that applies to the Clover Go Bluetooth reader, so ask Clover about Thinman's model before relying on it. |
| **Walk-up pay QR (/e/:eventId/pay) and door-charge QR** | **No** | The guest's phone can pay over its own mobile data even if the door phone has no signal, but only if highenergy.app, Vercel, Supabase and Stripe are reachable. A new door-charge QR is created by the server. A printed, pre-made QR for the event's walk-up page can still be scanned by the guest; staff need some way to confirm payment. |
| **Cash logging** | **Yes** | The door screen already has "Collected in person" for managers, but it currently requires a connection ([ticketEngine.js](../src/lib/ticketEngine.js)). Add an offline cash log. |

**Stripe offline details** ([collect offline payments](https://docs.stripe.com/terminal/features/operate-offline/collect-card-payments)):
- Offline mode must be enabled in advance for the Terminal location, and the reader should be connected while online before the outage so the SDK has the stored location settings.
- The card is authorized only after the payment is forwarded. **The merchant bears declines and tampering losses.** Stripe says funds can't be recovered if the reader can't forward the payment or the issuer declines it.
- Stripe enforces a maximum of **$10,000 per offline transaction**. Our app can set much lower per-payment and total limits; suggested starting limits are $50 per payment and $300 per phone per event, for Thinman to approve.
- Swiped magnetic-stripe cards aren't allowed offline. An offline payment can't be cancelled or refunded until it has been forwarded.
- If a connection drops during confirmation and the result is unknown, don't start a second charge or immediately take cash for the same sale. Check the original payment first, because Stripe may have completed it. This avoids double charging.
- Mark the entry as "offline card payment pending" and reconcile it by a custom id when Stripe reports success or failure. Keep the phone charged and signed in until pending payments are forwarded.
- **Capacitor caveat:** Stripe lists offline support for its native iOS, Android and React Native SDKs. In the published @capacitor-community/stripe-terminal 9.0.4 package, no offline store-and-forward API was found. Offline Stripe payments would likely need a small custom native plugin; confirm this during implementation.

**Ranked fallback order at the door** (taking into account whether any connection exists):
1. **Stripe Tap to Pay, online.** Default for walk-ups.
2. **Restore a connection:** switch from venue Wi-Fi to mobile data, or use another phone's hotspot, preferably on a different carrier. Then retry Stripe Tap to Pay.
3. **Walk-up QR on the guest's phone**, if the guest has service and the High Energy backend is up. Use a printed event QR if the staff phone can't create one.
4. **Clover Bluetooth reader with Clover's own app**, if that phone has internet but Stripe or the High Energy backend is failing. Log the Clover receipt number on the door phone so the guest is recorded as paid.
5. **Stripe offline mode with a Bluetooth reader**, if one was bought and prepared in advance. Use only small charges within the approved limits, and label them pending.
6. **Cash.** Take cash earlier whenever the guest offers it: unlike stored offline card payments, cash can't be declined later. Queue a cash entry with amount, number of people, event, staff member, device and time, and sync it once. At close, reconcile cash totals per staff member.

If nothing else works, the host decides whether to admit the guest and record it. Keep a paper tally sheet at every door as the final backup.

### 6.4 Backend redundancy

| Failure | Effect | Response |
| --- | --- | --- |
| **Vercel down** | The website and /api (tickets, door API, payments webhooks, etc.) are unavailable. A bundled app still opens. | Show cached data and use offline door mode. For a bad deploy rather than a Vercel outage, use [Vercel Instant Rollback](https://vercel.com/docs/instant-rollback). A full standby backend isn't worth building yet. |
| **Supabase down** | Sign-in, events, tickets and notifications fail, even if the website loads. | Same offline door mode. Pause new purchases and show a clear message. Keep queued check-ins. |
| **Stripe webhooks missed** | A guest may have paid without a ticket appearing yet. | Stripe retries live webhook delivery for up to three days ([Stripe webhooks](https://docs.stripe.com/webhooks)). Process each event idempotently, and after an outage reconcile recent Stripe payments against tickets. |

- **Monitoring:** use an external uptime monitor, independent of Vercel and Supabase, checked every few minutes with more frequent checks on event nights. Check the homepage, a small read-only health endpoint that confirms Vercel can reach Supabase, and one public R2 image. Alert Thinman by email and, for outages during events, SMS. Subscribe to [Vercel Status](https://www.vercel-status.com/), [Supabase Status](https://status.supabase.com/), [Stripe Status](https://status.stripe.com/) and [Cloudflare Status](https://www.cloudflarestatus.com/). The current sweep health check runs from Vercel and only covers event gathering.
- **Backups, current state:** a read-only check on Jan 2, 2027 showed the production project healthy and its Supabase organization on the **Free plan**. I could not read the actual backup or PITR list with the available connector. Supabase documents automatic daily backups for Pro (7 days), Team (14 days) and Enterprise (up to 30 days); Free projects should make their own regular exports ([Supabase backups](https://supabase.com/docs/guides/platform/backups)). Internal database archiving activity does not establish that a restorable backup is available.
- **Backup recommendation:** upgrade Supabase to Pro before the app launches, and take an encrypted manual export now. Consider PITR (7 days, about $100/month) once ticket and payment volume justifies losing less than a day of data. Keep an occasional encrypted copy outside Supabase, and test restoring into a separate project. Database backups don't include stored file contents. Take a fresh backup before risky migrations. Changing plans or costs needs Thinman's approval.
- **R2 media:** flyers and recaps can be served from Cloudflare R2 or Supabase Storage. If media fails, show placeholder artwork; the door screen shouldn't need images. Keep recap uploads in a retry queue until they upload. Supabase database backups won't restore R2 files, so copy irreplaceable media to a separate backup. [R2 bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/) can protect backup copies from deletion or overwrite; account for the existing storage sweep and user deletion requests before locking live media.
- **DNS:** public DNS shows highenergy.app using **name.com** nameservers, and the site responds from Vercel. Using R2 does not mean Cloudflare runs the domain's DNS. Turn on two-factor authentication, registrar lock and auto-renewal for the domain, and save a copy of all DNS records, including email records. Moving DNS to Cloudflare is optional; if done, keep the website records DNS-only, as [Vercel recommends](https://vercel.com/kb/guide/can-i-use-a-proxy-on-top-of-my-vercel-deployment). A static status notice hosted elsewhere could tell users about an outage.
- **Event-night routine:** a few hours before doors, check status pages, charge phones and readers, prepare every door phone, connect any offline card reader while online, and print a guest list and the walk-up pay QR. Avoid deploying risky changes on event nights. After the event, confirm all check-ins, cash entries and offline payments have synced before signing devices out.

### 6.5 Notification fallbacks

- Keep every notification in the existing in-app notifications list, so nothing is lost if delivery fails.
- **Transactional messages** (ticket purchase, reservation confirmation, event cancellation or change): continue sending email through Resend regardless of push. Don't rely on push alone for these.
- **Reminders and important alerts:** try push first. If there is no registered device, the user denied permission, or the push fails, send an email. Retry temporary push errors with backoff; remove tokens that FCM reports as UNREGISTERED ([FCM errors](https://firebase.google.com/docs/cloud-messaging/error-codes)). FCM accepting a message doesn't prove the person saw it, so use the age and importance of the message to decide whether a second channel is needed.
- **SMS:** use the existing Twilio integration ([ticketSms.js](../api/_lib/ticketSms.js)) only for urgent messages, such as an event cancellation, a same-night door staff alert, or a ticket when the user has no email. Require opt-in and rate-limit messages.
- **Promotional messages** (new events, city digests, recaps): don't automatically send a second message when push fails. Follow the user's existing email and notification preferences and unsubscribe settings.
- Deduplicate by user, notification and channel, and record delivery results. If the whole backend is down, queue messages and send them after recovery; drop reminders whose event has already ended.

## 7. Owner checklist

Use the LLC for both stores: Apple and Google **organization** accounts.

**Before enrolling**

- [ ] 1. Look up the LLC's **D-U-N-S number**, or request one free directly from Dun & Bradstreet. Match the legal name and address to the LLC's records; Apple does not accept DBAs or trade names. Allow up to 5 business days, plus up to 2 business days for Apple to receive the record ([Apple D-U-N-S](https://developer.apple.com/support/D-U-N-S)). Google notes that getting a new number can take up to 30 days ([Google](https://support.google.com/googleplay/android-developer/answer/13628312)). The same number can be used for both stores.
- [ ] 2. Set up a work email on the organization's domain (highenergy.app); Apple requires one associated with the organization. Keep https://highenergy.app publicly available as the organization's website.

**Apple**

- [ ] 3. Enroll the **LLC as an organization** in the Apple Developer Program: **$99 per membership year**. Use an Apple Account with two-factor authentication and Thinman's legal name. As the LLC's owner he becomes the Account Holder. The LLC's legal name appears as the seller ([Apple enrollment](https://developer.apple.com/programs/enroll/)).
- [ ] 4. Confirm the bundle id (**suggested app.highenergy**, the placeholder in the scaffold) before the first upload; it cannot change afterwards. Register it as an explicit App ID and enable Push Notifications.
- [ ] 5. As **Account Holder**, request the **Tap to Pay on iPhone development entitlement**, naming Stripe as the payment provider. After testing, reply to Apple's original email to request the distribution entitlement for TestFlight and the App Store.
- [ ] 6. Create an APNs authentication key (.p8) and upload it to Firebase. Keep the key private.

**Google**

- [ ] 7. Create a **Google Play Console organization account** for the same LLC: **US$25 one-time**. Link a payments profile with the LLC's D-U-N-S number, and verify the organization and contact details. Google publishes the organization's details on Google Play ([Google account requirements](https://support.google.com/googleplay/android-developer/answer/13628312)). The mandatory 12-tester, 14-day closed test applies to new personal accounts, not organization accounts ([Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)). Still run an internal test before release.

**Firebase and builds**

- [ ] 8. Create a free Firebase project under an account controlled by the business. Add an Android app and an iOS app with id app.highenergy, and download google-services.json and GoogleService-Info.plist. Create a service account key for server sending and keep it secret.
- [ ] 9. Add any other team members by invitation to the two store accounts, rather than sharing passwords.
- [ ] 10. Arrange a Mac with Xcode, or a cloud Mac build service, for iOS builds and signing. Android builds need a JDK and the Android SDK.

**Decisions and approvals for Thinman**

- [ ] 11. Approve the move from the live-site scaffold to **bundled web assets plus over-the-air updates**, and whether to host those updates ourselves on R2 or use a paid service.
- [ ] 12. Decide whether to buy a Stripe Bluetooth reader (Stripe Reader M2, listed at $59) for offline card payments, and approve limits for offline charges.
- [ ] 13. Tell us the exact Clover reader model, and check with Clover whether its own app can store payments offline on that reader.
- [ ] 14. Decide whether to upgrade Supabase from Free to Pro before launch, for daily backups. PITR is an optional extra add-on.
- [ ] 15. OK to apply the device_tokens SQL, and later the offline check-in SQL, to prod when that work starts.

## 8. Phased timeline (estimate)

| Phase | Work | Depends on | Rough time |
| --- | --- | --- | --- |
| 0. Accounts | D-U-N-S lookup for the LLC, Apple and Google organization accounts, Firebase | Owner | 1 day to 2 weeks (D-U-N-S and verification) |
| 1. Shell on devices | Scaffold (done as a starter), bundled build and over-the-air updates, app icon and splash, fix Stripe Checkout return and social sign-in, offline screen, universal links | Nothing; can start now | About 1 to 2 weeks |
| 2. Store presence | TestFlight and Play internal testing builds; first review submission with push notifications so the app is more than a website | Phase 0 and 1 | 1 to 2 weeks |
| 3. Push notifications | device_tokens SQL (after owner OK), token registration in the app, sender function, notification types, fallback to email/SMS and settings | Firebase, Apple push key | 1 to 2 weeks |
| 3b. Offline door | Extend existing offline guest list to QR and passes, multi-device sync, cash log; monitoring and backups | Phase 1, owner OK for any SQL | About 1 to 2 weeks |
| 4. Tap to Pay | Apple development entitlement, Stripe Terminal plugin and endpoints, door screen "Tap to pay" button, testing on real phones, distribution entitlement | Organization Apple account, Stripe Terminal location | 2 to 4 weeks, including Apple's distribution review |
| 5. Release | Store listings, privacy details, review, launch | All above | About 1 week |

Phases 1 and 3 can run while accounts are being approved.

## 9. Costs

| Item | Cost |
| --- | --- |
| Apple Developer Program | $99 per year ([Apple](https://developer.apple.com/programs/enroll/)) |
| D-U-N-S number | Free in most places ([Apple](https://developer.apple.com/help/account/membership/program-enrollment)) |
| Google Play Console | US$25 one-time |
| Firebase Cloud Messaging | No charge for FCM |
| Stripe Terminal Tap to Pay | 2.7% + 5¢ per card transaction + 10¢ per Tap to Pay authorization ([Stripe](https://stripe.com/us/terminal)) |
| Mac for iOS builds | Only if no Mac is available: a cloud Mac build service, priced by the provider |
| Capacitor and plugins | Free, open source |
| Over-the-air updates | Optional paid service: Capgo Solo $14/month, or self-hosted on R2 ([Capgo pricing](https://capgo.app/pricing/)) |
| Stripe Reader M2 (optional offline card fallback) | $59 one-time ([Stripe](https://stripe.com/us/terminal)) |
| Supabase Pro and optional PITR | Paid upgrade; PITR about $100/month for 7 days ([Supabase backups](https://supabase.com/docs/guides/platform/backups), [pricing](https://supabase.com/pricing)) |
| Stripe and Clover offline transactions | Merchant bears the loss if a stored payment is later declined |

## 10. What is in this branch

- docs/native-app-plan.md: this plan.
- native/: Capacitor 9 shell with appId app.highenergy, appName "High Energy", loading https://highenergy.app, with generated android/ and ios/ projects, an offline page, and the App, Browser, Network, Splash Screen, Status Bar and Push Notifications plugins. See [native/README.md](../native/README.md).
- supabase/deploy/native-app/: proposed device_tokens SQL, **not applied**.

The web app's package.json, Vite build and Vercel deploy are untouched: the native shell has its own package.json inside native/.

The scaffold still uses the live-site configuration; the bundled build and offline features in section 6 are not implemented on this branch.

## Sources

- Capacitor config (server.url note): https://capacitorjs.com/docs/config
- Capacitor Push Notifications: https://capacitorjs.com/docs/apis/push-notifications
- Live updates vs server.url: https://capawesome.io/blog/the-right-way-to-update-your-capacitor-app-remotely/
- App Store Review Guidelines (4.2): https://developer.apple.com/app-store/review/guidelines/
- Stripe Tap to Pay: https://docs.stripe.com/terminal/payments/setup-reader/tap-to-pay
- Stripe Terminal pricing: https://stripe.com/us/terminal
- Capacitor Stripe Terminal plugin: https://github.com/capacitor-community/stripe
- Apple Tap to Pay entitlement setup: https://developer.apple.com/documentation/proximityreader/setting-up-the-entitlement-for-tap-to-pay-on-iphone
- Apple DTS on distribution entitlement: https://developer.apple.com/forums/thread/794192
- Entitlement stages overview: https://docs.whop.com/tap-to-pay/entitlement
- Apple enrollment: https://developer.apple.com/programs/enroll/
- Apple D-U-N-S: https://developer.apple.com/support/D-U-N-S
- Google Play testing requirement for personal accounts: https://support.google.com/googleplay/android-developer/answer/14151465
- Clover Go SDK: https://docs.clover.com/dev/docs/clover-go-sdk
- Stripe offline payments: https://docs.stripe.com/terminal/features/operate-offline/overview
- Stripe collecting offline payments: https://docs.stripe.com/terminal/features/operate-offline/collect-card-payments
- Clover Go offline payments: https://docs.clover.com/dev/docs/clover-go-offline-payments
- Clover offline payments help: https://www.clover.com/help/accept-offline-payments
- Google Play organization account requirements: https://support.google.com/googleplay/android-developer/answer/13628312
- Capgo pricing: https://capgo.app/pricing/
- Capawesome Live Updates: https://capawesome.io/docs/sdks/capacitor/live-update/
- Ionic Appflow Live Updates: https://ionic.io/docs/appflow/tutorial/live_updates
- Supabase backups: https://supabase.com/docs/guides/platform/backups
