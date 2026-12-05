import json,sys
sys.argv=['x']; import os
HERE=os.path.dirname(os.path.abspath(__file__))+'/'
exec(open(HERE+'analyse.py').read().split("if __name__")[0])
OUT=HERE+'../../supabase/deploy/'
BATCH='legacy-dup-2026-12'
funcs=open(HERE+'funcs.sql').read(); undo=open(HERE+'undo_funcs.sql').read()
def q(s): return "'"+str(s).replace("'","''")+"'"
def fpjson(f):
    return {'flyer_hash':f['sha256'],'flyer_phash':f['phash'],'flyer_width':f['width'],'flyer_height':f['height'],'flyer_bytes':f['bytes'],'flyer_mime':f['mime'],'flyer_fp_version':f['v'],'flyer_fp_verified':True}
def call(p,batch):
    label=f"{p['day']} {p['keeper_title'][:50]}"
    return ("select he_private.merge_group_safe(%s::uuid, array[%s]::uuid[], %s::jsonb, %s::jsonb, %s, %s);" %
      (q(p['keeper']), ', '.join(q(c) for c in p['copies']), q(json.dumps(p['guards'])), q(json.dumps(fpjson(p['fp']))), q(batch), q(label)))

auto=list(plan)  # all 34 groups: same date = same event (user, 2026-12-05)
clear=[p for p in plan if p.get('clear_start')]
hdr=lambda title,extra: f"""-- {title}
-- Generated {__import__('datetime').datetime.now(__import__('datetime').timezone.utc).strftime('%Y-%m-%d')} from the live rows (read only). Paste the whole file in the Supabase SQL editor and Run.
-- {extra}
-- Safe to run twice: groups that are already merged, or whose rows changed since the plan was made, are skipped.
-- Nothing is deleted: copies are hidden (and marked removed when that column exists), and he_private.event_merges keeps a
-- snapshot of every row so legacy_duplicate_merge_undo.sql can bring them back. Old /e/<id> links redirect to the kept event.
"""
main=hdr("Merge legacy duplicate events: same flyer file, same date, same event (%d groups, %d copies)" % (len(auto), sum(len(p['copies']) for p in auto)),
  "Needs the 2026-12-09 migrations only for the redirect (public.resolve_event_id is created here too, so it works either way). Three Afro Plus Dancehall keepers have their start time cleared: the flyer prints none.")+funcs
main += "\n-- ───────── the groups ─────────\n"
main += f"insert into he_private.event_merge_runs (batch, label, result) values ({q(BATCH)}, '--start--', 'run started');\n"
for p in auto:
    main += call(p, BATCH) + "\n"
# Date-only: these three flyers print no start time, so clear the inferred one. Both old times stay in the snapshots.
main += "\n-- Flyer prints no start time: clear it on the kept event (undo puts the keeper's old time back).\n"
for p in clear:
    fields = "array['start_time']::text[] || case when exists (select 1 from information_schema.columns where table_schema='public' and table_name='events' and column_name='starts_at') then array['starts_at']::text[] else '{}'::text[] end"
    label = f"clear start time: {p['day']} {p['keeper_title'][:50]}"
    main += f"select he_private.clear_keeper_fields({q(p['keeper'])}::uuid, {fields}, {q(BATCH)}, {q(label)});\n"
main += f"\nselect label, result from he_private.event_merge_runs where batch = {q(BATCH)} and id > coalesce((select max(id) from he_private.event_merge_runs where batch = {q(BATCH)} and label = '--start--'), 0) order by id;\n"
open(OUT+'legacy_duplicate_merge.sql','w').write(main)

# The old optional file is a no-op: those groups now live in the main file.
open(OUT+'legacy_duplicate_merge_needs_check.sql','w').write(
    "-- This file is a no-op. The three Afro Plus Dancehall groups that used to be here are now in\n"
    "-- legacy_duplicate_merge.sql (same date = same event; start times cleared because the flyer prints none).\n"
    "select 'already included in legacy_duplicate_merge.sql' as result;\n"
)

und=hdr("UNDO the legacy duplicate merge","Brings back every hidden copy, gives its links back, puts the kept events' filled fields back (including start times that were cleared). Change the last line to undo only one batch or one copy.")
und+="do $$ begin if to_regclass('he_private.event_merges') is null then raise exception 'nothing was merged (he_private.event_merges does not exist)'; end if; end $$;\n"+undo
und+="\n-- every merge:\nselect he_private.undo_event_merges();\n-- one copy:  select he_private.undo_event_merges(null, '<merged id>');\n"
open(OUT+'legacy_duplicate_merge_undo.sql','w').write(und)
chkf="""-- Read only (counts the latest run of the merge only, so a re-run does not add to it). After the merge: how many copies are merged, that none still shows in the feed or keeps links, and what the redirect says.
select
  (select count(*) from he_private.event_merges where undone_at is null) as merged_copies,
  (select count(*) from he_private.event_merges m join public.events e on e.id = m.merged_id where m.undone_at is null and not coalesce(e.is_hidden, false)) as copies_still_visible,
  (select count(*) from he_private.event_merges m join public.event_people p on p.event_id = m.merged_id where m.undone_at is null) as copies_with_lineup_left,
  (select count(*) from he_private.event_merges m where m.undone_at is null and public.resolve_event_id(m.merged_id) = m.keeper_id) as redirects_ok,
  (select count(*) from he_private.event_merge_runs where id > coalesce((select max(id) from he_private.event_merge_runs where label = '--start--'), 0) and (result like 'FAILED%' or result like 'skipped%')) as groups_skipped_or_failed,
  (select count(*) from he_private.event_merges m join public.events e on e.id = m.keeper_id where m.undone_at is null and m.filled ? 'start_time' and e.start_time is not null) as keepers_that_should_have_no_start_but_still_do;
select label, result from he_private.event_merge_runs where id > coalesce((select max(id) from he_private.event_merge_runs where label = '--start--'), 0) and (result like 'FAILED%' or result like 'skipped%') order by id;
"""
open(OUT+'check_legacy_duplicate_merge.sql','w').write(chkf)
json.dump(plan,open(D+'plan.json','w'),indent=1,default=str)
print(len(auto), 'clear', len(clear))

