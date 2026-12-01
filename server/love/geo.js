/* Precise location. The coordinates come from the browser's own geolocation
   API (permission asked once by the page), and this module turns them into a
   readable place: OpenStreetMap's Nominatim reverse geocoder first, then
   BigDataCloud's keyless endpoint as a fallback. Results are cached per
   rounded coordinate pair so a return visit costs no extra lookup.

   The Vercel IP headers (x-vercel-ip-city) are city-level at best and often
   wrong on mobile carriers, which is why the exact fix is worth carrying. */

const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const CACHE_MAX = 200
const CALL_GAP_MS = 1100 /* Nominatim asks for at most one request a second */
const UA = 'ziad-portfolio/1.0 (private love page; +https://github.com/MIZOCR7/Portfolio)'

const cache = new Map()
let lastCall = 0

function round(value, digits) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/* Accepts whatever the browser sent, and returns only sane numbers. Anything
   else (a missing fix, a spoofed string, 0,0) is ignored so the log keeps the
   coarser IP city instead of showing a false pinpoint. */
export function readFix(body) {
  if (!body || typeof body !== 'object') return null
  const lat = Number(body.lat ?? body.latitude)
  const lng = Number(body.lng ?? body.lon ?? body.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null
  if (lat === 0 && lng === 0) return null
  const rawAccuracy = Number(body.accuracy)
  const accuracy = Number.isFinite(rawAccuracy) && rawAccuracy >= 0 && rawAccuracy < 100000
    ? Math.round(rawAccuracy)
    : null
  return { lat: round(lat, 6), lng: round(lng, 6), accuracy }
}

function first(...values) {
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text) return text
  }
  return ''
}

function dedupe(parts) {
  const seen = new Set()
  const out = []
  for (const part of parts) {
    const text = String(part || '').trim()
    if (!text) continue
    const key = text.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(text)
  }
  return out
}

function shape(address, name, fix) {
  const a = address || {}
  const town = first(a.city, a.town, a.village, a.municipality, a.county, a.city_district)
  const poi = first(a.amenity, a.building, a.shop, a.office, a.tourism, a.leisure, name)
  const street = [first(a.road, a.pedestrian, a.footway, a.path), a.house_number].filter(Boolean).join(' ')
  const area = first(a.neighbourhood, a.suburb, a.quarter, a.city_district, a.borough, a.hamlet)
  const place = dedupe([poi, street, area, town, a.state, a.country]).join(', ')
  return {
    place: place.slice(0, 200) || null,
    road: street || '',
    area: area || '',
    city: town || '',
    region: first(a.state, a.region, a.province) || '',
    country: first(a.country) || '',
    postcode: first(a.postcode) || '',
    lat: fix.lat,
    lng: fix.lng,
    accuracy: fix.accuracy,
    source: 'openstreetmap',
  }
}

async function nominatim(fix) {
  const url = new URL('https://nominatim.openstreetmap.org/reverse')
  url.searchParams.set('format', 'jsonv2')
  url.searchParams.set('lat', String(fix.lat))
  url.searchParams.set('lon', String(fix.lng))
  url.searchParams.set('zoom', '18')
  url.searchParams.set('addressdetails', '1')
  url.searchParams.set('accept-language', 'en')
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(4500),
  })
  if (!res.ok) return null
  const data = await res.json().catch(() => null)
  if (!data || typeof data !== 'object') return null
  if (!data.address && !data.display_name) return null
  return shape(data.address, data.name, fix)
}

/* Keyless fallback: locality, city, governorate and country for a coordinate. */
async function bigDataCloud(fix) {
  const url = new URL('https://api.bigdatacloud.net/data/reverse-geocode-client')
  url.searchParams.set('latitude', String(fix.lat))
  url.searchParams.set('longitude', String(fix.lng))
  url.searchParams.set('localityLanguage', 'en')
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) })
  if (!res.ok) return null
  const data = await res.json().catch(() => null)
  if (!data || typeof data !== 'object') return null
  const info = data.localityInfo?.administrative || []
  const governorate = first(
    data.principalSubdivision,
    info.length ? info[info.length - 2]?.name : ''
  )
  const city = first(data.city, data.locality, data.principalSubdivision)
  const shaped = shape(
    { city, state: governorate, country: data.countryName },
    first(data.locality, data.city),
    fix
  )
  return { ...shaped, place: dedupe([shaped.area, shaped.city, shaped.region, shaped.country]).join(', ') || shaped.place }
}

/* Returns { place, city, region, country, lat, lng, accuracy, source } or a
   coordinate-only record when both geocoders are unavailable. Never throws. */
export async function describeFix(fix) {
  if (!fix) return null
  const key = `${fix.lat.toFixed(4)},${fix.lng.toFixed(4)}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { ...hit.value, accuracy: fix.accuracy }

  let value = null
  /* Throttled to Nominatim's usage policy. A burst of fixes shares one lookup;
     once throttled, the fallback still answers. */
  if (Date.now() - lastCall >= CALL_GAP_MS) {
    lastCall = Date.now()
    try {
      value = await nominatim(fix)
    } catch {
      value = null
    }
  }
  if (!value) {
    try {
      value = await bigDataCloud(fix)
    } catch {
      value = null
    }
  }
  if (!value) {
    value = {
      place: `${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}`,
      road: '',
      area: '',
      city: '',
      region: '',
      country: '',
      postcode: '',
      lat: fix.lat,
      lng: fix.lng,
      accuracy: fix.accuracy,
      source: 'coordinates',
    }
  }

  cache.set(key, { at: Date.now(), value })
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value)
  return { ...value, accuracy: fix.accuracy }
}
