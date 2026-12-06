-- Multi-date events: undo multi_date_range.sql. Paste the whole file in the Supabase SQL editor. Safe to re-run.
-- WARNING: drops events.end_date and events.event_dates, so every multi-date event goes back to its single earliest date and the
-- printed parts / labels are forgotten (the earliest date, its time, starts_at and everything else stay). Run fix_monica_funeral_program_undo.sql
-- first if you want that one event back exactly as the analyser stored it. Nothing else is changed.
drop trigger if exists he_event_dates_check on public.events;
drop function if exists public.he_event_dates_check();
do $undo$
declare fn regprocedure; def text;
begin
  fn := coalesce(to_regprocedure('public.publish_event_gated(jsonb,jsonb,jsonb,jsonb)'), to_regprocedure('public.publish_event(jsonb,jsonb,jsonb,jsonb)'));
  if fn is not null then
    def := pg_get_functiondef(fn);
    if def like '%"event_dates":20000%' then
      def := replace(def, ',"end_date":40}', '}');
      def := replace(def, ',"event_dates":20000}', '}');
      def := replace(def, ' when ''event_dates'' then 20', '');
      execute def;
    end if;
  end if;
  if to_regprocedure('public.he_editable_columns()') is not null then
    def := pg_get_functiondef('public.he_editable_columns()'::regprocedure);
    if def like '%event_dates%' then
      execute replace(def, '''end_date'',''event_dates'',', '');
    end if;
  end if;
end $undo$;
alter table public.events drop column if exists event_dates;
alter table public.events drop column if exists end_date;
