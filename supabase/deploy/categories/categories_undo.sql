-- Undo for categories.sql (rev 2). NOT APPLIED. Restores category from legacy_extra->'category_before' and drops everything added.
begin;
drop trigger if exists events_categories on public.events;
drop function if exists public.he_events_categories_trg();
update public.events set category = legacy_extra->>'category_before' where legacy_extra ? 'category_before';
update public.events set legacy_extra = legacy_extra - 'category_before' where legacy_extra ? 'category_before';
drop function if exists public.trending_events(int, int);
drop function if exists public.upcoming_occasions(date);
drop function if exists public.he_auto_occasions(text, date);
drop function if exists public.he_auto_themes(text);
drop function if exists public.he_occasion_window(text, int);
drop function if exists public.he_nth_weekday(int, int, int, int);
drop function if exists public.he_easter(int);
drop function if exists public.he_norm_category(text);
drop index if exists public.events_genres_gin; drop index if exists public.events_occasions_gin;
drop index if exists public.events_themes_gin; drop index if exists public.events_category_idx;
alter table public.events drop column if exists genres, drop column if exists genres_source, drop column if exists occasions,
  drop column if exists occasions_source, drop column if exists themes, drop column if exists themes_source, drop column if exists category_locked;
delete from public.user_follows where kind in ('genre','event_type','occasion','theme');
alter table public.user_follows drop constraint if exists user_follows_kind_check;
alter table public.user_follows add constraint user_follows_kind_check check (kind = any (array['entertainer','venue','promoter']));
delete from public.genre_options where slug in ('hip-hop','rnb','old-school');
alter table public.genre_options drop column if exists aliases;
drop table if exists public.event_themes;
drop table if exists public.event_occasions;
drop table if exists public.event_types;
create or replace function public.he_editable_columns() returns text[] language sql immutable set search_path = public, pg_temp as $$
  select array['title','description','venue','venue_address','city','state','event_date','reserve_pay_later','rsvp_enabled','rsvp_capacity',
               'rsvp_perk','end_date','event_dates','start_time','end_time','raw_date_text','event_tz','starts_at','ends_at','ticket_url',
               'ticket_link_code','promoter','age_restriction','dress_code','category','ticket_pricing_tiers','ticketing_mode','performers',
               'hosts','sponsors','ig_tags','genre_tags','needs_review','status','venue_id']
$$;
commit;
