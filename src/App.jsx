import { useEffect, useRef, useState } from 'react'
import MoroccoMap from './components/MoroccoMap.jsx'
import CityDrawer from './components/CityDrawer.jsx'
import './App.css'

const topics = ['all', 'economy', 'sports', 'society', 'culture', 'weather', 'politics', 'justice', 'technology', 'general']

function matchesArticle(article, normalizedQuery, topic) {
  const text = `${article.title || ''} ${article.summary || ''}`.toLocaleLowerCase()
  return (!normalizedQuery || text.includes(normalizedQuery)) && (topic === 'all' || article.topic === topic)
}

function App() {
  const [cities, setCities] = useState([])
  const [articles, setArticles] = useState([])
  const [updatedAt, setUpdatedAt] = useState('')
  const [selectedCity, setSelectedCity] = useState(null)
  const [nationalOpen, setNationalOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [topic, setTopic] = useState('all')
  const [loadError, setLoadError] = useState(false)
  const topicTrackRef = useRef(null)
  const [topicScroll, setTopicScroll] = useState({ left: false, right: false })
  const scrollTopicsWithWheel = (event) => {
    const track = event.currentTarget
    if (event.ctrlKey || track.scrollWidth <= track.clientWidth || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    event.preventDefault()
    track.scrollLeft += event.deltaY
  }

  useEffect(() => {
    Promise.all([
      fetch('/data/cities.json').then((response) => {
        if (!response.ok) throw new Error('Could not load cities')
        return response.json()
      }),
      fetch('/data/news.json').then((response) => {
        if (!response.ok) throw new Error('Could not load news')
        return response.json()
      }),
    ])
      .then(([cityData, newsData]) => {
        setCities(cityData)
        setArticles(newsData.articles || [])
        setUpdatedAt(newsData.updated_at || '')
      })
      .catch(() => setLoadError(true))
  }, [])

  useEffect(() => {
    const track = topicTrackRef.current
    if (!track) return undefined
    const updateScrollCue = () => {
      const next = {
        left: track.scrollLeft > 2,
        right: track.scrollLeft + track.clientWidth < track.scrollWidth - 2,
      }
      setTopicScroll((current) => current.left === next.left && current.right === next.right ? current : next)
    }
    updateScrollCue()
    track.addEventListener('scroll', updateScrollCue, { passive: true })
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollCue)
    resizeObserver?.observe(track)
    window.addEventListener('resize', updateScrollCue)
    return () => {
      track.removeEventListener('scroll', updateScrollCue)
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updateScrollCue)
    }
  }, [articles.length, query])

  useEffect(() => {
    if (!searchOpen) return undefined
    const closeSearch = (event) => {
      if (event.key === 'Escape') {
        setQuery('')
        setSearchOpen(false)
      }
    }
    window.addEventListener('keydown', closeSearch)
    return () => window.removeEventListener('keydown', closeSearch)
  }, [searchOpen])

  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visibleArticles = articles.filter((article) => matchesArticle(article, normalizedQuery, topic))
  const cityCounts = Object.fromEntries(cities.map((city) => [city.id, 0]))
  visibleArticles.forEach((article) => {
    if (article.city_id in cityCounts) cityCounts[article.city_id] += 1
  })
  const visibleCities = normalizedQuery ? cities.filter((city) => {
    const cityText = `${city.name_en} ${city.name_fr} ${city.name_ar} ${city.region}`.toLocaleLowerCase()
    return cityText.includes(normalizedQuery) || articles.some((article) =>
      article.city_id === city.id && matchesArticle(article, normalizedQuery, topic),
    )
  }) : cities
  const drawerArticles = nationalOpen
    ? visibleArticles.filter((article) => article.city_id === 'national')
    : selectedCity
      ? visibleArticles.filter((article) => article.city_id === selectedCity.id)
      : [...visibleArticles].sort((a, b) => new Date(b.published_at || 0) - new Date(a.published_at || 0)).slice(0, 30)

  const selectCity = (city) => {
    setNationalOpen(false)
    setSelectedCity(city)
  }

  return (
    <main className="app-shell">
      <MoroccoMap cities={visibleCities} counts={cityCounts} selectedCityId={selectedCity?.id} onSelectCity={selectCity} />
      <header className="top-controls">
        <div className="brand-pill">
          <img className="brand-mark" src="/achno-waq3-logo.jpeg" alt="Achno Waq3 logo" />
          <div className="brand-name"><strong>Achno Waq3</strong><span lang="ar" dir="rtl">أشنو وقع</span></div>
        </div>
        <button
          type="button"
          className={`search-toggle${query ? ' has-query' : ''}`}
          aria-label={searchOpen ? 'Close search' : 'Search cities or headlines'}
          aria-expanded={searchOpen}
          aria-controls="news-search-field"
          title="Search cities or headlines"
          onClick={() => {
            if (searchOpen) setQuery('')
            setSearchOpen(!searchOpen)
          }}
        >
          <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.3" /><path d="m15.5 15.5 4.2 4.2" /></svg>
        </button>
        {searchOpen && (
        <label className="search-box" id="news-search-field">
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search cities or headlines" aria-label="Search cities or headlines" />
          {query && <button type="button" className="clear-search" onClick={() => setQuery('')} aria-label="Clear search">×</button>}
        </label>
        )}
      <section className="filter-rail" aria-label="Filter news">
        <div className="topic-track-wrap" data-scroll-left={topicScroll.left} data-scroll-right={topicScroll.right}>
          <div className="topic-track" ref={topicTrackRef} onWheel={scrollTopicsWithWheel}>
            <button className={`national-button${nationalOpen ? ' is-active' : ''}`} type="button" aria-pressed={nationalOpen} onClick={() => {
              setSelectedCity(null)
              setNationalOpen((open) => !open)
            }}>
              <span className="national-dot" aria-hidden="true" />National
              <span className="national-count">{visibleArticles.filter((article) => article.city_id === 'national').length}</span>
            </button>
            <span className="filter-group-divider" aria-hidden="true" />
            <span className="filter-group-label">Topics</span>
            {topics.map((item) => {
              const count = item === 'all'
                ? articles.filter((article) => matchesArticle(article, normalizedQuery, 'all')).length
                : articles.filter((article) => matchesArticle(article, normalizedQuery, item)).length
              return (
                <button
                  key={item}
                  type="button"
                  className={`topic-chip topic-chip-${item}${topic === item ? ' is-selected' : ''}`}
                  aria-pressed={topic === item}
                  onClick={() => setTopic(item)}
                >
                  <span>{item === 'all' ? 'All topics' : item[0].toUpperCase() + item.slice(1)}</span>
                  <span className="topic-count">{count}</span>
                </button>
              )
            })}
          </div>
        </div>
      </section>
      </header>
      <div className="map-caption"><span className="live-indicator" /><span>{visibleArticles.length} stories</span><span className="caption-separator">/</span><span>{cities.length} cities</span></div>
      <footer className="update-stamp">{loadError ? 'News data unavailable' : updatedAt ? `Updated ${new Date(updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : 'Loading latest news'}</footer>
      <CityDrawer
        city={selectedCity}
        national={nationalOpen}
        live={!selectedCity && !nationalOpen}
        articles={drawerArticles}
        cities={cities}
        onClose={() => {
          setSelectedCity(null)
          setNationalOpen(false)
        }}
        onBackToLive={() => {
          setSelectedCity(null)
          setNationalOpen(false)
        }}
      />
    </main>
  )
}

export default App