# ───────── report ─────────
def ppl_names(keeper,copies):
    have={(x['person_id'],x['role']) for x in by[keeper]}; add=[]
    for c in copies:
        for x in by[c]:
            k=(x['person_id'],x['role'])
            if k not in have: have.add(k); add.append(P.get(x['person_id'],{}).get('name','?')+(f" ({x['role']})" if x['role']!='entertainer' else ''))
    return add
def line(p):
    k=E[p['keeper']]
    fills=[f"{f}" for f in p['filled']]
    ppl=ppl_names(p['keeper'],p['copies'])
    bits=[]
    if p.get('clear_start'): bits.append("start time cleared (flyer prints none; both old times stay in the snapshot)")
    if ppl: bits.append("adds to the lineup: "+', '.join(ppl))
    if fills: bits.append("fills empty fields: "+', '.join(fills))
    if not bits: bits.append("nothing to add (the keeper already has everything)")
    copies='; '.join(f"`{c}` “{E[c]['title'][:40]}”" for c in p['copies'])
    return f"- **{p['day']} · {k['title'][:60]}** · {k['venue']} · keeper `{p['keeper']}` · merged: {copies} · {'; '.join(bits)}" + (''.join('\n  - note: '+n for n in p['notes']))
copies_n=sum(len(p['copies']) for p in auto)
rep=["# Legacy duplicate events: merge report","",
 f"Generated {__import__('datetime').datetime.now(__import__('datetime').timezone.utc).strftime('%Y-%m-%d')} from the live rows (read only). Same flyer file (exact bytes) on the same date.","",
 f"- **{len(plan)} groups, {sum(1+len(p['copies']) for p in plan)} events, {copies_n} copies** all merge automatically.",
 "- Decision 2026-12-05: same date = same event. Different dates would have stayed separate (none of these are). If the flyer prints no start time, the kept event has no start time either.",
 "- Nothing is deleted. Each copy is hidden (and marked removed when the 2026-12-09 migration is in), a snapshot of its row is kept, and its old `/e/<id>` link redirects to the kept event. Undo brings every copy back exactly, including start times that were cleared.",
 "- Rule for the keeper: the copy with the most complete information (a real title instead of a file name or id, venue, start and end time, lineup, ticket link, description, media); ties go to the oldest. Empty fields on the keeper are filled from the copies; a filled field is never overwritten. Lineups are combined (people the keeper already has are not duplicated).",
 "- Not applied: where a copy has a much longer description or a different ticket price, the keeper's own value stays (the copy's is kept in the snapshot). These are listed as notes.","",
 "Files: `supabase/deploy/legacy_duplicate_merge.sql` (paste this one), `legacy_duplicate_merge_undo.sql`, `check_legacy_duplicate_merge.sql` (read only). `legacy_duplicate_merge_needs_check.sql` is a no-op leftover (those groups are in the main file).","",
 f"## All {len(auto)} groups","",
]
rep += [line(p) for p in auto]
rep += ["", "## Start times cleared (flyer prints none)","",
 "These three Afro Plus Dancehall nights at The Office Ultra Lounge are each one event (same flyer, same date). The copies disagreed on the start time, but the flyer only prints a ticket window (“free before 10pm” / “free before 11pm”), not a start time. The kept event’s start time is cleared; both old times stay in the merge snapshot so undo can put them back.",""]
for p in clear:
    k=E[p['keeper']]; c=E[p['copies'][0]]
    rep.append(f"- **{p['day']} · {k['title']}** · keeper `{p['keeper']}` had **{k['start_time']}**; copy `{p['copies'][0]}` had **{c['start_time']}**. Both cleared on the kept event.")
rep+=["","## Other things worth knowing","",
 "- Three groups name the same place two ways (“15331 Fenkell St” vs “Club Caribbean”: same venue record and address). They are merged; the keeper's wording stays.",
 "- 2026-06-27 GOOD VYBZ ONLY: the copy was still “requested” (never approved) and the kept event is approved; the copy is hidden with the merge.",
 "- 2025-03-29 WorldNero / Aries Invasion has three rows; both copies are folded into one keeper.",
 "- Series: none of the 69 events is a series seed or a copy referenced by another event (`recurring_group_id`, `parent_legacy_id` checked), so series are unaffected.",
 "- Not read (the public key can't see them): `flyer_history` and `removed_event_copies`. The SQL moves any row in any table with a uuid `event_id` column, including those, and a row that would duplicate one the keeper already has is dropped (and remembered for undo).",
 "- Fingerprints: each keeper gets the flyer file hash (from the copy that has it, else the planned value), so the new one-live-event-per-file-and-day rule holds after the backfill. Paste order is flexible: before or after `backfill_flyer_fingerprints.sql`.",
 "- If a row is edited between this plan and the paste, that group is skipped with a message (see the result table at the end of the run); run the generator again for a fresh plan.",
 "- Date-only is a null `events.start_time` (and null `starts_at` when that column exists). The feed already compares calendar dates only; the card shows the date and no time.",""]
open(os.environ.get('MERGE_REPORT',D+'legacy-duplicate-merge-report.md'),'w').write('\n'.join(rep))
