import { useEffect, useMemo } from 'react'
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

function CityDrawer({ city, national, live, articles, cities = [], onBackToLive }) {
  const head = headingFor({ live, national, city })
  const cityNames = useMemo(() => new Map(cities.map((c) => [c.id, c.name_en])), [cities])
  const showPlace = live || national

  useEffect(() => {
    if (live || !onBackToLive) return undefined
    const onKey = (event) => { if (event.key === 'Escape') onBackToLive() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [live, onBackToLive])

  return (
    <aside className={`city-drawer${live ? ' is-live-feed' : ''}`} aria-label={`${head.latin} stories`}>
      <div className="drawer-grab" aria-hidden="true" />
      <header className="drawer-head">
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