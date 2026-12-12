-- Read-only check for idea_concept_history.sql (expect after applying: true | true | true | true; after the undo: false | false | false | true).
select
  exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'event_ideas' and column_name = 'concept_history') as column_ok,
  to_regprocedure('public.admin_idea_concept_history(uuid)') is not null as history_fn_ok,
  to_regprocedure('public.admin_note_idea_concept(uuid,jsonb)') is not null as note_fn_ok,
  coalesce((select not has_function_privilege('anon', p, 'execute') from to_regprocedure('public.admin_note_idea_concept(uuid,jsonb)') p where p is not null), true) as anon_blocked;
