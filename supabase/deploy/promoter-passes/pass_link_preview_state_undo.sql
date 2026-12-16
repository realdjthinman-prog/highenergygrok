-- Undo pass_link_preview_state.sql: back to the original (only an OPEN named link previews; promoter_passes.sql section 12).
create or replace function public.pass_link_preview(p_slug text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('label', i->'pass'->>'label', 'pct_off', i->'pass'->'pct_off', 'due_cents', i->'pass'->'due_cents', 'face_cents', i->'pass'->'face_cents',
           'event_id', i->'event'->>'id', 'event', jsonb_build_object('title', i->'event'->>'title', 'event_date', i->'event'->>'event_date', 'start_time', i->'event'->>'start_time', 'venue', i->'event'->>'venue'))
    from (select public.tkt_pass_info(p_slug, null, false) i) q where i is not null and i->>'state' = 'open' and i->>'kind' = 'multi'
$$;
revoke all on function public.pass_link_preview(text) from public;
grant execute on function public.pass_link_preview(text) to anon, authenticated, service_role;
