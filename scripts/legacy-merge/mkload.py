import json
import os
D=os.environ.get('MERGE_DATA','/workspace/high-energy/auth-dedup-pg/merge/').rstrip('/')+'/'
E=json.load(open(D+'events.json'))
EP=json.load(open(D+'ep1.json'))+json.load(open(D+'ep2.json'))
M=json.load(open(D+'media.json')); V=json.load(open(D+'venues.json')); P=json.load(open(D+'people.json'))
tstz={'event_date','created_at','updated_at','legacy_created_at','starts_at','ends_at','status_changed_at','recurrence_end_date'}
boolean={k for k,v in E[0].items() if isinstance(v,bool)}
js={'ticket_pricing_tiers','import_notes','legacy_extra','dominant_colors'}
ints={'share_count','recurring_day_of_week','recurring_monthly_ordinal'}
def typ(k):
    if k=='id' or k=='venue_id': return 'uuid'
    if k in tstz: return 'timestamptz'
    if k in boolean: return 'boolean'
    if k in js: return 'jsonb'
    if k in ints: return 'integer'
    if k=='ticket_price': return 'numeric'
    return 'text'
keys=sorted({k for e in E for k in e})
out=["-- load real rows (local test only)"]
for k in keys:
    if k=='id': continue
    t=typ(k)
    if k=='performers': out.append("alter table public.events alter column performers type text using performers::text;")
    out.append(f"alter table public.events add column if not exists {k} {t};")
def lit(o): return "$j$"+json.dumps(o)+"$j$::jsonb"
out.append(f"insert into public.venues (id, name, normalized_name) select id, name, normalized_name from jsonb_to_recordset({lit(V)}) as x(id uuid, name text, normalized_name text);")
out.append("alter table public.events disable trigger user;")
out.append(f"insert into public.events select * from jsonb_populate_recordset(null::public.events, {lit(E)});")
out.append("alter table public.events enable trigger user;")
out.append(f"insert into public.people (id, name, normalized_name) select id, name, normalized_name from jsonb_to_recordset({lit(P)}) as x(id uuid, name text, normalized_name text);")
out.append(f"insert into public.event_people select * from jsonb_populate_recordset(null::public.event_people, {lit(EP)});")
out.append(f"insert into public.event_media select * from jsonb_populate_recordset(null::public.event_media, {lit(M)}) on conflict do nothing;")
out.append("select count(*) as events from public.events; select count(*) as ep from public.event_people;")
open(D+'load_real.sql','w').write('\n'.join(out))
