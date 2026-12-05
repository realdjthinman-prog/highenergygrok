-- Fingerprint key: made by the database itself (two random UUIDs = 64 hex characters), so nobody has to make one by hand.
-- Kept if one already exists (safe to re-run; it never changes a key you already copied to Vercel).
-- Copy the value shown in the final result into Vercel as FINGERPRINT_HMAC_KEY (Production and Preview).
-- Needs he_private.settings from 20261209010000_flyer_fingerprints.sql.
insert into he_private.settings(key, value)
values ('fingerprint_hmac_key', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;
