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
auto=[p for p in plan if not p['issues']]; chk=[p for p in plan if p['issues']]
hdr=lambda title,extra: f"""-- {title}
-- Generated {__import__('datetime').datetime.now(__import__('datetime').timezone.utc).strftime('%Y-%m-%d')} from the live rows (read only). Paste the whole file in the Supabase SQL editor and Run.
-- {extra}
-- Safe to run twice: groups that are already merged, or whose rows changed since the plan was made, are skipped.
-- Nothing is deleted: copies are hidden (and marked removed when that column exists), and he_private.event_merges keeps a
-- snapshot of every row so legacy_duplicate_merge_undo.sql can bring them back. Old /e/<id> links redirect to the kept event.
"""
main=hdr("Merge legacy duplicate events: same flyer file, same date, same event (%d groups)"%len(auto),
  "Needs the 2026-12-09 migrations only for the redirect (public.resolve_event_id is created here too, so it works either way).")+funcs+"\n-- ───────── the groups ─────────\n"
for p in auto: main+=call(p,BATCH)+"\n"
main+=f"\nselect label, result from he_private.event_merge_runs where batch = {q(BATCH)} and id > coalesce((select max(id) from he_private.event_merge_runs where batch = {q(BATCH)} and label = '--start--'), 0) order by id;\n"
# mark start: insert a start marker before groups
main=main.replace("\n-- ───────── the groups ─────────\n",f"\n-- ───────── the groups ─────────\ninsert into he_private.event_merge_runs (batch, label, result) values ({q(BATCH)}, '--start--', 'run started');\n")
open(OUT+'legacy_duplicate_merge.sql','w').write(main)
nc=hdr("OPTIONAL: three same-flyer groups whose start times disagree (%d groups). Read the report first."%len(chk),
  "Paste legacy_duplicate_merge.sql first. The kept event keeps ITS OWN start time; the other time is only in the snapshot.")
nc+="do $$ begin if to_regprocedure('he_private.merge_group_safe(uuid,uuid[],jsonb,jsonb,text,text)') is null then raise exception 'Run legacy_duplicate_merge.sql first'; end if; end $$;\n"
BATCH2=BATCH+'-check'
nc+=f"insert into he_private.event_merge_runs (batch, label, result) values ({q(BATCH2)}, '--start--', 'run started');\n"
for p in chk: nc+=call(p,BATCH2)+"\n"
nc+=f"\nselect label, result from he_private.event_merge_runs where batch = {q(BATCH2)} and id > (select max(id) from he_private.event_merge_runs where batch = {q(BATCH2)} and label = '--start--') order by id;\n"
open(OUT+'legacy_duplicate_merge_needs_check.sql','w').write(nc)
und=hdr("UNDO the legacy duplicate merge","Brings back every hidden copy, gives its links back, puts the kept events' filled fields back. Change the last line to undo only one batch or one copy.")
und+="do $$ begin if to_regclass('he_private.event_merges') is null then raise exception 'nothing was merged (he_private.event_merges does not exist)'; end if; end $$;\n"+undo
und+="\n-- every merge (both files):\nselect he_private.undo_event_merges();\n-- only the optional start-time groups:  select he_private.undo_event_merges('legacy-dup-2026-12-check');\n-- one copy:  select he_private.undo_event_merges(null, '<merged id>');\n"
open(OUT+'legacy_duplicate_merge_undo.sql','w').write(und)
chkf="""-- Read only. After the merge: how many copies are merged, that none still shows in the feed or keeps links, and what the redirect says.
select
  (select count(*) from he_private.event_merges where undone_at is null) as merged_copies,
  (select count(*) from he_private.event_merges m join public.events e on e.id = m.merged_id where m.undone_at is null and not coalesce(e.is_hidden, false)) as copies_still_visible,
  (select count(*) from he_private.event_merges m join public.event_people p on p.event_id = m.merged_id where m.undone_at is null) as copies_with_lineup_left,
  (select count(*) from he_private.event_merges m where m.undone_at is null and public.resolve_event_id(m.merged_id) = m.keeper_id) as redirects_ok,
  (select count(*) from he_private.event_merge_runs where result like 'FAILED%' or result like 'skipped%') as groups_skipped_or_failed;
select label, result from he_private.event_merge_runs where result like 'FAILED%' or result like 'skipped%' order by id;
"""
open(OUT+'check_legacy_duplicate_merge.sql','w').write(chkf)
json.dump(plan,open(D+'plan.json','w'),indent=1,default=str)
print(len(auto),len(chk))

