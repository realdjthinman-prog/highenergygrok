-- Undo: removes the saved recipient names. Links, passes and tickets are not touched.
-- Deploy the previous app version first, or leave it: the app treats a missing table as "no recipient name".
drop table if exists public.ticket_share_names;
