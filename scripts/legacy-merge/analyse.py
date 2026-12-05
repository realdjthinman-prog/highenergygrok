import json, re, collections, difflib, datetime
import os
D=os.environ.get('MERGE_DATA','/workspace/high-energy/auth-dedup-pg/merge/').rstrip('/')+'/'
E={e['id']:e for e in json.load(open(D+'events.json'))}
fp={o['id']:o['fp'] for o in json.load(open(D+'fps.json'))}
EP=json.load(open(D+'ep1.json'))+json.load(open(D+'ep2.json'))
MEDIA=json.load(open(D+'media.json'))
P={p['id']:p for p in json.load(open(D+'people.json'))}
by=collections.defaultdict(list)
for x in EP: by[x['event_id']].append(x)
mby=collections.Counter(m['event_id'] for m in MEDIA)

def empty(v): return v is None or v=='' or v==[] or v=={}
UUIDT=re.compile(r'^[0-9a-f]{8}[ -][0-9a-f]{4}[ -][0-9a-f]{4}[ -][0-9a-f]{4}[ -][0-9a-f]{12}( \d+)?$',re.I)
FILET=re.compile(r'^(img|photo|image|screenshot|dsc|pxl)[ _-]?\d',re.I)
WEAK=re.compile(r'^(\d+\w{0,2}( \d+)?|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$',re.I)
def title_kind(t):
    t=(t or '').strip()
    if not t: return 'empty'
    if UUIDT.match(t): return 'junk'
    if FILET.match(t): return 'junk'
    if WEAK.match(t): return 'weak'
    return 'ok'
def norm_time(t):
    if t is None: return None
    s=str(t).strip().lower()
    m=re.match(r'^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$',s)
    if not m: return None   # '', '-', 'tbd', ...
    h,mi,ap=int(m[1]),int(m[2]),m[3]
    if ap=='pm' and h<12: h+=12
    if ap=='am' and h==12: h=0
    return h*60+mi
