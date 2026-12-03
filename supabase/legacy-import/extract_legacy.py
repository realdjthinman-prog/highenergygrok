#!/usr/bin/env python3
"""Read-only extraction of legacy people/venues data from a pg_dump *plain SQL* backup (COPY or INSERT format).

    python3 extract_legacy.py backup.sql OUTDIR [--events-json events.json] [--event-media-json event_media.json]

Writes (never touches any database):
  inventory.csv                       every table found: name, columns, row count
  artists.csv event_artists.csv venues.csv flyer_corrections.csv
  events.csv event_media.csv          ALL columns of the legacy events / event_media tables (sensitive columns dropped)
  events_promoter_distinct.csv        value,count   (events.promoter)
  events_performers_distinct.csv      value,count   (events.performers, raw string/JSON text)
  legacy_staging.sql                  INSERTs into legacy.raw (jsonb rows) for the SQL loaders in this folder
  legacy_staging_partNN.sql           same content split into <=400 KB files (paste one at a time in the SQL editor)
Table names are matched loosely (case, underscores): artists/entertainers, event_artists/eventArtists, venues,
flyer_corrections/flyerCorrections. Anything else that looks person-related (promoters, hosts, organizations) is
exported too (extra_<table>.csv + staged) so nothing is silently lost.
--events-json / --event-media-json replace the table taken from the SQL dump (a JSON list of row objects, or
{"events": [...]}); the dump is still used for every other table. Columns that hold secrets or personal data
(password_hash, email, phone, scanner_pin, tokens, ip addresses ...) are never written to CSV or staging.
Standard library only.
"""
import csv, json, re, sys, os
from collections import Counter, OrderedDict

TARGETS = {
    'artists': {'artists', 'artist', 'entertainers', 'entertainer', 'people', 'djs'},
    'event_artists': {'eventartists', 'eventartist', 'evententertainers', 'eventperformers', 'eventpeople'},
    'venues': {'venues', 'venue'},
    'flyer_corrections': {'flyercorrections', 'flyercorrection', 'corrections'},
    'events': {'events', 'event'},
}
TARGETS['event_media'] = {'eventmedia'}
EXTRA = {'promoters', 'promoter', 'hosts', 'host', 'organizations', 'organization', 'sponsors',
         'flyerhistory', 'eventgenres'}
REDACT = {'passwordhash', 'email', 'phone', 'scannerpin', 'approvaltoken', 'sessionid', 'ipaddress', 'token',
          'metaaccesstoken', 'stripecustomerid', 'birthday', 'useragent'}

def norm(s): return re.sub(r'[^a-z0-9]', '', s.lower())
def ident(s): return s.strip().strip('"')
def base(name): return ident(name.split('.')[-1])

COPY_UNESC = {'t': '\t', 'n': '\n', 'r': '\r', 'b': '\b', 'f': '\f', 'v': '\v', '\\': '\\'}
def copy_field(f):
    if f == '\\N': return None
    if '\\' not in f: return f
    out, i = [], 0
    while i < len(f):
        c = f[i]
        if c == '\\' and i + 1 < len(f):
            out.append(COPY_UNESC.get(f[i + 1], f[i + 1])); i += 2
        else:
            out.append(c); i += 1
    return ''.join(out)

def parse_values(s):
    """Parse the text after VALUES: one or more (v, v, ...) tuples with SQL literals."""
    rows, i, n = [], 0, len(s)
    while i < n:
        while i < n and s[i] in ' \t\r\n,': i += 1
        if i >= n or s[i] == ';': break
        if s[i] != '(': raise ValueError('bad VALUES near: ' + s[i:i + 40])
        i += 1; row = []
        while True:
            while s[i] in ' \t\r\n': i += 1
            if s[i] == "'":
                i += 1; buf = []
                while True:
                    j = s.index("'", i)
                    buf.append(s[i:j])
                    if j + 1 < n and s[j + 1] == "'": buf.append("'"); i = j + 2
                    else: i = j + 1; break
                v = ''.join(buf).replace('\\\\', '\\') if False else ''.join(buf)
                row.append(v)
            elif s[i] == 'E' and s[i + 1] == "'":
                i += 2; buf = []
                while True:
                    c = s[i]
                    if c == '\\': buf.append(COPY_UNESC.get(s[i + 1], s[i + 1])); i += 2
                    elif c == "'":
                        if s[i + 1] == "'": buf.append("'"); i += 2
                        else: i += 1; break
                    else: buf.append(c); i += 1
                row.append(''.join(buf))
            else:
                m = re.match(r"[^,)]+", s[i:]); tok = m.group(0).strip(); i += len(m.group(0))
                if tok.upper() == 'NULL': row.append(None)
                else:
                    # ::casts on literals e.g. '...'::jsonb are not expected here; keep raw token
                    row.append(tok)
            while s[i] in ' \t\r\n': i += 1
            if s[i] == ',': i += 1; continue
            if s[i] == ')': i += 1; break
            raise ValueError('bad tuple near: ' + s[i:i + 40])
        rows.append(row)
    return rows

