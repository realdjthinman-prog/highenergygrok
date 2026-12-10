-- Undo of 20261231100003_resolve_legacy_event_id.sql: removes the lookup. Old-site /events/<old-uuid> links then show the 404 page again.
drop function if exists public.resolve_legacy_event_id(text);
