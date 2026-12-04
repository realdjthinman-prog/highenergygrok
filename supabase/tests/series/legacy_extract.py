# Pull the events / event_participants / venues / users tables out of the old site's pg_dump into schema "legacy"
# (every column as text). Usage: python3 legacy_extract.py backup.sql > legacy.sql
import re, sys
want = {'events', 'event_participants', 'venues', 'users'}
src = open(sys.argv[1], encoding='utf-8').read().split('\n')
out = ['drop schema if exists legacy cascade;', 'create schema legacy;']
i = 0
while i < len(src):
    m = re.match(r'^COPY public\.(\w+) \((.*)\) FROM stdin;$', src[i])
    if m and m.group(1) in want:
        t, cols = m.group(1), [c.strip() for c in m.group(2).split(',')]
        out.append(f'create table legacy.{t} (' + ', '.join(f'"{c}" text' for c in cols) + ');')
        out.append(f'COPY legacy.{t} (' + ', '.join(f'"{c}"' for c in cols) + ') FROM stdin;')
        i += 1
        while src[i] != '\\.':
            out.append(src[i]); i += 1
        out.append('\\.')
    i += 1
sys.stdout.write('\n'.join(out) + '\n')
