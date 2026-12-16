-- Undo door_links.sql: drops the door-link functions and tables (every door link, code and session). Scans already made keep their
-- scanner_id (it simply no longer resolves to a staff name). Safe to run twice.
begin;
drop function if exists public.door_activity(text, uuid);
drop function if exists public.tkt_guests_staff(text, uuid, text, boolean);
drop function if exists public.door_can_undo(uuid, uuid);
drop function if exists public.door_session_end(text);
drop function if exists public.door_session_check(text);
drop function if exists public.door_redeem(text, text, text, text);
drop function if exists public.door_link_public(text);
drop function if exists public.door_code_new(uuid, text, uuid, text, text, text, uuid);
drop function if exists public.door_session_revoke(uuid, text, uuid);
drop function if exists public.door_link_revoke(uuid, text, uuid);
drop function if exists public.door_link_set(uuid, text, uuid, boolean);
drop function if exists public.door_link_open(text, uuid, uuid, text);
drop function if exists public.door_links_state(text, uuid);
drop function if exists public.door_ctx_ref(text, uuid);
drop function if exists public.door_ctx_ends(text, uuid);
drop table if exists public.door_sessions;
drop table if exists public.door_codes;
drop table if exists public.door_links;
commit;
