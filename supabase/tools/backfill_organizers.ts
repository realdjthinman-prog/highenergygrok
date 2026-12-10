#!/usr/bin/env -S deno run -A
/**
 * backfill_organizers.ts — DRY RUN ONLY. Proposes organizer / entertainer changes for EXISTING events by re-reading each
 * flyer (printed text AND logos) with the same prompt, schema and confidence gate the Create Event flow now uses.
 *
 * It never writes to the database: there is no insert/update/rpc-write code in this file. It only GETs `events`,
 * `event_people` and `people` over PostgREST, calls the xAI API, and prints/saves a proposal for a human to approve.
 * Applying an approved proposal is a separate, deliberate step (not included here).
 *
 *   SUPABASE_URL=https://<ref>.supabase.co SUPABASE_KEY=<anon or service key> XAI_API_KEY=... \
 *   deno run -A supabase/tools/backfill_organizers.ts --limit 5 --only-missing-organizer --out proposals.jsonl
 *
 * Flags:
 *   --limit N                   process at most N events (default 5)
 *   --only-missing-organizer    only events that have no confirmed promoter in event_people (default: all)
 *   --ids a,b,c                 only these event ids (or id prefixes)
 *   --newest-first              default order is newest event_date first
 *   --concurrency N             parallel calls (default 3)
 *   --replay DIR                read the model output for each event from DIR/<first 8 chars of id>.json instead of calling
 *                               xAI (tests, or offline review of saved outputs). Costs nothing.
 *   --out FILE                  also write one JSON line per event
 * Cost: grok-4.3 list price, $1.25 / 1M input tokens, $2.50 / 1M output tokens (override with PRICE_IN / PRICE_OUT per 1M).
 */
import { buildPeopleOnlyRequestBody } from "../functions/_shared/analyse-flyer-prompt.ts";
import { buildRoster, DEFAULT_AUTOFILL_MIN, norm, peopleFromFlyer, type RosterEntry, rosterScores } from "../functions/_shared/organizerMarks.ts";