def hhmm(m): return None if m is None else '%02d:%02d'%(m//60,m%60)
def real_time(t): return norm_time(t) is not None
def nv(v): return re.sub(r'[^a-z0-9]','',(v or '').lower().replace('&','and'))
def venue_same(a,b):
    x,y=nv(a),nv(b)
    if not x or not y: return True
    if x in y or y in x: return True
    return difflib.SequenceMatcher(None,x,y).ratio()>=0.8
def ntitle(t): return set(re.findall(r'[a-z0-9]+',(t or '').lower()))
def title_same(a,b):
    ka,kb=title_kind(a),title_kind(b)
    if ka!='ok' or kb!='ok': return True
    x,y=ntitle(a),ntitle(b)
    if nv(a) in nv(b) or nv(b) in nv(a): return True
    if difflib.SequenceMatcher(None,nv(a),nv(b)).ratio()>=0.8: return True
    j=len(x&y)/max(1,len(x|y)); return j>=0.5
def lineup(i,role='entertainer'): return {x['person_id'] for x in by[i] if x['role']==role}
def score(i):
    e=E[i]; s=0
    s+= {'ok':40,'weak':10}.get(title_kind(e['title']),0)
    s+=10*(not empty(e['venue']))+3*(not empty(e['venue_address']))
    s+=10*real_time(e['start_time'])+8*real_time(e['end_time'])
    s+=min(len(by[i]),10)+ (8 if by[i] else 0)
    s+=5*(not empty(e['ticket_url']))+min(len(e['description'] or ''),300)/30
    s+=5*(mby[i]>0)
    for k in ('ticket_price','promoter','performers','category','special_details','recurring_group_id','venue_id'):
        s+=2*(not empty(e[k]))
    return s
def order_key(i): return (-score(i),E[i]['created_at'],E[i]['legacy_created_at'] or '',i)

g=collections.defaultdict(list)
for i,e in E.items():
    if i in fp: g[(fp[i]['sha256'],e['event_date'][:10])].append(i)
groups=[sorted(v,key=order_key) for v in g.values() if len(v)>1]
groups.sort(key=lambda v:(E[v[0]]['event_date'],v[0]))
FILLED_IGNORE={'id','slug','legacy_id','created_at','updated_at','created_by','legacy_created_by','legacy_created_at','status','is_hidden','main_page_status','import_notes','legacy_extra','share_count','event_date','flyer_url','is_discontinued','status_changed_at','ticketing_mode','is_featured','needs_review','parent_legacy_id','event_tz','flyer_media_type','flyer_media_url'}
def issues(keeper,copy):
    a,b=E[keeper],E[copy]; out=[]
    sa,sb=norm_time(a['start_time']),norm_time(b['start_time'])
    if sa is not None and sb is not None and sa!=sb: out.append(f"start time: {hhmm(sa)} vs {hhmm(sb)}")
    ea,eb=norm_time(a['end_time']),norm_time(b['end_time'])
    if ea is not None and eb is not None and ea!=eb: out.append(f"end time: {hhmm(ea)} vs {hhmm(eb)}")
    same_rec=bool(a['venue_id']) and a['venue_id']==b['venue_id']
    def street(x): return nv((x or '').split(',')[0]).replace('avenue','ave').replace('street','st')
    same_addr=bool(street(a['venue_address'])) and street(a['venue_address'])==street(b['venue_address'])
    ven_ok= venue_same(a['venue'],b['venue']) or same_rec or same_addr
    if not ven_ok: out.append(f"venue: '{a['venue']}' vs '{b['venue']}'")
    elif a['venue_id'] and b['venue_id'] and not same_rec and not same_addr and not venue_same(a['venue'],b['venue']): out.append('venue record differs')
    if not title_same(a['title'],b['title']): out.append(f"title: '{a['title']}' vs '{b['title']}'")
    la,lb=lineup(keeper),lineup(copy)
    if len(la)>=2 and len(lb)>=2 and len(la&lb)/min(len(la),len(lb))<0.5: out.append(f"lineup: only {len(la&lb)} shared of {len(la)} and {len(lb)}")
    for k in ('status','is_hidden','is_discontinued'):
        if a[k]!=b[k]: out.append(f"{k}: {a[k]} vs {b[k]}")
    return out
def notes(keeper,copy):
    a,b=E[keeper],E[copy]; n=[]
    if not empty(a['ticket_price']) and not empty(b['ticket_price']) and a['ticket_price']!=b['ticket_price']: n.append(f"ticket price differs (kept {a['ticket_price']:g}, copy {b['ticket_price']:g})")
    if len(b['description'] or '')>=2*max(40,len(a['description'] or '')): n.append(f"copy has a much longer description ({len(b['description'])} vs {len(a['description'] or '')} chars; kept the keeper's, copy kept in the snapshot)")
    if not empty(a['ticket_url']) and not empty(b['ticket_url']) and a['ticket_url']!=b['ticket_url']: n.append('ticket link differs (kept keeper)')
    if a['main_page_status']!=b['main_page_status']: n.append(f"main page status: keeper {a['main_page_status']}, copy {b['main_page_status']} (the copy is hidden)")
    if not venue_same(a['venue'],b['venue']): n.append(f"venue text differs but it is the same place (same venue record / address): '{a['venue']}' vs '{b['venue']}'")
    return n
def fill_fields(keeper,copies):
    f={}
    cur=dict(E[keeper])
    for c in copies:
        for k,v in E[c].items():
            if k in FILLED_IGNORE or k in f: continue
            kv=cur.get(k)
            if k in('start_time','end_time'):
                if not real_time(kv) and real_time(v): f[k]=v; cur[k]=v
                continue
            if k=='title':
                if title_kind(kv) in('junk','empty') and title_kind(v)=='ok': f[k]=v; cur[k]=v
                continue
            if empty(kv) and not empty(v): f[k]=v; cur[k]=v
    return f
def ppl_plan(keeper,copies):
    have={(x['person_id'],x['role']) for x in by[keeper]}; moved=drop=0
    for c in copies:
        for x in by[c]:
            k=(x['person_id'],x['role'])
            if k in have: drop+=1
            else: have.add(k); moved+=1
    return moved,drop
def guard(i):
    import hashlib
    e=E[i]; parts=[e['title'],e['venue'],e['start_time'],e['end_time'],e['description'],e['ticket_url'],e['flyer_url'],e['legacy_id'],e['event_date'][:10]]
    return hashlib.md5('|'.join(p for p in parts if p is not None).encode()).hexdigest()
plan=[]
for grp in groups:
    k,cs=grp[0],grp[1:]
    iss=[]; nts=[]
    for c in cs:
        iss+= [f"{E[c]['title'][:30]!r}: {x}" if len(cs)>1 else x for x in issues(k,c)]
        nts+=notes(k,c)
    # compare copies among themselves too (3-member group)
    if len(cs)>1:
        for x in range(len(cs)):
            for y in range(x+1,len(cs)):
                iss+= [f"copies {E[cs[x]]['title'][:20]!r} vs {E[cs[y]]['title'][:20]!r}: {z}" for z in issues(cs[x],cs[y]) if z.split(':')[0] in('start time','end time','venue','lineup')]
    f=fill_fields(k,cs); mv,dr=ppl_plan(k,cs)
    iss=sorted(set(iss))
    # User 2026-12-05: same date = same event. These three flyers print no start time (only a "free before" window),
    # so the disagreeing times were inferred and must be cleared on the keeper (both old times stay in the snapshots).
    clear_start=False
    time_only=iss and all(x.split(':',1)[0].endswith('start time') or x.startswith('start time') for x in iss)
    if time_only:
        nts.append("flyer prints no start time (only a ticket window); both copies had inferred times, so the kept event's start time is cleared")
        for x in iss: nts.append('cleared inferred start time: '+x)
        iss=[]; clear_start=True
    plan.append(dict(day=E[k]['event_date'][:10],keeper=k,copies=cs,issues=iss,notes=nts,filled=f,people_moved=mv,people_dropped=dr,
        guards={i:guard(i) for i in grp},fp=fp[k],keeper_title=E[k]['title'],venue=E[k]['venue'],clear_start=clear_start))
json.dump(plan,open(D+'plan.json','w'),indent=1,default=str)
if __name__=='__main__':
    ok=[p for p in plan if not p['issues']]; chk=[p for p in plan if p['issues']]
    print(len(plan),'auto',len(ok),'check',len(chk))
    for p in plan:
        print(p['day'],p['keeper'][:8],repr(p['keeper_title'][:34]),'<-',[c[:8] for c in p['copies']],'fill',list(p['filled']),'ppl',p['people_moved'],p['people_dropped'])
        for x in p['issues']: print('     !!',x)
        for x in p['notes']: print('     ..',x)
