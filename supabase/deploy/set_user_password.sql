-- Give an existing account a password without sending email.
-- Paste this in the Supabase SQL editor. Type the password only there — never in chat or in this file.
-- Replace the two placeholders, then Run.
-- Expected: UPDATE 1
--
-- This writes a bcrypt hash ($2a$ / $2b$) in auth.users.encrypted_password, which GoTrue accepts,
-- and confirms the email if it wasn't already, so sign-in works immediately.

update auth.users
set
  encrypted_password = extensions.crypt('<their password>', extensions.gen_salt('bf')),
  email_confirmed_at = coalesce(email_confirmed_at, now()),
  updated_at = now()
where lower(email) = lower('<their email>');
