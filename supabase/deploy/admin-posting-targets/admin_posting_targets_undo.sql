-- Undo 20261231200000_admin_posting_targets.sql. Connections, tokens, import data and social_posts stay; posts already on Meta stay.
-- Admin posting then uses only the env config again (META_SYSTEM_USER_TOKEN / META_PAGE_ID / META_IG_BUSINESS_ID).
drop function if exists public.social_post_delivery_finish(uuid, boolean, text, text, text);
drop function if exists public.social_post_delivery_begin(uuid, uuid, text, text);
drop function if exists public.social_post_targets_for(text);
drop function if exists public.social_post_deliveries_for(uuid);
drop function if exists public.social_post_target_set(uuid, boolean);
drop function if exists public.social_post_target_list();
drop function if exists public.he_post_missing_scopes(text, text, text[]);
drop table if exists he_private.social_post_deliveries;
drop table if exists he_private.social_post_targets;
