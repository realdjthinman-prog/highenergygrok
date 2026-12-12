-- Event ideas, concept flyers: remember which concept / template each idea's last flyers used, so the next pitch never repeats the
-- last 2 (branch feat/idea-flyer-concepts). NOT APPLIED: run only with the user's own-words OK.
-- Additive and safe to re-run. One new column on public.event_ideas and two new admin RPCs. No other table, policy or row changes.
-- Same file as supabase/deploy/event-generation/idea_concept_history.sql. Check: check_idea_concept_history.sql. Undo: idea_concept_history_undo.sql.
-- Needs only public.event_ideas (20261225000000) and he_require_admin; independent of 20261231230000 / 20261231240000.
--
-- Before this runs, /api/admin/ideas?action=concepts|flyer still work: the RPCs are missing, so the server uses the avoid list the page
-- keeps in localStorage (per idea, per browser) and answers history: 'client'. After it runs, the history is shared by every admin.
--
--   event_ideas.concept_history  jsonb  newest first, max 10: { template, name, effect, palette, at, by }
--   admin_idea_concept_history(p_id)            -> jsonb array (newest first)
--   admin_note_idea_concept(p_id, p_entry)      -> jsonb array after adding p_entry (only the 5 known keys, clipped)

alter table public.event_ideas add column if not exists concept_history jsonb not null default '[]'::jsonb;

create or replace function public.admin_idea_concept_history(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare h jsonb;
begin
  perform public.he_require_admin();
  select coalesce(i.concept_history, '[]'::jsonb) into h from public.event_ideas i where i.id = p_id;
  if not found then raise exception 'not_found: idea not found'; end if;
  return h;
end $$;

create or replace function public.admin_note_idea_concept(p_id uuid, p_entry jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare e jsonb := coalesce(p_entry, '{}'::jsonb); entry jsonb; h jsonb;
begin
  perform public.he_require_admin();
  if jsonb_typeof(e) <> 'object' then raise exception 'validation: entry must be an object'; end if;
  if coalesce(e->>'template', '') !~ '^[a-z]{2,20}$' then raise exception 'validation: template is required'; end if;
  entry := jsonb_strip_nulls(jsonb_build_object('template', e->>'template', 'name', left(e->>'name', 40), 'effect', left(e->>'effect', 20),
             'palette', left(e->>'palette', 20), 'medium', left(e->>'medium', 20), 'at', now(), 'by', auth.uid()));
  update public.event_ideas i set
    concept_history = (select coalesce(jsonb_agg(x order by o), '[]'::jsonb) from (
                         select x, o from jsonb_array_elements(jsonb_build_array(entry) || coalesce(i.concept_history, '[]'::jsonb)) with ordinality t(x, o)
                          order by o limit 10) s)
   where i.id = p_id
  returning i.concept_history into h;
  if h is null then raise exception 'not_found: idea not found'; end if;
  return h;
end $$;

revoke all on function public.admin_idea_concept_history(uuid), public.admin_note_idea_concept(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_idea_concept_history(uuid), public.admin_note_idea_concept(uuid, jsonb) to authenticated, service_role;
notify pgrst, 'reload schema';
