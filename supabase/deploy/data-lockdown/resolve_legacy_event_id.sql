-- Old-site links /events/<old-uuid> need to find the event by its legacy_id, which the data lockdown (part 2) made private.
-- This function answers only "which public event has this legacy id": it returns the event id and nothing else, and only
-- for an event the public can see (same rules as the public feed / anon read policy: moderation approved, not hidden,
-- not removed, not discontinued). Anything else, or junk input, returns null.
-- Undo: supabase/deploy/data-lockdown/resolve_legacy_event_id_undo.sql

create or replace function public.resolve_legacy_event_id(p_legacy_id text)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.id
    from public.events e
   where p_legacy_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and e.legacy_id = lower(p_legacy_id)
     and e.moderation_status = 'approved'
     and not coalesce(e.is_hidden, false)
     and e.status is distinct from 'removed'
     and e.removed_at is null
     and not coalesce(e.is_discontinued, false)
   limit 1
$$;

revoke all on function public.resolve_legacy_event_id(text) from public;
grant execute on function public.resolve_legacy_event_id(text) to anon, authenticated, service_role;
