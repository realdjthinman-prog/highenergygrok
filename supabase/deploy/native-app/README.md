# Native app push tokens (proposed)

device_tokens.sql is a **proposal and has not been applied** to any database. Apply it to prod (amcigukirevotwxzjlxq) only after the owner says OK.

It adds public.device_tokens (one row per app install: platform, token, user, city) and two functions the app calls: register_device_token and unregister_device_token. It does not change existing tables. The sender (a Supabase edge function using FCM HTTP v1) is not built yet. Plan: docs/native-app-plan.md, section 5.
