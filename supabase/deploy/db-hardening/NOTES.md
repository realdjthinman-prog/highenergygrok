# Database hardening (20261231220000)

Prepared from the Supabase advisors and the live catalog on Dec 10, 2026 (America/Detroit). Not applied to prod.

| Advisor finding | Before | After this migration |
|---|---|---|
| SECURITY DEFINER functions callable by anon | 14 | 9 |
| SECURITY DEFINER functions callable by signed-in users | 112 (114 with 2 in `he_private`) | 112, untouched |
| Functions with a mutable search_path | 55 | 0 |
| auth_rls_initplan policies | 17 | 0 |
| Duplicate index | 1 (`events_event_date_idx` = `idx_events_date`) | 0 |
| Unindexed foreign keys | 22 | 19 (3 get an index) |
| Unused indexes | 31 | 31 (left alone; 3 new ones will show as unused until used) |
| Multiple permissive policies (`memorial_groups`) | 1 | 1 (not in scope) |

## 1. anon-callable SECURITY DEFINER functions (14)

Closed to anon and PUBLIC (5):

| Function | Class | Why it is safe |
|---|---|---|
| `badges_for_users(uuid[])` | unused | No caller in `src/`, `api/`, `supabase/functions/` or any remote branch. `badges_for_user(uuid)` (singular) is the one the app uses and stays public. |
| `he_hidden_ok(boolean,uuid)` | signed-in only | Used by policy `he_events_read_auth` (`to authenticated`) and by definer functions `list_event_media` / `event_primary_media` (they run as owner). authenticated keeps EXECUTE. |
| `he_series_after_insert()` | trigger | Trigger function on `events`; Postgres checks EXECUTE when the trigger is created, not when it fires. |
| `he_series_may_edit(uuid)` | signed-in / server | Only called by definer functions `link_event_series` / `unlink_event_series`. authenticated keeps EXECUTE. |
| `social_import_deletion_status(text)` | server only | Only called from `api/social-import/[action].js` through the service-role RPC helper. service_role keeps EXECUTE; authenticated is not changed. |

