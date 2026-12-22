import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { MAX_GENRES, OFF_META, autoTags, categoryMeta, normCategory, resetTags, shownTags, toggleGenre, toggleTag } from '../lib/categories'
import { CalendarIcon, MusicIcon, SparkleIcon, TagIcon } from './Icons'

// The lists (event types, genres, occasions, themes) and whether the categories SQL is applied. OFF_META until it loads.
export function useCategoryMeta(enabled = true) {
  const [meta, setMeta] = useState(OFF_META)
  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    categoryMeta(supabase).then(m => { if (live) setMeta(m) })
    return () => { live = false }
  }, [enabled])
  return meta
}

// The automatic occasions / themes for the event as typed (debounced; the database's own rules). Empty while the SQL is not applied.
export function useAutoTags(meta, src) {
  const [auto, setAuto] = useState({ occasions: [], themes: [] })
  const key = JSON.stringify([src?.title || '', src?.description || '', src?.special_details || '', String(src?.event_date || '').slice(0, 10)])
  useEffect(() => {
    if (!meta.on) return undefined
    let live = true
    const t = setTimeout(() => { autoTags(supabase, src || {}).then(a => { if (live) setAuto(a) }) }, 450)
    return () => { live = false; clearTimeout(t) }
  }, [meta.on, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return auto
}

const pill = (on) => 'inline-flex min-h-[38px] items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-semibold transition active:scale-95 ' +
  (on ? 'bg-brand text-brand-fg' : 'bg-white/[0.08] text-white/85 ring-1 ring-white/12 hover:bg-white/[0.12]')

function Head({ icon: Icon, children, aside }) {
  return (
    <div className="mb-2 mt-1 flex items-center gap-2 px-0.5">
      <Icon width="15" height="15" className="text-brand" aria-hidden="true" />
      <span className="text-[12px] font-semibold uppercase tracking-wide text-white/55">{children}</span>
      {aside && <span className="ml-auto">{aside}</span>}
    </div>
  )
}

// ONE picker for Create (Details section + the Review sheet) and Edit (the Details sheet), so both always match.
//   category / setCategory      events.category (a type slug; old free-text values show as their own pill until changed)
//   cats / setCats              { genres, occasions, themes, occasions_source, themes_source } (lib/categories.js)
//   source                      { title, description, special_details, event_date } for the automatic holiday / theme suggestion
// Genres and "Holiday & theme" only show once the categories SQL is applied (meta.on); the type pills work either way.
export default function CategoryPicker({ category, setCategory, cats, setCats, source, onGenresTouched }) {
  const meta = useCategoryMeta()
  const auto = useAutoTags(meta, source)
  const types = meta.types
  const cur = normCategory(category, types)
  const raw = String(category ?? '').trim()
  const legacy = raw && !cur ? raw : ''
  const occ = shownTags(cats, 'occasions', auto), th = shownTags(cats, 'themes', auto)
  const occList = (meta.occasions || []).filter(o => o.active !== false || occ.includes(o.slug))
  const themeList = (meta.themes || []).filter(t => t.active !== false || th.includes(t.slug))
  const handPicked = cats?.occasions_source !== 'auto' || cats?.themes_source !== 'auto'
  const [more, setMore] = useState(false)
  const showOcc = more ? occList : occList.filter(o => occ.includes(o.slug))
  const showTheme = more ? themeList : themeList.filter(t => th.includes(t.slug))
  return (
    <div data-testid="cat-picker" className="space-y-3">
      <div>
        <Head icon={TagIcon}>Type</Head>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Event type">
          {types.map(t => (
            <button key={t.slug} type="button" aria-pressed={cur === t.slug} data-testid={'cat-type-' + t.slug} className={pill(cur === t.slug)}
              onClick={() => setCategory(cur === t.slug ? '' : t.slug)}>{t.label}</button>
          ))}
          {legacy && <button type="button" aria-pressed="true" className={pill(true)} data-testid="cat-type-legacy" onClick={() => setCategory('')}>{legacy}</button>}
        </div>
      </div>
      {meta.on && (
        <>
          <div>
            <Head icon={MusicIcon} aside={<span className="text-[11px] text-white/40">up to {MAX_GENRES}</span>}>Genres</Head>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Music genres">
              {meta.genres.map(g => {
                const on = (cats?.genres || []).includes(g.slug)
                return <button key={g.slug} type="button" aria-pressed={on} data-testid={'cat-genre-' + g.slug} className={pill(on)}
                  onClick={() => { setCats(toggleGenre(cats, g.slug)); onGenresTouched?.() }}>{g.label}</button>
              })}
            </div>
          </div>
          <div>
            <Head icon={CalendarIcon} aside={handPicked
              ? <button type="button" data-testid="cat-reset" className="text-[12px] text-white/50 underline underline-offset-4" onClick={() => setCats(resetTags(resetTags(cats, 'occasions'), 'themes'))}>Reset to automatic</button>
              : <span className="inline-flex items-center gap-1 text-[11px] text-white/45" data-testid="cat-auto"><SparkleIcon width="12" height="12" />Automatic</span>}>Holiday &amp; theme</Head>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Holiday and theme">
              {showOcc.map(o => {
                const on = occ.includes(o.slug)
                return <button key={o.slug} type="button" aria-pressed={on} data-testid={'cat-occ-' + o.slug} className={pill(on)} onClick={() => setCats(toggleTag(cats, 'occasions', o.slug, auto))}>{o.label}</button>
              })}
              {showTheme.map(t => {
                const on = th.includes(t.slug)
                return <button key={t.slug} type="button" aria-pressed={on} data-testid={'cat-theme-' + t.slug} className={pill(on)} onClick={() => setCats(toggleTag(cats, 'themes', t.slug, auto))}>{t.label}</button>
              })}
              <button type="button" data-testid="cat-more" aria-expanded={more} onClick={() => setMore(m => !m)} className="inline-flex min-h-[38px] items-center rounded-full border border-dashed border-white/25 px-3.5 text-[13px] text-white/70">{more ? 'Fewer' : (occ.length + th.length ? '+ More' : '+ Add a holiday or theme')}</button>
            </div>
            <p className="mt-1.5 px-0.5 text-[11.5px] text-white/40">Picked from the date and the flyer words. Tap to change.</p>
          </div>
        </>
      )}
    </div>
  )
}
