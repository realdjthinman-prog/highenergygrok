# High Energy native app plan (iOS + Android)

Status: proposal plus a starter scaffold on branch app/capacitor-shell. Nothing here is merged, submitted to a store, or applied to the database.
Written Jan 2, 2027. Prices and requirements were checked against the linked pages on that date; re-check before relying on them.

## 1. Summary

- **Approach:** a [Capacitor](https://capacitorjs.com/docs) shell (Capacitor 9) whose WebView loads the live site at https://highenergy.app. The starter scaffold is in [native/](../native/README.md).
- **Updates stay easy:** anything changed on the website (pages, events, tickets, door screen, styling) shows up in the app on the next launch, with no store review. Only native pieces (push, Tap to Pay, icon and splash, permissions, new plugins) need a new build uploaded to Apple and Google.
- **Tap to Pay:** use **Stripe Terminal Tap to Pay on iPhone and Tap to Pay on Android**, through the maintained Capacitor plugin [@capacitor-community/stripe-terminal](https://github.com/capacitor-community/stripe) (v9 supports Capacitor 9 and Tap to Pay on both platforms). The site already runs ticketing, door charges and walk-up pay on Stripe, so door payments stay in one Stripe account, one dashboard and one set of records. Keep the Bluetooth Clover reader as it is used today (with Clover's own app) as a backup; do not integrate the Clover SDK for now.
- **Push notifications:** the Capacitor Push Notifications plugin gives an APNs token on iPhone and an FCM token on Android. Tokens are saved in a new device_tokens table (proposed SQL in [supabase/deploy/native-app/](../supabase/deploy/native-app/README.md), **not applied**). Sending happens server-side from a Supabase edge function, next to the existing follow-alerts sender.
- **Biggest owner blocker:** Apple only lets the **Account Holder of an organization** Apple Developer account request the Tap to Pay on iPhone entitlement. Individual accounts cannot. Enrolling as an organization needs a legal entity (LLC or corporation, not a DBA or sole proprietorship) and a free D-U-N-S number.

## 2. Recommended approach: Capacitor shell

### Options considered

| Option | What it is | Verdict |
| --- | --- | --- |
| Capacitor shell loading the live site (server.url) | Native iOS/Android project with a WebView pointed at https://highenergy.app, plus native plugins | **Recommended to start.** Fastest path, one codebase, web changes are live instantly. |
| Capacitor with bundled web assets | The Vite build (dist/) is copied into the app | Good fallback. Works offline and starts faster, but web changes reach users only through a store update or a live-update (OTA) service. |
| React Native or fully native rewrite | Rebuild the UI natively | Not worth it: months of work and two UIs to maintain. |
| PWA only (already shipped) | Add to Home Screen | Already works, and web push works on iPhone only from the Home Screen app. But a PWA cannot use Tap to Pay (it needs native NFC APIs) and is not listed in the stores. |

### Live site vs bundled

- The scaffold sets server.url to https://highenergy.app in [native/capacitor.config.json](../native/capacitor.config.json). Capacitor's own docs say server.url is meant for live reload during development and is "not intended for use in production" ([config docs](https://capacitorjs.com/docs/config)). Many teams still ship it, but the trade-offs are real: the app needs a connection on every launch, starts slower, and shows nothing if the site is down. The scaffold includes www/offline.html (server.errorPath) so an offline launch shows a "You're offline / Try again" screen instead of a blank page.
- **Bundled plus live updates** is the more robust production setup: the web build ships inside the app, and later web changes are pushed over the air to the installed app without store review, stored locally, and still work offline ([comparison](https://capawesome.io/blog/the-right-way-to-update-your-capacitor-app-remotely/)). It keeps "changes are easy" while removing the offline problem.
- **Plan:** develop and test with the live-site shell (fastest feedback). Before store submission, decide: keep server.url if it behaves well on real phones, or point webDir at ../dist and add a live-update service. Either way the web code is the same site.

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

## 6. Owner checklist

**Apple**

1. Decide the enrollment type. **Organization is needed for Tap to Pay on iPhone.** Organization enrollment requires a legal entity (LLC or corporation; Apple does not accept DBAs, trade names or sole proprietorships), a D-U-N-S number, a work email on the organization's domain, and a working website associated with the organization ([Apple enrollment](https://developer.apple.com/programs/enroll/)). Individual enrollment uses your personal legal name and is quicker, but cannot get the Tap to Pay entitlement.
2. If enrolling as an organization without a D-U-N-S number: look it up or request one free from Dun & Bradstreet. Allow up to 5 business days, plus up to 2 business days for Apple to receive it ([Apple D-U-N-S](https://developer.apple.com/support/D-U-N-S)).
3. Enroll in the Apple Developer Program: **$99 per membership year**.
4. Confirm the bundle id (**suggested app.highenergy**, the placeholder in the scaffold) before the first upload; it cannot change afterwards.
5. Once enrolled as an organization, as Account Holder request the **Tap to Pay on iPhone development entitlement**; later reply to that email for the distribution entitlement.

**Google**

6. Create a Google Play Console developer account: **US$25 one-time**. Choose organization if there is a legal entity (organization accounts also need a D-U-N-S number). **Personal** accounts created after Nov 13, 2023 must run a closed test with **at least 12 testers opted in for 14 continuous days** before they can publish to production ([Play testing requirements](https://support.google.com/googleplay/android-developer/answer/14151465)), so start early or use an organization account.

**Firebase**

7. Create a free Firebase project, add an Android app and an iOS app with id app.highenergy, and download google-services.json and GoogleService-Info.plist. Create a service account key for server sending and keep it secret.

**Build machine**

8. iOS builds and signing need a Mac with Xcode, or a cloud Mac build service. Android builds need a JDK and the Android SDK (possible on Linux or in CI).

**Decisions for Thinman**

9. Apple individual vs organization (see above).
10. Live-site shell vs bundled plus live updates, before submission.
11. OK to apply the device_tokens SQL to prod when push work starts.

## 7. Phased timeline (estimate)

| Phase | Work | Depends on | Rough time |
| --- | --- | --- | --- |
| 0. Accounts | Apple enrollment (D-U-N-S first if organization), Play Console, Firebase | Owner | 1 day to 2 weeks (D-U-N-S and verification) |
| 1. Shell on devices | Scaffold (done as a starter), app icon and splash, test the live site in the shell, fix Stripe Checkout return and social sign-in, offline screen, universal links | Nothing; can start now | About 1 week |
| 2. Store presence | TestFlight and Play internal testing builds; first review submission with push notifications so the app is more than a website | Phase 0 and 1 | 1 to 2 weeks, plus Google's 14-day closed test for personal accounts |
| 3. Push notifications | device_tokens SQL (after owner OK), token registration in the app, sender function, notification types and settings | Firebase, Apple push key | 1 to 2 weeks |
| 4. Tap to Pay | Apple development entitlement, Stripe Terminal plugin and endpoints, door screen "Tap to pay" button, testing on real phones, distribution entitlement | Organization Apple account, Stripe Terminal location | 2 to 4 weeks, including Apple's distribution review |
| 5. Release | Store listings, privacy details, review, launch | All above | About 1 week |

Phases 1 and 3 can run while accounts are being approved.

## 8. Costs

| Item | Cost |
| --- | --- |
| Apple Developer Program | $99 per year ([Apple](https://developer.apple.com/programs/enroll/)) |
| D-U-N-S number | Free in most places ([Apple](https://developer.apple.com/help/account/membership/program-enrollment)) |
| Google Play Console | US$25 one-time |
| Firebase Cloud Messaging | No charge for FCM |
| Stripe Terminal Tap to Pay | 2.7% + 5¢ per card transaction + 10¢ per Tap to Pay authorization ([Stripe](https://stripe.com/us/terminal)) |
| Mac for iOS builds | Only if no Mac is available: a cloud Mac build service, priced by the provider |
| Capacitor and plugins | Free, open source |

## 9. What is in this branch

- docs/native-app-plan.md: this plan.
- native/: Capacitor 9 shell with appId app.highenergy, appName "High Energy", loading https://highenergy.app, with generated android/ and ios/ projects, an offline page, and the App, Browser, Network, Splash Screen, Status Bar and Push Notifications plugins. See [native/README.md](../native/README.md).
- supabase/deploy/native-app/: proposed device_tokens SQL, **not applied**.

The web app's package.json, Vite build and Vercel deploy are untouched: the native shell has its own package.json inside native/.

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
