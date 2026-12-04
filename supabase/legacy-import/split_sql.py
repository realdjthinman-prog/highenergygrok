#!/usr/bin/env python3
"""Split a big generated seed .sql (multi-row INSERT ... ON CONFLICT statements) into parts of at most N KB for the Supabase SQL editor.
Every part is wrapped in begin/commit and is safe to run on its own and in order. Rows are never cut in half; a statement that is too
big is split into several INSERTs with the same header and ON CONFLICT clause.
Usage: split_sql.py seed.sql OUT_DIR [--prefix he_seed] [--max-kb 380]
Real data goes in OUT_DIR; keep OUT_DIR outside the git repo."""
import argparse, os, re, sys

ap = argparse.ArgumentParser()
ap.add_argument('src'); ap.add_argument('out')
ap.add_argument('--prefix', default='seed_part'); ap.add_argument('--max-kb', type=int, default=380)
a = ap.parse_args()
budget = a.max_kb * 1024 - 200      # room for begin/commit + comments

lines = open(a.src, encoding='utf-8').read().split('\n')
stmts = []      # each: ('raw', text) or ('insert', header, rows[], footer)
i = 0
comment_buf = []
while i < len(lines):
    ln = lines[i]
    s = ln.strip()
    if s == '' or s.lower() in ('begin;', 'commit;'):
        i += 1; continue
    if s.startswith('--'):
        comment_buf.append(ln); i += 1; continue
    # a statement: read until a line that ends with ';' (outside the rows we rely on the generator: one statement per ';' line end)
    start = i
    if re.match(r'(?i)^insert into ', s):
        header = [ln]
        while not header[-1].rstrip().lower().endswith('values'):
            i += 1; header.append(lines[i])
        i += 1
        rows = []
        while lines[i].startswith('('):
            rows.append(lines[i]); i += 1
        footer = []
        while True:
            footer.append(lines[i])
            if lines[i].rstrip().endswith(';'): i += 1; break
            i += 1
        # strip the trailing ',' of rows
        rows = [r[:-1] if r.endswith(',') else r for r in rows]
        stmts.append(('insert', comment_buf, '\n'.join(header), rows, '\n'.join(footer)))
    else:
        buf = [ln]
        while not buf[-1].rstrip().endswith(';'):
            i += 1; buf.append(lines[i])
        i += 1
        stmts.append(('raw', comment_buf, '\n'.join(buf)))
    comment_buf = []

parts = [[]]; size = 0
def add(text):
    global size
    b = len(text.encode('utf-8')) + 1
    if size + b > budget and parts[-1]:
        parts.append([]); size = 0
    parts[-1].append(text); size += b
for st in stmts:
    if st[0] == 'raw':
        add('\n'.join(st[1] + [st[2]]))
    else:
        _, com, header, rows, footer = st
        fixed = len((header + '\n' + footer).encode('utf-8')) + 2
        cur = []; cur_sz = fixed
        first = True
        for r in rows:
            rb = len(r.encode('utf-8')) + 2
            if cur and (size + cur_sz + rb > budget):
                # flush current chunk into this part, start a new part
                add(('\n'.join(com) + '\n' if first and com else '') + header + '\n' + ',\n'.join(cur) + '\n' + footer)
                first = False
                parts.append([]); size = 0
                cur = []; cur_sz = fixed
            cur.append(r); cur_sz += rb
        if cur:
            add(('\n'.join(com) + '\n' if first and com else '') + header + '\n' + ',\n'.join(cur) + '\n' + footer)

os.makedirs(a.out, exist_ok=True)
for f in os.listdir(a.out):
    if f.startswith(a.prefix) and f.endswith('.sql'): os.remove(os.path.join(a.out, f))
n = len(parts)
for k, p in enumerate(parts, 1):
    name = os.path.join(a.out, f'{a.prefix}_part{k:02d}_of_{n:02d}.sql')
    with open(name, 'w', encoding='utf-8') as f:
        f.write(f'-- {a.prefix} part {k} of {n}. Run the parts in order, one at a time. Safe to re-run.\nbegin;\n\n')
        f.write('\n\n'.join(p)); f.write('\n\ncommit;\n')
    print(f'{os.path.getsize(name):>8}  {name}')
