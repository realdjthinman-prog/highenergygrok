-- Undo pass_slug_guard.sql (the root short-link name guard). Existing link names are untouched.
drop trigger if exists he_pass_slug_guard on public.ticket_passes;
drop function if exists public.he_pass_slug_guard();
drop function if exists public.he_pass_slug_official(text);
drop function if exists public.he_pass_slug_reserved(text);
drop function if exists public.he_pass_slug_skeleton(text);
