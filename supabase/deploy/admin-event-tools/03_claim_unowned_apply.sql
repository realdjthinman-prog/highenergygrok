-- STEP 3 (apply). Same parameter as step 2: '' for a single admin, otherwise that admin's user id or email.
-- Gives every event with owner_id = null to that admin, writes one admin_audit_log row per event ('claim_unowned').
-- Idempotent: a second run finds 0 unowned events and changes nothing.
select public.admin_claim_unowned_events('', true) as result;
-- Expected: "mode": "applied", "assigned" = the step 2 "unowned_before" number, "unowned_after": 0.
-- Second run: "unowned_before": 0, "assigned": 0.
-- Undo (only if you need it): update public.events e set owner_id = null from public.admin_audit_log a
--   where a.action = 'claim_unowned' and a.event_id = e.id and e.owner_id = (a.after->>'owner_id')::uuid;
