-- STEP 2 (preview, changes nothing). Paste into the Supabase SQL editor and Run.
-- Shows which admin would take ownership of every event that has no owner yet, and how many events that is.
--
-- If app_admins has ONE row: leave the quotes empty ('').
-- If it has more than one row: the run stops and lists the admins; put the right admin's user id (or email) between the quotes.
select public.admin_claim_unowned_events('', false) as preview;
-- Expected (one admin): {"mode": "preview", "admins_total": 1, "admin_user_id": "<that admin's id>",
--   "unowned_before": N, "assigned": 0, ...}. N = every legacy/imported event (all of them were loaded with no owner),
--   minus any event already posted by a signed-in user. Nothing is changed by this paste.
