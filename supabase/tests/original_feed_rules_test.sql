-- Run on a database whose public.events has event_date timestamptz (like live). Synthetic rows only.
-- Checks: migration is idempotent, new app events become public, legacy values are kept, the read-only diagnostic and the
-- optional discontinue preview/apply behave, and nothing is deleted or un-hidden.
\set ON_ERROR_STOP on
alter table public.events alter column event_date type timestamptz using event_date::timestamptz;
\i ../migrations/20261207000000_original_feed_rules.sql
\i ../migrations/20261207000000_original_feed_rules.sql
-- simulate live: main_page_status default 'private' like the original
alter table public.events alter column main_page_status set default 'private';
insert into public.events (title, event_date, legacy_id, recurring_group_id, main_page_status, is_hidden) values
  ('Afro Plus Dancehall', ((timezone('America/Detroit', now()))::date + 30)::timestamptz, 'l1', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'approved', false),
  ('Afro Plus Dancehall', ((timezone('America/Detroit', now()))::date + 60)::timestamptz, 'l2', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'approved', false),
  ('Afro Plus Dancehall', ((timezone('America/Detroit', now()))::date - 30)::timestamptz, 'l3', 'cd952ebc-efa5-46d2-a078-ec429ca44673', 'approved', false),
  ('Tropical Friday', ((timezone('America/Detroit', now()))::date + 7)::timestamptz, 'l4', '223622b5-e911-4c06-bc26-e1825af8b00c', 'approved', false),
  ('Hidden on purpose', ((timezone('America/Detroit', now()))::date + 3)::timestamptz, 'l5', null, 'approved', true),
  ('Denied', ((timezone('America/Detroit', now()))::date + 3)::timestamptz, 'l6', null, 'denied', false),
  ('Requested', ((timezone('America/Detroit', now()))::date - 3)::timestamptz, 'l7', null, 'requested', false),
  ('Old night', ((timezone('America/Detroit', now()))::date - 90)::timestamptz, 'l8', null, 'approved', false);
-- a brand-new event published through the app (no legacy_id, default 'private') must come out approved
insert into public.events (title, event_date) values ('Fresh publish', ((timezone('America/Detroit', now()))::date + 5)::timestamptz);
-- a legacy row inserted as 'private' must stay private
insert into public.events (title, event_date, legacy_id) values ('Legacy private', now(), 'l9');
do $$ begin
  assert (select main_page_status from public.events where title = 'Fresh publish') = 'approved', 'new app event must be approved';
  assert (select main_page_status from public.events where title = 'Legacy private') = 'private', 'legacy value must be kept';
  assert (select is_hidden from public.events where title = 'Hidden on purpose') is true, 'hidden stays hidden';
end $$;
\echo DIAG
\i ../deploy/check_feed_original_rules.sql
do $$ begin
  assert (select count(*) from public.events) = 10, 'nothing deleted';
end $$;
\echo RULES_TEST_OK
