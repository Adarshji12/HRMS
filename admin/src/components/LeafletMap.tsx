import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

export interface MapMarker {
  lat: number; lng: number; label: string; tone?: 'good' | 'warn' | 'muted' | 'start' | 'end' | 'in' | 'out'; onClick?: () => void
  /** Keep the label on screen instead of only on hover. */
  pinned?: boolean
  /** Draw the pin as a round badge with these letters (a person's initials). */
  initials?: string
  /** A card opened by a click: a title, a few lines, and an "Open in Google Maps" link. */
  card?: { title: string; lines: string[] }
}

/* ------------------------------------------------------------ base maps --- *
 * Every tile server the map may use, in one place. Each host listed here must
 * also be allowed by `img-src` in admin/nginx.conf, or the tiles are blocked in
 * production while they load fine in development.
 *
 * To move to another provider (Google Maps with a key, a paid plan), change
 * this list and that header; nothing else needs to know.
 */
interface BaseMap { key: string; label: string; url: string; attribution: string; maxZoom: number; subdomains?: string; overlays?: string[] }

const OSM: BaseMap = {
  key: 'street', label: 'Street', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors', maxZoom: 19,
}
const BASE_MAPS: BaseMap[] = [
  {
    // Not CARTO: its tiles now need an API key, and without one they load fine but carry a watermark.
    key: 'map', label: 'Map', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Map © Esri, HERE, Garmin, OpenStreetMap contributors', maxZoom: 19,
  },
  {
    key: 'satellite', label: 'Satellite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery © Esri, Maxar, Earthstar Geographics', maxZoom: 19,
    overlays: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
      'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    ],
  },
  OSM,
]
const CHOICE_KEY = 'lm-basemap'
/** This many failed tiles before a single one loads means the server is down or blocked: fall back to OSM. */
const FAILS_BEFORE_FALLBACK = 6

