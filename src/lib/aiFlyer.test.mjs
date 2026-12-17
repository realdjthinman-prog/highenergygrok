// The "AI flyer" tag (src/lib/aiFlyer.js): where it is read from, how Create / Edit / Re-read save it, the designer's context, and the
// staged SQL (supabase/deploy/ai-flyer). Before that SQL the tag lives in primary_extracted only; nothing here may need the new columns.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { aiFlyerOf, aiMarkFromAnalysis, generatedMark, withAiFlyer, rereadMark, aiBadgeTitle } from './aiFlyer.js'
import { designReplaceArgs } from './aiFlyerSave.js'
import { designContext, designSummary, designBlocker } from './flyerDesignContext.js'
import { rereadPayload } from './reread.js'
import { DESIGN_PRESET_KEYS } from './flyerDesignerPresets.js'
import { EVENT_COLUMNS } from './eventColumns.js'

// ---- reading the tag
assert.equal(aiFlyerOf(null), null)
assert.equal(aiFlyerOf({ id: 1 }), null, 'no tag, no columns (before the SQL) -> nothing, no error')
assert.equal(aiFlyerOf({ primary_extracted: null }), null)
assert.equal(aiFlyerOf({ primary_extracted: 'x' }), null)
assert.deepEqual(aiFlyerOf({ primary_extracted: { ai_flyer: { is_ai: true, source: 'generated', preset: 'club-neon' } } }), { is_ai: true, source: 'generated', preset: 'club-neon' })
assert.deepEqual(aiFlyerOf({ primary_extracted: { ai_flyer: { is_ai: true, source: 'weird' } } }), { is_ai: true, source: 'detected' })
assert.equal(aiFlyerOf({ primary_extracted: { ai_flyer: { is_ai: 'true' } } }), null, 'only a real true counts')
assert.equal(aiFlyerOf({ flyer_is_ai: false, primary_extracted: { ai_flyer: { is_ai: true } } }), null, 'after the SQL the column wins')
assert.deepEqual(aiFlyerOf({ flyer_is_ai: true, flyer_ai_source: 'generated' }), { is_ai: true, source: 'generated' })
assert.equal(aiFlyerOf({ primary_media_applied: true, primary_extracted: { ai_flyer: { is_ai: true } } }), null, 'a chosen cover is another flyer')
assert.match(aiBadgeTitle({ source: 'generated' }), /designed with AI/)
assert.match(aiBadgeTitle({ source: 'detected' }), /looks AI-generated/)

// ---- saving it
assert.deepEqual(aiMarkFromAnalysis({ is_ai_flyer: true }), { is_ai: true, source: 'detected' })
assert.equal(aiMarkFromAnalysis({ is_ai_flyer: false }), null)
assert.equal(aiMarkFromAnalysis({}), null, 'analyse-flyer before its redeploy: no key -> no tag')
assert.deepEqual(generatedMark('luxury-gold'), { is_ai: true, source: 'generated', preset: 'luxury-gold' })
const ex = { event: { title: 'x' }, people: [], ai_meta: { a: 1 } }
assert.deepEqual(withAiFlyer(ex, generatedMark('day-party')), { ...ex, ai_flyer: { is_ai: true, source: 'generated', preset: 'day-party' } })
assert.deepEqual(withAiFlyer({ ...ex, ai_flyer: { is_ai: true, source: 'generated' } }, null), ex, 'a non-AI flyer carries no tag: replacing the main flyer clears it')
assert.deepEqual(withAiFlyer(null, null), {})
assert.ok(!('ai_flyer' in ex), 'the input is not changed')

// ---- re-reading the same file
const gen = { is_ai: true, source: 'generated' }, det = { is_ai: true, source: 'detected' }
assert.deepEqual(rereadMark(gen, { is_ai_flyer: false }), gen, 'a designed flyer stays designed')
assert.deepEqual(rereadMark(null, { is_ai_flyer: true }), det)
assert.equal(rereadMark(det, { is_ai_flyer: false }), null, 'a fresh "not AI" read clears a detection')
assert.deepEqual(rereadMark(det, {}), det, 'an answer without the key keeps the tag')
assert.deepEqual(rereadPayload({ title: 'A' }, gen).p_extracted.ai_flyer, gen)
assert.ok(!('ai_flyer' in rereadPayload({ title: 'A' }).p_extracted), 'no tag, none added')
assert.deepEqual(rereadPayload({ title: 'A', is_ai_flyer: true }).p_extracted.ai_flyer, det)

// ---- Edit: "Use as main flyer"
const ev = { id: '00000000-0000-4000-a000-00000000000e', title: 'Night', venue: 'Club', event_date: '2027-02-14' }
const design = { url: 'https://media.example/u/x/ai-flyer-night.jpg', key: 'u/x/ai-flyer-night.jpg', preset: 'club-neon' }
const { args, media } = designReplaceArgs(ev, design, { sha256: 'abc' })
assert.deepEqual(args.p_choice, { action: 'replace_primary', event_id: ev.id }, 'the same submit_flyer choice as /create?event=<id> Replace main flyer')
assert.deepEqual(Object.keys(args.p_event).sort(), ['flyer_url', 'storage_paths', 'title'], 'only the title: no other detail of the event can change')
assert.equal(args.p_event.flyer_url, design.url)
assert.deepEqual(args.p_fp.storage_paths, [design.key]); assert.equal(args.p_fp.sha256, 'abc'); assert.equal(args.p_fp.flyer_media_type, 'image')
assert.deepEqual(args.p_extracted.ai_flyer, { is_ai: true, source: 'generated', preset: 'club-neon' })
assert.deepEqual(args.p_people, []); assert.equal(args.p_venue, null)
assert.equal(media.flyer_url, design.url)
assert.throws(() => designReplaceArgs(ev, {}), /Nothing/)