# ───────── report ─────────
def short(i): return i[:8]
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
    if ppl: bits.append("adds to the lineup: "+', '.join(ppl))
    if fills: bits.append("fills empty fields: "+', '.join(fills))
    if not bits: bits.append("nothing to add (the keeper already has everything)")
    copies='; '.join(f"`{c}` “{E[c]['title'][:40]}”" for c in p['copies'])
    return f"- **{p['day']} · {k['title'][:60]}** · {k['venue']} · keeper `{p['keeper']}` · merged: {copies} · {'; '.join(bits)}" + (''.join(f"\n  - note: {n}" for n in p['notes']))
rep=["# Legacy duplicate events: merge report","",
 f"Generated {__import__('datetime').datetime.now(__import__('datetime').timezone.utc).strftime('%Y-%m-%d')} from the live rows (read only). Same flyer file (exact bytes) on the same date.","",
 f"- **{len(plan)} groups, {sum(1+len(p['copies']) for p in plan)} events.** {len(auto)} groups ({sum(len(p['copies']) for p in auto)} copies) merge automatically; {len(chk)} groups ({sum(len(p['copies']) for p in chk)} copies) need your check.",
 "- Nothing is deleted. Each copy is hidden (and marked removed when the 2026-12-09 migration is in), a snapshot of its row is kept, and its old `/e/<id>` link redirects to the kept event. Undo brings every copy back exactly.",
 "- Rule for the keeper: the copy with the most complete information (a real title instead of a file name or id, venue, start and end time, lineup, ticket link, description, media); ties go to the oldest. Empty fields on the keeper are filled from the copies; a filled field is never overwritten. Lineups are combined (people the keeper already has are not duplicated).",
 "- Not applied: where a copy has a much longer description or a different ticket price, the keeper's own value stays (the copy's is kept in the snapshot). These are listed as notes.","",
 "Files: `supabase/deploy/legacy_duplicate_merge.sql` (paste first), `legacy_duplicate_merge_needs_check.sql` (optional), `legacy_duplicate_merge_undo.sql`, `check_legacy_duplicate_merge.sql` (read only).","",
 f"## Merged automatically ({len(auto)} groups)",""]
rep+= [line(p) for p in auto]
rep+=["",f"## Needs your check ({len(chk)} groups)","",
 "All three are the same night: same flyer file, same date, same venue (The Office Ultra Lounge). The only disagreement is the start time, and the flyers print no start time (only “free before 10pm / 11pm”), so I cannot tell which is right from the flyer.",""]
for p in chk:
    k=E[p['keeper']]; c=E[p['copies'][0]]
    rep.append(f"- **{p['day']} · {k['title']}** · {k['venue']}\n  - keeper `{p['keeper']}` says **{k['start_time']}**; copy `{p['copies'][0]}` “{c['title'][:40]}” says **{c['start_time']}**.\n  - difference: {'; '.join(p['issues'])}.\n  - what the optional file does: merges anyway and keeps the keeper's {k['start_time']}; the copy's time stays in its snapshot. Skip the file (or tell me the right time) if you want it the other way.")
    for n in p['notes']: rep.append(f"  - note: {n}")
rep+=["","## Other things worth knowing","",
 "- Three groups name the same place two ways (“15331 Fenkell St” vs “Club Caribbean”: same venue record and address). They are merged; the keeper's wording stays.",
 "- 2026-06-27 GOOD VYBZ ONLY: the copy was still “requested” (never approved) and the kept event is approved; the copy is hidden with the merge.",
 "- 2025-03-29 WorldNero / Aries Invasion has three rows; both copies are folded into one keeper.",
 "- Series: none of the 69 events is a series seed or a copy referenced by another event (`recurring_group_id`, `parent_legacy_id` checked), so series are unaffected.",
 "- Not read (the public key can't see them): `flyer_history` and `removed_event_copies`. The SQL moves any row in any table with a uuid `event_id` column, including those, and a row that would duplicate one the keeper already has is dropped (and remembered for undo).",
 "- Fingerprints: each keeper gets the flyer file hash (from the copy that has it, else the planned value), so the new one-live-event-per-file-and-day rule holds after the backfill. Paste order is flexible: before or after `backfill_flyer_fingerprints.sql`.",
 "- If a row is edited between this plan and the paste, that group is skipped with a message (see the result table at the end of the run); run the generator again for a fresh plan.",""]
open(os.environ.get('MERGE_REPORT',D+'legacy-duplicate-merge-report.md'),'w').write('\n'.join(rep))