function layerFor(base: BaseMap): L.Layer {
  const opts: L.TileLayerOptions = { maxZoom: base.maxZoom, attribution: base.attribution, referrerPolicy: 'origin', ...(base.subdomains ? { subdomains: base.subdomains } : {}) }
  const tiles = L.tileLayer(base.url, opts)
  if (!base.overlays?.length) return tiles
  return L.layerGroup([tiles, ...base.overlays.map((u) => L.tileLayer(u, { maxZoom: base.maxZoom, referrerPolicy: 'origin' }))])
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

/**
 * A Leaflet map: an optional path and a set of labelled markers, fitted to what it shows, with a
 * Map / Satellite / Street switch (the choice is remembered).
 */
export default function LeafletMap({ path, markers, height = 460, focus }: {
  path?: Array<[number, number]>; markers?: MapMarker[]; height?: number | string; focus?: [number, number] | null
}) {
  const host = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const layer = useRef<L.LayerGroup | null>(null)

  useEffect(() => {
    if (!host.current || map.current) return
    const m = L.map(host.current, { center: [22.5, 79], zoom: 4, zoomControl: true })
    const layers = new Map(BASE_MAPS.map((b) => [b.key, layerFor(b)]))
    const saved = localStorage.getItem(CHOICE_KEY)
    const first = BASE_MAPS.find((b) => b.key === saved) ?? BASE_MAPS[0]
    layers.get(first.key)!.addTo(m)
    L.control.layers(Object.fromEntries(BASE_MAPS.map((b) => [b.label, layers.get(b.key)!])), undefined, { position: 'topright', collapsed: false }).addTo(m)
    m.on('baselayerchange', (e: L.LayersControlEvent) => {
      const picked = BASE_MAPS.find((b) => b.label === e.name)
      if (picked) localStorage.setItem(CHOICE_KEY, picked.key)
    })

    // A provider that is down or blocked leaves grey squares: switch to OpenStreetMap instead.
    let fails = 0, loaded = false
    const watch = (lyr: L.Layer) => {
      const tiles = lyr instanceof L.TileLayer ? [lyr] : (lyr as L.LayerGroup).getLayers().filter((x): x is L.TileLayer => x instanceof L.TileLayer)
      for (const t of tiles) {
        t.on('tileload', () => { loaded = true })
        t.on('tileerror', () => {
          if (loaded || ++fails < FAILS_BEFORE_FALLBACK || !m.hasLayer(lyr) || lyr === layers.get(OSM.key)) return
          m.removeLayer(lyr)
          layers.get(OSM.key)!.addTo(m)
        })
      }
    }
    layers.forEach(watch)
    m.on('baselayerchange', () => { fails = 0; loaded = false })

    layer.current = L.layerGroup().addTo(m)
    map.current = m
    // The box can change size after the map is drawn (a page fitted to the window, a list
    // appearing under it): re-measure, or the view stays cut to the old size.
    const sized = new ResizeObserver(() => m.invalidateSize())
    sized.observe(host.current)
    return () => { sized.disconnect(); m.remove(); map.current = null }
  }, [])

  useEffect(() => {
    const m = map.current
    const group = layer.current
    if (!m || !group) return
    group.clearLayers()
    const bounds: L.LatLngTuple[] = []
    if (path && path.length > 1) {
      L.polyline(path, { color: '#007392', weight: 4, opacity: 0.85 }).addTo(group)
      bounds.push(...path)
    }
    // Badges at the same spot (within ~10 m) are fanned out in a small ring so none hides another.
    // Only the drawing moves: the position itself, and its card, stay exact.
    const spot = (mk: MapMarker) => `${mk.lat.toFixed(4)},${mk.lng.toFixed(4)}`
    const crowd = new Map<string, number>()
    for (const mk of markers ?? []) if (mk.initials) crowd.set(spot(mk), (crowd.get(spot(mk)) ?? 0) + 1)
    const seen = new Map<string, number>()
    for (const mk of markers ?? []) {
      const tone = mk.tone ?? 'good'
      let dx = 0, dy = 0
      const n = mk.initials ? crowd.get(spot(mk)) ?? 1 : 1
      if (n > 1) {
        const i = seen.get(spot(mk)) ?? 0
        seen.set(spot(mk), i + 1)
        const angle = (2 * Math.PI * i) / n - Math.PI / 2
        dx = Math.round(Math.cos(angle) * 22); dy = Math.round(Math.sin(angle) * 22)
      }
      const icon = mk.initials
        ? L.divIcon({ className: 'lm-pin-wrap', html: `<span class="lm-badge lm-${tone}">${esc(mk.initials)}</span>`, iconSize: [34, 34], iconAnchor: [17 - dx, 17 - dy] })
        : L.divIcon({ className: 'lm-pin-wrap', html: `<span class="lm-pin lm-${tone}"></span>`, iconSize: [18, 18], iconAnchor: [9, 9] })
      const marker = L.marker([mk.lat, mk.lng], { icon, title: mk.label }).addTo(group)
      marker.bindTooltip(mk.label, mk.pinned ? { permanent: true, direction: 'top', offset: [0, mk.initials ? -16 : -8], className: 'lm-tip' } : { direction: 'top', offset: [0, mk.initials ? -16 : -8] })
      if (mk.card) {
        const maps = `https://www.google.com/maps/search/?api=1&query=${mk.lat},${mk.lng}`
        marker.bindPopup(
          `<div class="lm-card"><b>${esc(mk.card.title)}</b>${mk.card.lines.map((l) => `<span>${esc(l)}</span>`).join('')}`
          + `<a href="${maps}" target="_blank" rel="noreferrer">Open in Google Maps ↗</a></div>`,
          { offset: [0, mk.initials ? -12 : -4], closeButton: true },
        )
      }
      if (mk.onClick) marker.on('click', mk.onClick)
      bounds.push([mk.lat, mk.lng])
    }
    if (bounds.length === 1) m.setView(bounds[0], 16)
    else if (bounds.length > 1) m.fitBounds(bounds, { padding: [70, 70], maxZoom: 17 })
  }, [path, markers])

  useEffect(() => {
    if (focus && map.current) map.current.setView(focus, 17)
  }, [focus])

  return <div ref={host} className="lm-map" style={{ height }} />
}
