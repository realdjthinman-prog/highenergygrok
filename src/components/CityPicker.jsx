import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useSelectedCity } from '../lib/useSelectedCity'

// The same city pill and dropdown on the landing page and the calendar.
export default function CityPicker({ cities, portal = false, alwaysShowAll = false }) {
  const [city, setCity] = useSelectedCity()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [locStatus, setLocStatus] = useState('')
  const buttonRef = useRef(null)
  const [position, setPosition] = useState(null)
  const cityLabel = city === 'all' ? 'All cities' : city

  const selectCity = useCallback((next) => {
    setCity(next)
    setPickerOpen(false)
    setLocStatus('')
  }, [setCity])

  const useMyLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocStatus('Location not available')
      return
    }
    setLocStatus('Locating…')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords
        // Simple nearest-city check for Detroit vs Chicago (the primary markets); defaults to Detroit.
        const distDetroit = Math.hypot(latitude - 42.3314, longitude - (-83.0458))
        const distChicago = Math.hypot(latitude - 41.8781, longitude - (-87.6298))
        if (distChicago < distDetroit && cities.some(c => c.city === 'Chicago')) {
          selectCity('Chicago')
        } else {
          selectCity('Detroit')
        }
      },
      () => setLocStatus('Could not read location'),
      { timeout: 6000 }
    )
  }, [cities, selectCity])

  // Calendar header: fixed elements inside it are affected by backdrop blur, so the dropdown renders on <body>.
  useLayoutEffect(() => {
    if (!portal || !pickerOpen) return undefined
    const place = () => {
      const el = buttonRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const half = Math.min(270, window.innerWidth - 32) / 2
      const center = window.innerWidth < 768 ? window.innerWidth / 2 : r.left + r.width / 2
      setPosition({
        top: r.bottom + 10,
        left: Math.max(16 + half, Math.min(window.innerWidth - 16 - half, center)),
        maxHeight: Math.max(160, window.innerHeight - r.bottom - 26),
        overflowY: 'auto',
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [portal, pickerOpen])

  useEffect(() => {
    if (!portal || !pickerOpen) return undefined
    const onKey = (e) => {
      if (e.key === 'Escape') { setPickerOpen(false); buttonRef.current?.focus() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [portal, pickerOpen])

  const menu = (
    <>
      {pickerOpen && (
        <>
          <div className="he-city-scrim" onClick={() => setPickerOpen(false)} aria-hidden="true" />
          <div className="he-city-picker" role="listbox" aria-label="Choose city" data-testid="city-picker" style={portal ? position || {} : undefined}>
            <button type="button" className="he-city-opt loc" onClick={useMyLocation}>
              <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
                <circle cx="12" cy="12" r="8" />
              </svg>
              <span>
                Use my location
                <span className="sub">{locStatus || 'Sets the city from where you are'}</span>
              </span>
            </button>
            <div className="he-city-sep" />
            <div className="he-city-hd">Cities with events</div>
            {cities.map(c => {
              const on = city.toLowerCase() === c.city.toLowerCase()
              return (
                <button
                  key={c.city}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={'he-city-opt' + (on ? ' on' : '')}
                  onClick={() => selectCity(c.city)}
                >
                  <span>{c.city}</span>
                  {c.state && <span className="st">{c.state}</span>}
                  {on && (
                    <svg className="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  )}
                </button>
              )
            })}
            {(alwaysShowAll || cities.length > 1) && (
              <>
                <div className="he-city-sep" />
                <button
                  type="button"
                  role="option"
                  aria-selected={city === 'all'}
                  className={'he-city-opt' + (city === 'all' ? ' on' : '')}
                  onClick={() => selectCity('all')}
                >
                  <span>All cities</span>
                  {city === 'all' && (
                    <svg className="ck" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5l4.5 4.5L19 7.5" />
                    </svg>
                  )}
                </button>
              </>
            )}
          </div>
        </>
      )}

    </>
  )

  return (
    <>
        <button
          ref={buttonRef}
          type="button"
          className={'he-citybtn' + (pickerOpen ? ' open' : '')}
          onClick={() => setPickerOpen(o => !o)}
          aria-expanded={pickerOpen}
          aria-haspopup="listbox"
          data-testid="city-pill"
        >
          <svg className="pin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" />
            <circle cx="12" cy="10" r="2.4" />
          </svg>
          <span>{cityLabel}</span>
          <svg className="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      {pickerOpen && createPortal(
        <div onTouchStart={(e) => e.stopPropagation()} onTouchMove={(e) => e.stopPropagation()} onTouchEnd={(e) => e.stopPropagation()}>{menu}</div>,
        // Keep the landing dropdown beside its existing content, above the scrolling rows.
        portal ? document.body : (buttonRef.current?.closest('.he-cat-landing') || document.body)
      )}
    </>
  )
}