const args = new Map<string, string | true>();
for (let i = 0; i < Deno.args.length; i++) {
  const a = Deno.args[i];
  if (!a.startsWith("--")) continue;
  const next = Deno.args[i + 1];
  if (next && !next.startsWith("--")) { args.set(a.slice(2), next); i++; } else args.set(a.slice(2), true);
}
const num = (k: string, d: number) => Number(args.get(k)) || d;
const URL_ = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/+$/, "");
const KEY = Deno.env.get("SUPABASE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const XAI = Deno.env.get("XAI_API_KEY") ?? "";
const MODEL = Deno.env.get("GROK_MODEL") ?? "grok-4.3";
const PRICE_IN = Number(Deno.env.get("PRICE_IN") ?? 1.25), PRICE_OUT = Number(Deno.env.get("PRICE_OUT") ?? 2.5);
const replay = typeof args.get("replay") === "string" ? String(args.get("replay")) : null;
if (!URL_ || !KEY) { console.error("Set SUPABASE_URL and SUPABASE_KEY (read-only access is enough)."); Deno.exit(2); }
if (!replay && !XAI) { console.error("Set XAI_API_KEY, or use --replay DIR."); Deno.exit(2); }

const get = async (path: string) => {
  const res = await fetch(`${URL_}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
  if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`);
  return res.json();
};
const getAll = async (path: string) => {
  const out: unknown[] = [];
  for (let o = 0; ; o += 1000) {
    const rows = await get(`${path}${path.includes("?") ? "&" : "?"}limit=1000&offset=${o}`);
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
};

const events = (await getAll("events?select=id,title,event_date,flyer_url,flyer_original_url,is_hidden&is_hidden=eq.false&order=event_date.desc")) as Array<Record<string, string>>;
const links = (await getAll("event_people?select=event_id,role,status,billing_order,people(name)&order=billing_order.asc")) as Array<{ event_id: string; role: string; status: string; people: { name: string } | null }>;
// Same ranking as the edge function: people seen most often and most recently come first when the prompt list is capped.
const eventDates = new Map(events.map((e) => [e.id, e.event_date]));
const scores = rosterScores(
  ((await getAll("event_people?select=person_id,event_id&order=id.asc")) as Array<{ person_id: string; event_id: string }>)
    .filter((l) => eventDates.has(l.event_id)).map((l) => ({ person_id: l.person_id, at: eventDates.get(l.event_id) })),
  new Date(),
);
const roster = buildRoster(
  ((await getAll("people?select=id,name,aliases,primary_type,roles&order=name.asc")) as RosterEntry[]).map((p) => ({ ...p, score: scores.get(String(p.id)) ?? 0 })),
);

const byEvent = new Map<string, { promoter: string[]; entertainer: string[] }>();
for (const l of links) {
  if (!l.people?.name || l.status === "removed") continue;
  const e = byEvent.get(l.event_id) ?? { promoter: [], entertainer: [] };
  if (l.role === "promoter") e.promoter.push(l.people.name);
  if (l.role === "entertainer") e.entertainer.push(l.people.name);
  byEvent.set(l.event_id, e);
}

let todo = events.filter((e) => e.flyer_original_url || e.flyer_url);
const ids = typeof args.get("ids") === "string" ? String(args.get("ids")).split(",") : null;
if (ids) todo = todo.filter((e) => ids.some((i) => e.id.startsWith(i)));
if (args.get("only-missing-organizer")) todo = todo.filter((e) => !(byEvent.get(e.id)?.promoter.length));
const totalEligible = todo.length;
todo = todo.slice(0, num("limit", 5));

async function imageDataUrl(u: string): Promise<string> {
  const abs = u.startsWith("/") ? `https://highenergy.app${u}` : u;
  const res = await fetch(abs, { redirect: "follow" });
  if (!res.ok) throw new Error(`flyer ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return `data:${res.headers.get("content-type")?.split(";")[0] || "image/jpeg"};base64,${btoa(bin)}`;
}

async function model(ev: Record<string, string>) {
  if (replay) return { flyer: JSON.parse(await Deno.readTextFile(`${replay}/${ev.id.slice(0, 8)}.json`)), usage: null as null | { prompt_tokens: number; completion_tokens: number } };
  const body = buildPeopleOnlyRequestBody({ imageUrl: await imageDataUrl(ev.flyer_original_url || ev.flyer_url), model: MODEL, knownNames: roster.list });
  const res = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${XAI}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(120_000),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`xAI ${res.status}: ${text.slice(0, 200)}`);
  const j = JSON.parse(text);
  return { flyer: JSON.parse(j.choices[0].message.content), usage: j.usage ?? null };
}

// "same name" for the diff only (apply time uses match_entities): equal, or one contains the other (e.g. "Caribbean Cultural & Carnival" vs "... Organization")
const has = (list: string[], n: string) => list.some((x) => {
  const a = norm(x), b = norm(n);
  return a === b || (Math.min(a.length, b.length) >= 6 && (a.includes(b) || b.includes(a)));
});
const rows: Array<Record<string, unknown>> = [];
let inTok = 0, outTok = 0, withUsage = 0, ms = 0;
let next = 0;
async function worker() {
  while (next < todo.length) {
    const ev = todo[next++];
    const cur = byEvent.get(ev.id) ?? { promoter: [], entertainer: [] };
    const t0 = performance.now();
    try {
      const { flyer, usage } = await model(ev);
      ms += performance.now() - t0;
      if (usage) { inTok += usage.prompt_tokens; outTok += usage.completion_tokens; withUsage++; }
      const p = peopleFromFlyer(flyer, roster, DEFAULT_AUTOFILL_MIN);
      rows.push({
        event_id: ev.id, title: ev.title, event_date: ev.event_date?.slice(0, 10),
        current: cur,
        proposed_add: {
          organizers: p.promoters.filter((n) => !has(cur.promoter, n)),
          entertainers: p.entertainers.filter((n) => !has(cur.entertainer, n)),
        },
        needs_confirmation: { organizers: p.suggestions.promoters, entertainers: p.suggestions.entertainers },
        // informational only: this tool never proposes removing anything
        on_record_but_not_seen: { organizers: cur.promoter.filter((n) => !has(p.promoters, n)), entertainers: cur.entertainer.filter((n) => !has(p.entertainers, n)) },
        entities: p.entity_details.map((e) => ({ name: e.name, role: e.role, source: e.source, conf: e.confidence, evidence: e.evidence })),
        unresolved_marks: p.unresolved_marks,
      });
    } catch (e) {
      rows.push({ event_id: ev.id, title: ev.title, error: String((e as Error).message) });
    }
  }
}
await Promise.all(Array.from({ length: num("concurrency", 3) }, worker));
rows.sort((a, b) => String(b.event_date ?? "").localeCompare(String(a.event_date ?? "")));

for (const r of rows) console.log(JSON.stringify(r, null, 2));
if (typeof args.get("out") === "string") await Deno.writeTextFile(String(args.get("out")), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

const n = rows.filter((r) => !r.error).length;
const perCall = withUsage ? (inTok * PRICE_IN + outTok * PRICE_OUT) / 1e6 / withUsage : null;
const avgSec = n ? ms / 1000 / n : null;
console.error(`\nDRY RUN: ${rows.length} events processed (${rows.length - n} errors), ${totalEligible} eligible, ${events.length} total. Nothing was written.`);
if (perCall !== null) {
  console.error(`Measured: ${(inTok / withUsage) | 0} in + ${(outTok / withUsage) | 0} out tokens per flyer = $${perCall.toFixed(4)} each; all ${totalEligible} eligible ≈ $${(perCall * totalEligible).toFixed(2)}; ${avgSec!.toFixed(1)}s per call, ≈ ${((avgSec! * totalEligible) / num("concurrency", 3) / 60).toFixed(0)} min at concurrency ${num("concurrency", 3)}.`);
} else console.error("(replay mode: no token usage, so no cost figure)");