Stay public (9), all already have `search_path` set (verified):
`alerts_unsubscribe` (email unsubscribe page, signed out), `badges_for_user`, `public_roles_for_people` (verified marks on event cards), `event_primary_media`, `list_event_media`, `event_series_info`, `event_series_occurrences`, `resolve_event_id` (merged-event links), `resolve_legacy_event_id` (old-site `/events/<uuid>` redirect in middleware, PR #98).

## 2. Authenticated-callable SECURITY DEFINER functions with no check of their own (not changed, for review)

Of the 112, these have no `auth.uid()` / admin / owner check in their own body and read data as the table owner:

- Intentionally public readers (also anon-callable): `alerts_unsubscribe` (the token is the secret), `badges_for_user`, `event_primary_media`, `event_series_info`, `event_series_occurrences`, `list_event_media`, `public_roles_for_people`, `resolve_event_id`, `resolve_legacy_event_id`.
- Closed to anon by this migration but still open to signed-in users: `badges_for_users`, `he_series_after_insert` (trigger), `social_import_deletion_status` (needs an exact confirmation code; the API route only accepts 12-40 alphanumerics).
- **Worth a look:** `match_event_series(uuid,integer)` and `match_event_series_fields(...)` (used by `src/lib/series.js` when a user uploads a flyer). They run as owner and their candidate query filters hidden rows but not `moderation_status`, so a signed-in user can see titles/venues of pending or rejected events that RLS would hide. `event_series_info(uuid)` also has no visibility filter (anon-callable; returns series aggregates for any event id the caller knows).
- They do check indirectly (fine): `discard_uploads`, `dismiss_import_item`, `restore_import_item`, `my_social_connections` (via `he_require_user` / `he_si_own_item` / `he_si_need_user`), `link_event_series`, `unlink_event_series` (via `he_series_may_edit`).

## 3. search_path (55)

54 functions get `search_path = ''` and one, `legacy.plan_event_adoptions()`, gets `extensions, pg_temp` because it calls pg_trgm's `similarity()` unqualified. Every table, function and extension call in the other 54 bodies is already schema-qualified. Proved by calling each one with sample arguments before and after (51 functions on prod, 26 on the local sim: identical results, no errors). The 4 trigger functions (`events_default_main_page_status`, `he_series_stamp_source`, `tg_people_normalize`, `tg_venues_normalize`) cannot be called directly; their bodies only use `new.*`, built-ins and qualified calls. Run them once on a staging copy if you want to be extra careful.

Side effect: a SQL function with a SET clause is no longer inlined by the planner. Only matters for the immutable `he_series_*` helpers in hot paths (event series detection); at 311 events it is not measurable.

## 4. RLS initplan (17 policies)

`notifications_own`, `role_requests_read`, `social_connections_read`, `social_import_items_read`, `user_badges_{delete,insert,update}`, `user_calendar_entries` (4 policies), `user_content_standing_read`, `user_follows` (4 policies), `user_roles_read`. `auth.uid()` becomes `(select auth.uid())` and `he_is_admin()` becomes `(select public.he_is_admin())` inside those policies. Command, roles and permissive/restrictive are unchanged; the migration test compares every public policy before and after. `storage.objects.he_flyers_insert` also has a bare `auth.uid()` but it belongs to Supabase's storage schema and the advisor does not flag it.

## 5. Indexes

Dropped: `idx_events_date` (identical btree on `events(event_date)`; only dropped when its twin exists and the definitions match).

Added (tables that will grow, plain btree): `event_venue(venue_id)` (254 rows), `event_venue_links(venue_id)` (85 rows), `social_import_items(event_id)` (3 rows today, fills with every import).

Left unindexed on purpose (0-27 rows today; revisit past ~1,000 rows): `social_post_deliveries_connection_id_fkey\.he_private.social_post_deliveries\`, `map_people_person_id_fkey\.legacy.map_people\`, `map_venues_venue_id_fkey\.legacy.map_venues\`, `content_flags_reporter_id_fkey\.public.content_flags\`, `content_flags_reviewed_by_fkey\.public.content_flags\`, `event_ideas_venue_id_fkey\.public.event_ideas\`, `event_venue_venue_id_fkey\.public.event_venue\`, `event_venue_links_venue_id_fkey\.public.event_venue_links\`, `flyer_uploads_result_event_id_fkey\.public.flyer_uploads\`, `party_requests_user_id_fkey\.public.party_requests\`, `pay_links_creator_id_fkey\.public.pay_links\`, `role_requests_reviewed_by_fkey\.public.role_requests\`, `social_import_items_event_id_fkey\.public.social_import_items\`, `ticket_scans_order_id_fkey\.public.ticket_scans\`, `ticket_slots_event_id_fkey\.public.ticket_slots\`, `ticket_slots_ticket_id_fkey\.public.ticket_slots\`, `tickets_event_id_fkey\.public.tickets\`, `user_content_standing_suspended_by_fkey\.public.user_content_standing\`, `user_restrictions_set_by_fkey\.public.user_restrictions\`, `user_roles_granted_by_fkey\.public.user_roles\`, `user_roles_source_request_fkey\.public.user_roles\`, `venue_id_map_venue_id_fkey\.public.venue_id_map\`.

Unused indexes (31; not touched): `party_requests_event_idx\`, `party_requests_status_idx\`, `social_post_deliveries_post\`, `content_flags_status_idx\`, `idx_event_media_event_id\`, `people_aliases_gin\`, `people_roles_gin\`, `people_legacy_user_ids_gin\`, `venues_normalized_name_trgm\`, `venues_aliases_gin\`, `venues_legacy_ids_gin\`, `venues_street_idx\`, `role_requests_status_idx\`, `venues_norm_aliases_gin\`, `venues_alias_search_trgm\`, `venues_normalized_address_trgm\`, `venues_street_key_idx2\`, `venues_latlng_idx\`, `social_connections_meta_user\`, `flyer_styles_described_at_idx\`, `reservations_event_user_idx\`, `flyer_match_log_at_idx\`, `admin_audit_log_event_idx\`, `reservations_user_created_idx\`, `reservations_stripe_pi_idx\`, `reservations_pay_link_idx\`, `ticket_seats_link_idx\`, `ticket_seats_session_idx\`, `ticket_seats_pi_idx\`, `ticket_scans_seat_idx\`, `ticket_scans_scanner_idx\`. Most are trigram/GIN indexes on `venues` / `people` that only get used once search runs on larger data.

## Not done here (decisions)

- `alter default privileges in schema public revoke execute on functions from anon` would stop every future function from being anon-callable by default (that default is why 14 were open). It changes what other bots' migrations must grant explicitly, so it is not in this migration.
- Supabase leaked-password protection and the 41 "RLS enabled, no policy" tables are separate advisor items.

## Test

`supabase/tests/run_db_hardening.sh` (needs a scratch Postgres, see the script header). It builds the live-like sim, gives it prod's default grants and a duplicate index, then: check fails before; migration twice; check passes; function fingerprints before = after; grants and policies unchanged except the 5 revoked; anon denied the 5 and allowed the 9; a signed-in user still reads events; the trigger still fires for a role without EXECUTE; RLS still scopes rows per user; undo twice restores everything; migration again.