def main():
    args = sys.argv[1:]
    json_over = {}
    for flag, name in (('--events-json', 'events'), ('--event-media-json', 'event_media')):
        if flag in args:
            i = args.index(flag); json_over[name] = args[i + 1]; del args[i:i + 2]
    src, out = args[0], args[1]
    os.makedirs(out, exist_ok=True)
    tables = OrderedDict()   # name -> {'cols': [...], 'rows': [...]}
    created_cols = {}
    mode, cur, ins_buf, ins_head = None, None, '', None
    with open(src, encoding='utf-8', errors='replace', newline='') as fh:
        for line in fh:
            line = line.rstrip('\r\n')
            if mode == 'copy':
                if line == '\\.': mode = None; continue
                t = tables[cur]; vals = [copy_field(x) for x in line.split('\t')]
                if len(vals) == len(t['cols']): t['rows'].append(vals)
                continue
            if mode == 'create':
                if line.startswith(')'): mode = None; continue
                m = re.match(r'\s+("[^"]+"|[A-Za-z_][\w$]*)\s+\S', line)
                if m and not re.match(r'\s+(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)\b', line, re.I):
                    created_cols[cur].append(ident(m.group(1)))
                continue
            if mode == 'insert':
                ins_buf += '\n' + line
                if line.rstrip().endswith(';'):
                    name, cols = ins_head
                    t = tables.setdefault(name, {'cols': cols, 'rows': []})
                    t['rows'].extend(parse_values(ins_buf.split('VALUES', 1)[1] if 'VALUES' in ins_buf else ins_buf))
                    mode = None
                continue
            m = re.match(r'CREATE TABLE (?:IF NOT EXISTS )?([\w."$]+)\s*\(', line)
            if m:
                cur = base(m.group(1)); created_cols[cur] = []
                if line.rstrip().endswith(';'):      # single-line CREATE TABLE t (a int, b text);
                    inner = line[line.index('(') + 1:line.rindex(')')]
                    created_cols[cur] = [ident(x.strip().split()[0]) for x in re.split(r',\s*(?![^()]*\))', inner)
                                         if x.strip() and not re.match(r'(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)\b', x.strip(), re.I)]
                else: mode = 'create'
                continue
            m = re.match(r'COPY ([\w."$]+)\s*\((.*?)\)\s+FROM stdin;', line)
            if m:
                cur = base(m.group(1)); cols = [ident(c) for c in m.group(2).split(',')]
                tables.setdefault(cur, {'cols': cols, 'rows': []}); mode = 'copy'; continue
            m = re.match(r'INSERT INTO ([\w."$]+)\s*(?:\((.*?)\))?\s*VALUES', line, re.I)
            if m:
                name = base(m.group(1)); cols = [ident(c) for c in m.group(2).split(',')] if m.group(2) else created_cols.get(name, [])
                ins_head = (name, cols); ins_buf = line
                if line.rstrip().endswith(';'):
                    t = tables.setdefault(name, {'cols': cols, 'rows': []})
                    t['rows'].extend(parse_values(line.split('VALUES', 1)[1]))
                else: mode = 'insert'
    for n_, c in created_cols.items():
        tables.setdefault(n_, {'cols': c, 'rows': []})
    for name, path in json_over.items():          # alternative inputs: events.json / event_media.json
        data = json.load(open(path, encoding='utf-8'))
        if isinstance(data, dict): data = data.get(name) or next((v for v in data.values() if isinstance(v, list)), [])
        cols = list(OrderedDict((k, 1) for r in data for k in r))
        tables[name] = {'cols': cols, 'rows': [[None if r.get(c) is None else (r[c] if isinstance(r[c], str) else json.dumps(r[c]) if isinstance(r[c], (dict, list)) else str(r[c])) for c in cols] for r in data]}
        print('using %s from %s (%d rows)' % (name, path, len(data)))

    def write_csv(path, cols, rows):
        with open(os.path.join(out, path), 'w', newline='', encoding='utf-8') as f:
            w = csv.writer(f); w.writerow(cols); w.writerows(['' if v is None else v for v in r] for r in rows)

    with open(os.path.join(out, 'inventory.csv'), 'w', newline='') as f:
        w = csv.writer(f); w.writerow(['table', 'rows', 'columns'])
        for n_, t in tables.items(): w.writerow([n_, len(t['rows']), ' | '.join(t['cols'])])

    staged, picked = [], {}
    for n_, t in tables.items():
        k = norm(n_)
        target = next((tg for tg, names in TARGETS.items() if k in names), None)
        if target is None and k in EXTRA: target = 'extra_' + n_
        if target is None: continue
        if target in picked and target in TARGETS:   # second table claims same role: keep the one with more rows
            if len(t['rows']) <= len(tables[picked[target]]['rows']): continue
        picked[target] = n_
    summary = {}
    for target, n_ in picked.items():
        t = tables[n_]
        keep = [i for i, c in enumerate(t['cols']) if norm(c) not in REDACT]
        t = {'cols': [t['cols'][i] for i in keep], 'rows': [[r[i] for i in keep] for r in t['rows']]}
        dropped = [c for c in tables[n_]['cols'] if norm(c) in REDACT]
        if dropped: print('  (not exported from %s: %s)' % (n_, ', '.join(dropped)))
        if target == 'events':
            cols, rows = t['cols'], t['rows']
            for key, names in (('promoter', {'promoter', 'promoters'}), ('performers', {'performers', 'entertainers'})):
                idx = next((i for i, c in enumerate(cols) if norm(c) in names), None)
                if idx is not None:
                    cnt = Counter(r[idx] for r in rows if r[idx] not in (None, ''))
                    with open(os.path.join(out, f'events_{key}_distinct.csv'), 'w', newline='', encoding='utf-8') as f:
                        w = csv.writer(f); w.writerow(['value', 'count']); w.writerows(cnt.most_common())
            write_csv('events.csv', cols, rows); tbl = 'events'
        else:
            cols, rows = t['cols'], t['rows']; tbl = target
            write_csv(f'{target}.csv' if not target.startswith('extra_') else f'{target}.csv', cols, rows)
        summary[tbl] = (n_, len(rows), cols)
        srows, scols = rows, cols
        if norm(n_) == 'eventgenres' and 'event_id' in cols and 'genre' in cols:
            # staged as one row per event (genres array) to keep the staging files small; the CSV keeps every row
            ie, ig = cols.index('event_id'), cols.index('genre')
            agg = OrderedDict()
            for r in rows:
                if r[ig]: agg.setdefault(r[ie], [])
                if r[ig] and r[ig] not in agg[r[ie]]: agg[r[ie]].append(r[ig])
            scols = ['event_id', 'genres']; srows = [[k, json.dumps(v)] for k, v in agg.items()]
        for i, r in enumerate(srows, 1):
            d = dict(zip(scols, r))
            if 'genres' in d: d['genres'] = json.loads(d['genres'])
            staged.append((tbl, i, json.dumps(d, ensure_ascii=False)))

    # legacy_staging.sql (everything) + legacy_staging_partNN.sql (<= ~400 KB each, for the SQL editor's paste limit).
    # Part 1 starts with the DELETE of the staged tables; every part is its own transaction and safe to re-run.
    header = '-- Generated by extract_legacy.py from the legacy backup. Run AFTER 00_legacy_schema.sql. Safe to re-run.\n'
    delete = ('delete from legacy.raw where tbl in (%s);\n' % ', '.join("'%s'" % t for t in summary)) if summary else ''
    stmts = []
    for i in range(0, len(staged), 100):
        chunk = staged[i:i + 100]
        for _, _, js in chunk: assert '$j$' not in js
        stmts.append('insert into legacy.raw (tbl, row_no, data) values\n' +
                     ',\n'.join("('%s', %d, $j$%s$j$::jsonb)" % c for c in chunk) +
                     '\non conflict (tbl, row_no) do update set data = excluded.data;\n')
    with open(os.path.join(out, 'legacy_staging.sql'), 'w', encoding='utf-8') as f:
        f.write(header + 'begin;\n' + delete + ''.join(stmts) + 'commit;\n')
    parts, cur_, size = [], [], 0
    for st in stmts:
        if cur_ and size + len(st) > 400_000: parts.append(cur_); cur_, size = [], 0
        cur_.append(st); size += len(st)
    if cur_ or not parts: parts.append(cur_)
    for old in os.listdir(out):
        if re.match(r'legacy_staging_part\d+\.sql$', old): os.remove(os.path.join(out, old))
    for n_, part in enumerate(parts, 1):
        with open(os.path.join(out, 'legacy_staging_part%02d.sql' % n_), 'w', encoding='utf-8') as f:
            f.write(header + 'begin;\n' + (delete if n_ == 1 else '') + ''.join(part) + 'commit;\n')
    print('staging: legacy_staging.sql + %d part file(s)' % len(parts))
    print('tables found: %d (see inventory.csv)' % len(tables))
    for tbl, (n_, nrows, cols) in summary.items():
        print(f'  {tbl:18s} <- {n_:25s} {nrows:7d} rows  cols: {", ".join(cols)}')
    missing = [t for t in TARGETS if t not in summary and t != 'events'] + ([] if 'events' in summary else ['events'])
    if missing: print('NOT FOUND in backup: ' + ', '.join(missing))

if __name__ == '__main__':
    main()
