-- Undo deploy/package-note/package_note.sql. Safe to run twice. Keeps every note as it is (nothing is deleted or shortened).
drop trigger if exists party_requests_package_note on public.party_requests;
drop function if exists public.he_party_note_guard();
alter table public.party_requests drop constraint if exists party_requests_package_note_len;
