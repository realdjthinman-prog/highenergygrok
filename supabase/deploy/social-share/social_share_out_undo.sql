-- Undo 20261220000000_social_share_out.sql. Deletes the share log (what was posted where). Posts already on Facebook /
-- Instagram stay there (delete them on Meta). Connections, tokens and import data are untouched. Slide images under
-- social/share/ in R2 (or the Supabase flyers bucket) are not deleted here.
drop trigger if exists social_shares_scrub_meta on public.social_connections;
drop function if exists public.he_share_scrub_meta();
drop function if exists public.social_share_finish(uuid, text, text, text, text, text);
drop function if exists public.social_share_begin(uuid, jsonb);
drop function if exists public.my_shares(integer, timestamptz, boolean);
drop function if exists public.my_share_connections();
drop function if exists public.he_share_missing_scopes(text, text, text[]);
drop table if exists public.social_shares;
notify pgrst, 'reload schema';
