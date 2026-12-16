-- Birthday packages: the guest's note (deploy/package-note). NOT applied to production: apply only with the owner's OK.
-- Production project amcigukirevotwxzjlxq (never "mypgw"). Idempotent: safe to run twice. Needs birthday_packages.sql (already in production).
-- Same file as supabase/migrations/20270114000000_package_note.sql.
--
-- The package booking form has an optional note ("Any special requests?" unless the host changes the question), 120 characters at most,
-- plain text. The app (src/lib/partyPackage.js cleanNote) and the API (party-book) already trim it to 120; this makes the database hold the
-- same rule whatever writes the row:
--   1. he_party_note_guard(), a BEFORE INSERT / UPDATE trigger on party_requests for package rows only: control characters and line breaks
--      become spaces, spaces collapse, trimmed, empty becomes null; dropped when the host switched the note off on that tier
--      (ticket_pricing_tiers[].package.note.on = false); more than 120 characters is refused ('validation: ...', like the tkt_party_* errors).
--   2. party_requests_package_note_len: CHECK (a package row's note is at most 120 characters). Validated when every existing row fits
--      (production has 0 package rows today), otherwise left NOT VALID and check_package_note.sql says how many rows are over.
-- Custom party requests (the 5+ guest quote, kind 'custom') are not touched: their 1000 character note stays as it is.
-- No new column, no function signature change: tkt_party_book, tkt_party_requests and the API keep working as they are.

create or replace function public.he_party_note_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare nt text; tiers jsonb; tq jsonb;
begin
  if new.kind is distinct from 'package' then return new; end if;
  nt := regexp_replace(coalesce(new.note, ''), '[[:cntrl:]\u2028\u2029]+', ' ', 'g');
  nt := nullif(btrim(regexp_replace(nt, '\s+', ' ', 'g')), '');
  if nt is not null then
    select e.ticket_pricing_tiers into tiers from public.events e where e.id = new.event_id;
    if jsonb_typeof(tiers) = 'array' then
      select t into tq from jsonb_array_elements(tiers) t where t->>'id' = new.tier_id limit 1;
      if jsonb_typeof(tq #> '{package,note,on}') = 'boolean' and (tq #>> '{package,note,on}') = 'false' then nt := null; end if;
    end if;
  end if;
  if nt is not null and char_length(nt) > 120 then raise exception 'validation: Keep the note to 120 characters'; end if;
  new.note := nt;
  return new;
end $$;
revoke all on function public.he_party_note_guard() from public, anon, authenticated;

drop trigger if exists party_requests_package_note on public.party_requests;
create trigger party_requests_package_note before insert or update of note, tier_id, kind on public.party_requests
  for each row execute function public.he_party_note_guard();

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.party_requests'::regclass and conname = 'party_requests_package_note_len') then
    alter table public.party_requests add constraint party_requests_package_note_len
      check (kind is distinct from 'package' or note is null or char_length(note) <= 120) not valid;
  end if;
  if not exists (select 1 from public.party_requests where kind = 'package' and char_length(note) > 120) then
    alter table public.party_requests validate constraint party_requests_package_note_len;
  end if;
end $$;
