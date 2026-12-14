import { useEffect, useMemo, useRef, useState } from 'react'
import { STAR_PATH } from './starPath.js'

const TOPIC_LABELS = {
  economy: 'Economy',
  sports: 'Sports',
  society: 'Society',
  culture: 'Culture',
  weather: 'Weather',
  politics: 'Politics',
  justice: 'Justice',
  technology: 'Technology',
  general: 'General',
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto', style: 'short' })
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' })

function formatTime(value) {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return { text: 'Time unavailable', full: '' }
  const minutes = Math.round((Date.now() - date.getTime()) / 60000)
  let text
  if (minutes < 1) text = 'just now'
  else if (minutes < 60) text = rtf.format(-minutes, 'minute')
  else if (minutes < 60 * 24) text = rtf.format(-Math.round(minutes / 60), 'hour')
  else if (minutes < 60 * 24 * 7) text = rtf.format(-Math.round(minutes / (60 * 24)), 'day')
  else text = shortDate.format(date)
  return { text, full: fullDate.format(date) }
}

function Star({ className }) {
  return (
    <svg className={className} viewBox="0 0 100 100" aria-hidden="true">
      <path d={STAR_PATH} />
    </svg>
  )
}

function headingFor({ live, national, city }) {
  if (live) return { kicker: 'Across Morocco', ar: 'آخر الأخبار', latin: 'Latest news' }
  if (national) return { kicker: 'Nationwide', ar: 'المغرب', latin: 'Morocco' }
  const sub = city?.name_fr && city.name_fr !== city.name_en ? city.name_fr : ''
  return { kicker: city?.region, ar: city?.name_ar, latin: city?.name_en, sub }
}

/* ---------- Mobile bottom sheet ---------- */
// News is the primary surface on phones, the map is secondary: the sheet
// rests expanded (mid, ~68% of the screen) so several stories are readable
// without expanding, collapses to a peek bar to use the map, and expands
// to full (leaving the search/filter controls visible) for reading.
const PEEK_H = 124
const sheetHeights = () => {
  const h = window.visualViewport?.height || window.innerHeight
  const mid = Math.round(Math.min(h * 0.68, 640))
  return {
    peek: PEEK_H,
    mid,
    full: Math.round(Math.min(Math.max(mid + 70, h - 138), h - 24)),
  }
}
const isPhone = () => typeof window !== 'undefined' && window.matchMedia('(max-width: 650px)').matches
const setSheetVar = (px) => document.documentElement.style.setProperty('--mo-sheet-h', `${px}px`)

function CityDrawer({ city, national, live, articles, cities = [], onBackToLive }) {
  const head = headingFor({ live, national, city })
  const cityNames = useMemo(() => new Map(cities.map((c) => [c.id, c.name_en])), [cities])
  const showPlace = live || national

  const placeKey = live ? 'live' : national ? 'national' : city?.id
  const [snapState, setSnapState] = useState({ name: 'mid', placeKey })
  // Opening a city/national while collapsed reopens the sheet to mid.
  const snap = snapState.name === 'peek' && snapState.placeKey !== placeKey ? 'mid' : snapState.name
  const [dragging, setDragging] = useState(false)
  const drawerRef = useRef(null)
  const drag = useRef(null)

  useEffect(() => {
    const sync = () => {
      if (isPhone()) {
        setSheetVar(sheetHeights()[snap])
        document.documentElement.dataset.sheetSnap = snap
        window.dispatchEvent(new CustomEvent('mo-sheet-snap', { detail: { name: snap } }))
      } else {
        document.documentElement.style.removeProperty('--mo-sheet-h')
        delete document.documentElement.dataset.sheetSnap
      }
    }
    sync()
    window.addEventListener('resize', sync)
    window.visualViewport?.addEventListener('resize', sync)
    return () => {
      window.removeEventListener('resize', sync)
      window.visualViewport?.removeEventListener('resize', sync)
    }
  }, [snap])

  useEffect(() => () => {
    document.documentElement.style.removeProperty('--mo-sheet-h')
    delete document.documentElement.dataset.sheetSnap
  }, [])

  // Tap cycles up through the snaps and wraps: peek -> mid -> full -> peek.
  const nextOnTap = () => (snap === 'peek' ? 'mid' : snap === 'mid' ? 'full' : 'peek')
  const goTo = (name) => { setSnapState({ name, placeKey }); setSheetVar(sheetHeights()[name]) }
  const onGrabKeyDown = (event) => {
    const stops = ['peek', 'mid', 'full']
    const current = stops.indexOf(snap)
    const next = event.key === 'ArrowUp' ? stops[Math.min(current + 1, stops.length - 1)]
      : event.key === 'ArrowDown' ? stops[Math.max(current - 1, 0)]
        : event.key === 'Home' ? 'peek'
          : event.key === 'End' ? 'full' : null
    if (next) {
      event.preventDefault()
      goTo(next)
    }
  }

  const onGrabDown = (event) => {
    if (!isPhone()) return
    // The header is a drag surface too (much bigger than the grab bar), but
    // taps on the "Latest news" button inside it must still click normally.
    if (!event.currentTarget.classList.contains('drawer-grab') && event.target.closest('button')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { startY: event.clientY, startH: drawerRef.current.getBoundingClientRect().height, moved: false }
    setDragging(true)
  }
  const onGrabMove = (event) => {
    const d = drag.current
    if (!d) return
    const dy = d.startY - event.clientY
    if (Math.abs(dy) > 4) d.moved = true
    const h = sheetHeights()
    setSheetVar(Math.min(h.full, Math.max(h.peek, d.startH + dy)))
  }
  const onGrabUp = (event) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    setDragging(false)
    if (!d.moved) { goTo(nextOnTap()); return }
    const current = d.startH + (d.startY - event.clientY)
    const h = sheetHeights()
    const nearest = Object.entries(h).sort((a, b) => Math.abs(a[1] - current) - Math.abs(b[1] - current))[0][0]
    goTo(nearest)
  }

  useEffect(() => {
    if (live || !onBackToLive) return undefined
    const onKey = (event) => { if (event.key === 'Escape') onBackToLive() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [live, onBackToLive])

  const classes = ['city-drawer', live && 'is-live-feed', snap === 'peek' && 'is-peek', `is-${snap}`, dragging && 'is-dragging']
    .filter(Boolean)
    .join(' ')
  const grabLabel = snap === 'peek' ? 'Show stories' : snap === 'mid' ? 'Expand stories to full screen' : 'Collapse stories to see the map'
  const grabHint = snap === 'peek' ? 'Swipe up for stories · tap to expand' : snap === 'mid' ? 'Swipe up to read · down for map' : 'Swipe down to see the map'

  return (
    <aside ref={drawerRef} className={classes} aria-label={`${head.latin} stories`}>
      <button
        className="drawer-grab"
        type="button"
        aria-label={grabLabel}
        aria-expanded={snap !== 'peek'}
        onKeyDown={onGrabKeyDown}
        onPointerDown={onGrabDown}
        onPointerMove={onGrabMove}
        onPointerUp={onGrabUp}
        onPointerCancel={onGrabUp}
        onClick={(event) => { if (event.detail === 0) goTo(nextOnTap()) }}
      ><span className="grab-hint" aria-hidden="true">{grabHint}</span></button>
      <header
        className="drawer-head"
        onPointerDown={onGrabDown}
        onPointerMove={onGrabMove}
        onPointerUp={onGrabUp}
        onPointerCancel={onGrabUp}
      >
        <div className="drawer-titles">
          {head.kicker && <p className="drawer-region">{head.kicker}</p>}
          <h1>
            {head.ar && <span className="name-ar" lang="ar">{head.ar}</span>}
            <span className="name-latin">
              {head.latin}
              {head.sub && <span className="name-sub">{head.sub}</span>}
            </span>
          </h1>
        </div>
        {!live && <button className="back-live" type="button" onClick={onBackToLive}>Latest news</button>}
      </header>

      <p className="drawer-count">
        <Star className="count-star" />
        <span>{articles.length} {articles.length === 1 ? 'story' : 'stories'}</span>
        <span className="count-order">Newest first</span>
      </p>

      <div className="article-list">
        {articles.length ? articles.map((article) => {
          const topic = TOPIC_LABELS[article.topic] ? article.topic : 'general'
          const time = formatTime(article.published_at)
          const place = showPlace && article.city_id && article.city_id !== 'national' ? cityNames.get(article.city_id) : null
          return (
            <article className={`news-article topic-${topic}`} key={article.link}>
              <div className="article-body">
                <div className="article-meta">
                  <span className="article-source">{article.source}</span>
                  <time dateTime={article.published_at || undefined} title={time.full}>{time.text}</time>
                  {place && <span className="article-place">{place}</span>}
                  <span className="article-topic">{TOPIC_LABELS[topic]}</span>
                </div>
                <h2 dir="auto">
                  <a href={article.link} target="_blank" rel="noreferrer noopener">{article.title}</a>
                </h2>
                {article.summary && <p className="article-summary" dir="auto">{article.summary}</p>}
              </div>
              {article.image && (
                <img
                  className="article-thumb"
                  src={article.image}
                  alt=""
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  onError={(event) => { event.currentTarget.style.display = 'none' }}
                />
              )}
            </article>
          )
        }) : (
          <div className="empty-state">
            <Star className="empty-star" />
            <p>No stories yet</p>
            <span>Articles for this place are collected through the day. Check back after the next update.</span>
          </div>
        )}
      </div>
    </aside>
  )
}

export default CityDrawer
