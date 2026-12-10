-- Flyer read cache. Paste the whole file in the Supabase SQL editor. Safe to re-run. Undo: supabase/deploy/flyer-cache/flyer_analysis_cache_undo.sql.
-- Run order: this file -> check_flyer_analysis_cache.sql -> (then deploy the analyse-flyer edge function; until then nothing reads the table).
-- No dependency on any other migration except the he_private schema (created by 20261222000000_content_flags.sql; this file also creates it if missing).
--
-- What it adds: he_private.flyer_analysis_cache + two service_role-only functions the analyse-flyer edge function calls over PostgREST.
--   sha256          sha256 of the exact image bytes sent to the model (a plain image: the same value as events.flyer_hash for that file)
--   analysis        the RAW structured model answer (jsonb, incl. its `moderation` block). Name matching / dates / venue matching re-run on every hit.
--   prompt_version  hash of the model request (model + system prompt + JSON schema + user-prompt template); a prompt/model change = old rows ignored
--   model           model name, informational
--   created_by      the user whose read paid for it (nullable, set null if the user is deleted)
--   created_at / hits / last_hit_at
-- TTL: 30 days by default (p_ttl_days; the edge function reads FLYER_CACHE_TTL_DAYS). An expired or other-version row is a miss and is replaced by the
-- next paid read; he_flyer_cache_put also deletes expired rows, so the table stays small without a cron job. Rows are a few KB each (no image is stored).
-- Access: the table is in he_private (not exposed by PostgREST), RLS on, all rights revoked from anon / authenticated; the functions are
-- SECURITY DEFINER and executable by service_role only. Nothing changes for existing tables, events or users.

create schema if not exists he_private;
revoke all on schema he_private from public, anon, authenticated;

create table if not exists he_private.flyer_analysis_cache (
  sha256         text primary key check (sha256 ~ '^[0-9a-f]{64}$'),
  analysis       jsonb not null check (jsonb_typeof(analysis) = 'object'),
  prompt_version text not null,
  model          text,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  hits           integer not null default 0,
  last_hit_at    timestamptz
);
create index if not exists flyer_analysis_cache_created_idx on he_private.flyer_analysis_cache (created_at);
alter table he_private.flyer_analysis_cache enable row level security;
revoke all on he_private.flyer_analysis_cache from public, anon, authenticated;
-- (no policies on purpose: only the service role / the definer functions below can touch it)

-- -> {analysis, created_at, hits} for a fresh row of this version (and counts the hit), else null.
create or replace function public.he_flyer_cache_get(p_sha256 text, p_prompt_version text, p_ttl_days integer default 30) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r he_private.flyer_analysis_cache;
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_prompt_version is null then return null; end if;
  update he_private.flyer_analysis_cache c
     set hits = c.hits + 1, last_hit_at = now()
   where c.sha256 = p_sha256 and c.prompt_version = p_prompt_version
     and c.created_at > now() - make_interval(days => least(greatest(coalesce(p_ttl_days, 30), 1), 365))
  returning c.* into r;
  if r.sha256 is null then return null; end if;
  return jsonb_build_object('analysis', r.analysis, 'created_at', r.created_at, 'hits', r.hits);
end $$;

-- Stores (or replaces) the raw answer for this file. Also drops rows older than the TTL. Refuses anything that is not a plain object or is over 256 KB.
create or replace function public.he_flyer_cache_put(p_sha256 text, p_analysis jsonb, p_prompt_version text, p_model text default null,
                                                     p_user uuid default null, p_ttl_days integer default 30) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
declare ttl integer := least(greatest(coalesce(p_ttl_days, 30), 1), 365);
begin
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' or p_prompt_version is null or length(p_prompt_version) > 64 then return false; end if;
  if p_analysis is null or jsonb_typeof(p_analysis) <> 'object' or pg_column_size(p_analysis) > 262144 then return false; end if;
  delete from he_private.flyer_analysis_cache where created_at < now() - make_interval(days => ttl);
  insert into he_private.flyer_analysis_cache (sha256, analysis, prompt_version, model, created_by)
  values (p_sha256, p_analysis, p_prompt_version, left(p_model, 100),
          case when p_user is not null and exists (select 1 from auth.users u where u.id = p_user) then p_user end)
  on conflict (sha256) do update
    set analysis = excluded.analysis, prompt_version = excluded.prompt_version, model = excluded.model,
        created_by = excluded.created_by, created_at = now(), hits = 0, last_hit_at = null;
  return true;
end $$;

revoke all on function public.he_flyer_cache_get(text, text, integer), public.he_flyer_cache_put(text, jsonb, text, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.he_flyer_cache_get(text, text, integer), public.he_flyer_cache_put(text, jsonb, text, text, uuid, integer) to service_role;