// ---- designer context (auto-filled from the event)
const ctx = designContext({
  form: { title: ' Afro Brunch ', event_date: '2027-02-14', start_time: '14:00', venue: 'The Loft', city: 'Detroit', dress_code: 'All white' },
  cats: { genres: ['afrobeats', 'r-and-b'], occasions: ['valentines-day'], themes: ['all-white'] },
  catMeta: { genres: [{ slug: 'afrobeats', label: 'Afrobeats' }], occasions: [{ slug: 'valentines-day', label: "Valentine's Day" }], themes: [] },
  lineup: [{ name: 'DJ Thinman' }, 'DJ Benga', ''], preset: 'all-white', note: '  roses ', eventId: ev.id,
})
assert.equal(ctx.title, 'Afro Brunch')
assert.deepEqual(ctx.genres, ['Afrobeats', 'r and b'], 'labels from the category lists, words from the slug otherwise')
assert.deepEqual(ctx.occasions, ["Valentine's Day"]); assert.deepEqual(ctx.themes, ['all white'])
assert.deepEqual(ctx.lineup, ['DJ Thinman', 'DJ Benga'])
assert.equal(ctx.note, 'roses'); assert.equal(ctx.event_id, ev.id); assert.equal(ctx.preset, 'all-white')
assert.deepEqual(designContext({ form: { title: 'X' }, genreTags: ['house'] }).genres, ['house'], 'free-text genre tags when no categories')
assert.ok(!('event_id' in designContext({ form: { title: 'X' } })))
assert.equal(designContext({ form: { title: 'X', event_date: '2026-12-21T00:00:00+00:00' } }).event_date, '2026-12-21')
assert.deepEqual(designSummary(ctx), ['Afro Brunch', 'date & time', 'The Loft', '2 names in the lineup', 'Afrobeats, r and b', "Valentine's Day"])
assert.match(designBlocker({ title: '' }), /title/)
assert.equal(designBlocker(ctx), '')
assert.ok(DESIGN_PRESET_KEYS.includes(ctx.preset))

// ---- before the SQL: the browser never selects the new columns (a 400 on every feed load otherwise)
assert.ok(!EVENT_COLUMNS.includes('flyer_is_ai') && !EVENT_COLUMNS.includes('flyer_ai_source'), 'the badge reads primary_extracted, already selected')
assert.ok(EVENT_COLUMNS.includes('primary_extracted'))

// ---- the staged SQL
const sql = readFileSync(new URL('../../supabase/deploy/ai-flyer/ai_flyer.sql', import.meta.url), 'utf8')
const mig = readFileSync(new URL('../../supabase/migrations/20270117000000_ai_flyer.sql', import.meta.url), 'utf8')
const undo = readFileSync(new URL('../../supabase/deploy/ai-flyer/ai_flyer_undo.sql', import.meta.url), 'utf8')
const check = readFileSync(new URL('../../supabase/deploy/ai-flyer/ai_flyer_check.sql', import.meta.url), 'utf8')
assert.equal(mig, sql, 'the migration is the deploy file')
assert.match(sql, /add column if not exists flyer_is_ai boolean not null default false/)
assert.match(sql, /add column if not exists flyer_ai_source text/)
assert.match(sql, /'generated', 'detected'/)
assert.match(sql, /create trigger he_events_flyer_ai before insert or update on public\.events/)
assert.match(sql, /grant select \(flyer_is_ai, flyer_ai_source\) on public\.events to anon, authenticated/)
assert.ok(!/grant (update|insert)/i.test(sql), 'the browser can never write the tag')
assert.ok(!/drop table|delete from/i.test(sql), 'nothing is deleted')
assert.match(undo, /drop column if exists flyer_is_ai/); assert.match(undo, /drop trigger if exists he_events_flyer_ai/)
assert.ok(!/\b(insert|update|delete|alter|drop|create|grant)\b/i.test(check.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''")), 'the check is read-only')

// ---- analyse-flyer (repo only; not redeployed): the schema asks for is_ai_flyer and the response passes it through
const prompt = readFileSync(new URL('../../supabase/functions/_shared/analyse-flyer-prompt.ts', import.meta.url), 'utf8')
assert.match(prompt, /"moderation", "is_ai_flyer",/)
assert.match(prompt, /is_ai_flyer: \{ type: "boolean" \}/)
assert.match(prompt, /Canva \/ Photoshop/)
const bundle = readFileSync(new URL('../../supabase/deploy/analyse-flyer.single-file.ts', import.meta.url), 'utf8')
assert.ok(bundle.includes('is_ai_flyer'), 'the paste-in single file is rebuilt')

console.log('ai flyer tests passed')
