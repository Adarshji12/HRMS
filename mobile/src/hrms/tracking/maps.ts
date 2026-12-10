export const mapsPoint = (lat: number, lng: number) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`
/** Directions through up to 8 evenly sampled stops (the Maps URL limit is ~9 waypoints). */
export function mapsRoute(pts: { lat: number; lng: number }[]) {
  if (!pts.length) return ''
  if (pts.length === 1) return mapsPoint(pts[0].lat, pts[0].lng)
  const o = pts[0], d = pts[pts.length - 1]
  const mid = pts.slice(1, -1)
  const step = Math.max(1, Math.ceil(mid.length / 8))
  const way = mid.filter((_, i) => i % step === 0).slice(0, 8).map((p) => `${p.lat},${p.lng}`).join('|')
  return `https://www.google.com/maps/dir/?api=1&origin=${o.lat},${o.lng}&destination=${d.lat},${d.lng}${way ? `&waypoints=${encodeURIComponent(way)}` : ''}&travelmode=driving`
}
