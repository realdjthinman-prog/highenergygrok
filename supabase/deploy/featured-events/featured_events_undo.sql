-- Undo for 20270105000000_featured_events.sql (supabase/deploy/featured-events/featured_events.sql). Safe to re-run.
-- WARNING: drops public.featured_purchases (every featured purchase row, including any paid ones) and public.featured_settings.
-- Export the rows first if any money was taken:  select * from public.featured_purchases;
-- Touches nothing else: events (including the legacy is_featured column), stripe_events and the ticket tables are left as they are.
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'he-featured-expire';
  end if;
end $$;
drop function if exists public.featured_expire_tick();
drop function if exists public.featured_admin_set_price(integer, uuid);
drop function if exists public.featured_admin_stop(uuid, uuid);
drop function if exists public.featured_admin_list(integer);
drop function if exists public.featured_pending_lookup(uuid, uuid);
drop function if exists public.featured_mine(uuid);
drop function if exists public.featured_stripe_apply(text, text, uuid, text, text, integer, boolean, boolean);
drop function if exists public.featured_release(uuid);
drop function if exists public.featured_attach(uuid, text);
drop function if exists public.featured_start(uuid, uuid, date, date);
drop function if exists public.featured_price();
drop function if exists public.featured_active(boolean);
drop function if exists public.he_featured_eligible(public.events);
drop function if exists public.he_event_last_day(uuid);
drop table if exists public.featured_purchases;
drop table if exists public.featured_settings;
