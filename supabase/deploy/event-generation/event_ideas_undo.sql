-- Undo event generation stage 2: drops only the concept-ideas table and its own functions (ideas can be re-generated).
drop table if exists public.event_ideas;
drop function if exists public.admin_event_idea_source(integer);
drop function if exists public.admin_insert_event_ideas(jsonb, text, text);
drop function if exists public.admin_list_event_ideas(text, integer);
drop function if exists public.admin_update_event_idea(uuid, text, jsonb);
drop function if exists public.admin_event_idea_options();
drop function if exists public.he_event_ideas_validate();
drop function if exists public.he_is_memorial_event(public.events);
