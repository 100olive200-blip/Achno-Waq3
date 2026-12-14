import { useEffect, useMemo, useRef, useState } from 'react'
import L from 'leaflet'
import { AttributionControl, MapContainer, Marker, Polygon, TileLayer, Tooltip, ZoomControl, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import './Map.css'
import { MOROCCO_SHAPE } from './moroccoShape'

// Morocco is drawn as one opaque shape (southern provinces included) on top of the
// basemap. This hides the basemap's dotted line inside the country; the outer edge
// is the real border with Algeria and Mauritania, plus the coast.
const LAND_STYLE = {
  className: 'morocco-land',
  color: '#e6d5b0',
  weight: 1.3,
  opacity: 0.8,
  fillColor: '#18204a',
  fillOpacity: 1,
  lineJoin: 'round',
  interactive: false,
}

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

// Keep Morocco clear of the news panel: it docks right on desktop, bottom on phones.
// On phones the sheet rests expanded, so fit the country to the top area
// (north/centre readable, south under the sheet). Collapsing to the peek
// bar refits the whole country into the freed screen (see FitController).
const MOROCCO_BOUNDS = [[21.2, -17.2], [35.9, -1.0]]
const viewportHeight = () => window.visualViewport?.height || window.innerHeight
const EXPANDED_BOTTOM = () => Math.round(Math.min(viewportHeight() * 0.5, 520)) + 8

function fitPadding() {
  if (typeof window === 'undefined') return { paddingTopLeft: [12, 12], paddingBottomRight: [12, 12] }
  const wide = window.innerWidth > 650
  const right = wide ? Math.round(Math.min(420, Math.max(340, window.innerWidth * 0.3))) + 12 : 12
  const top = wide ? 110 : 82
  const bottom = wide ? 12 : EXPANDED_BOTTOM()
  return { paddingTopLeft: [0, top], paddingBottomRight: [right, bottom] }
}

function FitController() {
  const map = useMapEvents({})
  const snapRef = useRef('mid')
  useEffect(() => {
    const refit = (name) => {
      if (window.innerWidth > 650) return
      snapRef.current = name
      const bottom = name === 'peek' ? 148 : EXPANDED_BOTTOM()
      map.fitBounds(MOROCCO_BOUNDS, { paddingTopLeft: [0, 82], paddingBottomRight: [12, bottom], animate: true, duration: 0.35 })
    }
    let lastWidth = window.innerWidth
    let lastHeight = viewportHeight()
    let timer
    const onResize = () => {
      const height = viewportHeight()
      if (window.innerWidth === lastWidth && height === lastHeight) return
      lastWidth = window.innerWidth
      lastHeight = height
      clearTimeout(timer)
      timer = setTimeout(() => refit(snapRef.current), 250)
    }
    const onSnap = (event) => { snapRef.current = event.detail?.name || 'mid' }
    window.addEventListener('mo-sheet-snap', onSnap)
    window.addEventListener('resize', onResize)
    window.visualViewport?.addEventListener('resize', onResize)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('mo-sheet-snap', onSnap)
      window.removeEventListener('resize', onResize)
      window.visualViewport?.removeEventListener('resize', onResize)
    }
  }, [map])
  return null
}

function emptyIcon(city, selected) {
  return L.divIcon({
    className: 'city-marker-icon city-marker-empty',
    html: `<span class="city-zero-marker" aria-hidden="true"></span>${selected ? `<span class="city-name-label is-selected-name"><b>${escapeHtml(city.name_en)}</b></span>` : ''}`,
    iconSize: [44, 44],
    iconAnchor: [22, 22],
  })
}

function ZoomTracker({ onZoom }) {
  const map = useMapEvents({ zoomend: () => onZoom(map.getZoom()) })
  return null
}

function circleIcon({ city, count, hot, selected, label, tier }) {
  const size = 26 + Math.min(10, Math.floor(count / 45) * 2)
  const classes = ['city-news-marker', `tier-${tier}`, !selected && hot && 'is-hot', selected && 'is-selected'].filter(Boolean).join(' ')
  const html =
    `<span class="${classes}" style="--s:${size}px"><b aria-hidden="true">${count}</b>` +
    (label ? `<span class="city-name-label is-label-visible${selected ? ' is-selected-name' : ''}"><b>${escapeHtml(city.name_en)}</b></span>` : '') +
    `</span>`
  return {
    size,
    icon: L.divIcon({ className: 'city-marker-icon', html, iconSize: [44, 44], iconAnchor: [22, 22] }),
  }
}

function MoroccoMap({ cities, counts = {}, selectedCityId, onSelectCity }) {
  const [zoom, setZoom] = useState(5)
  const padding = useMemo(() => fitPadding(), [])

  const hottestId = useMemo(() => {
    return cities
      .filter((city) => (counts[city.id] || 0) > 0)
      .sort((a, b) => counts[b.id] - counts[a.id])[0]?.id
  }, [cities, counts])

  const majorCityIds = useMemo(() => {
    const ranked = cities
      .filter((city) => (counts[city.id] || 0) > 0)
      .sort((a, b) => counts[b.id] - counts[a.id])
    return new Set(ranked.slice(0, 6).map((city) => city.id))
  }, [cities, counts])

  const markers = useMemo(
    () =>
      cities.map((city) => {
        const count = counts[city.id] || 0
        const selected = selectedCityId === city.id
        if (!count) return { city, count, size: 9, icon: emptyIcon(city, selected) }
        const tier = count >= 150 ? 'hot' : count >= 70 ? 'busy' : 'normal'
        const label = selected || zoom >= 7 || majorCityIds.has(city.id)
        const isHottest = !selectedCityId && city.id === hottestId
        return { city, count, ...circleIcon({ city, count, hot: isHottest, selected, label, tier }) }
      }),
    [cities, counts, hottestId, selectedCityId, majorCityIds, zoom],
  )

  return (
    <MapContainer
      bounds={MOROCCO_BOUNDS}
      boundsOptions={padding}
      minZoom={5}
      maxZoom={11}
      scrollWheelZoom
      className="morocco-map"
      zoomControl={false}
      attributionControl={false}
    >
      <TileLayer
        attribution='© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · <a href="https://carto.com/attribution/">© CARTO</a>'
        url="https://basemaps.cartocdn.com/rastertiles/dark_nolabels/{z}/{x}/{y}.png?key=cb1_5psf_1_c077cffe619d5f837ba5305f"
        opacity={0.82}
      />
      <Polygon positions={MOROCCO_SHAPE} pathOptions={LAND_STYLE} />
      <FitController />
      <ZoomTracker onZoom={setZoom} />
      <ZoomControl position="bottomleft" />
      <AttributionControl position="bottomleft" prefix={false} />
      {markers.map(({ city, count, icon, size }) => (
        <Marker
          key={city.id}
          position={[city.lat, city.lng]}
          icon={icon}
          zIndexOffset={selectedCityId === city.id ? 1000 : count}
          eventHandlers={{ click: () => onSelectCity(city) }}
          keyboard
        >
          <Tooltip direction="top" offset={[0, -(size / 2) - 2]} opacity={1}>
            <span className="map-tooltip-name">{city.name_en}</span>
            {city.name_ar && <span className="map-tooltip-ar" lang="ar">{city.name_ar}</span>}
            {count > 0 && <span className="map-tooltip-count">{count} {count === 1 ? 'story' : 'stories'}</span>}
          </Tooltip>
        </Marker>
      ))}
    </MapContainer>
  )
}

export default MoroccoMap
