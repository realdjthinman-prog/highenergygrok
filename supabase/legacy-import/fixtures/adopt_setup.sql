-- Pre-existing live events used by the adopt / reslug / unique-violation tests. Not real data.
-- Requires events_slug_key (unique) and a unique (event_date, title) index, created by run_local.sh.
-- Event 1's slug, no legacy_id: 15 should adopt this row and leave the live title alone.
insert into public.events (id, title, slug, event_date, status, flyer_url)
values ('00000000-0000-4000-8000-0000000000e1', 'LIVE TITLE KEEP ME', 'spot-night-2026-01-01', date '2026-01-01', 'active', 'https://example.com/keep-me.jpg');
-- Event 2's slug, already has a different legacy_id: 15 should insert the dump row under a renamed slug.
insert into public.events (id, title, slug, event_date, status, legacy_id)
values ('00000000-0000-4000-8000-0000000000e2', 'Already on the new site', 'brunch-2026-01-02', date '2026-01-02', 'active', 'not-from-dump');
-- Same date+title as dump event 5, different slug, already has a legacy_id: 15 should log a unique error and still import the others.
insert into public.events (id, title, slug, event_date, status, legacy_id)
values ('00000000-0000-4000-8000-0000000000e5', 'Signed', 'poison-pill-signed', date '2026-02-02', 'active', 'other-signed');
