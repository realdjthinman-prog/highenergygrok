# High Energy native shell (Capacitor) — starter scaffold

Starter only: not built for release, not signed, not submitted to any store. Plan: [docs/native-app-plan.md](../docs/native-app-plan.md).

This folder is separate from the website. It has its own package.json, so the site's dependencies, Vite build and Vercel deploy do not change.

## What is here

- capacitor.config.json: appId app.highenergy (placeholder; confirm before the first store upload), appName "High Energy", server.url https://highenergy.app so the app shows the live site, allowNavigation limited to highenergy.app, and offline.html as the error page.
- www/: placeholder index.html and the offline page. With server.url set, the app loads the live site instead of index.html.
- android/: Android project generated with npx cap add android on Linux.
- ios/: iOS project generated with npx cap add ios on Linux (project files only; building and signing need a Mac with Xcode).
- Plugins: @capacitor/app, browser, network, splash-screen, status-bar, push-notifications (Capacitor 9).

## Commands

    cd native
    npm install
    npx cap sync          # copy config, web assets and plugins into android/ and ios/
    npx cap open android  # Android Studio
    npx cap open ios      # Xcode on a Mac

## Not done yet (later phases)

- App icon and splash from the High Energy logo (the generated projects still have Capacitor defaults).
- Testing Stripe Checkout return and Google/Apple/Facebook sign-in inside the shell.
- Push setup: google-services.json (Android) and the APNs key / Push capability (iOS), plus registering the device token with the backend.
- Tap to Pay: @capacitor-community/stripe-terminal, Apple entitlement, location usage descriptions.
- Universal links / app links for highenergy.app URLs.
- Camera permission text for the door QR scanner.

Never commit signing keys, keystores, google-services.json service accounts or .p8 keys.
