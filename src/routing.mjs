import {inIndonesia} from './weather-link.mjs'

const endpoint = 'https://valhalla1.openstreetmap.de/route'
const clientId = 'dashboard-cuaca-sigma.vercel.app'
const cache = new Map()
let lastRequest = -Infinity

export function decodeRouteShape(shape) {
  if (typeof shape !== 'string' || !shape.length) throw new Error('Geometri rute kosong.')
  let i = 0, lat = 0, lon = 0
  const points = []
  function delta() {
    let value = 0, shift = 0
    while (i < shape.length && shift <= 30) {
      const byte = shape.charCodeAt(i++) - 63
      if (byte < 0 || byte > 63) break
      value += (byte & 31) * 2 ** shift
      if (byte < 32) return value % 2 ? -(value + 1) / 2 : value / 2
      shift += 5
    }
    throw new Error('Geometri rute tidak lengkap.')
  }
  while (i < shape.length) {
    lat += delta()
    lon += delta()
    const point = {lat: lat / 1e6, lon: lon / 1e6}
    if (Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) throw new Error('Koordinat rute tidak valid.')
    points.push(point)
  }
  return points
}

function meters(a,b) {
  const rad = Math.PI / 180
  const lat = (a.lat + b.lat) * rad / 2
  return 6371000 * Math.hypot((b.lon - a.lon) * rad * Math.cos(lat), (b.lat - a.lat) * rad)
}

export function normalizeDrivingRoute(data, origin, destination) {
  const trip = data?.trip
  const leg = trip?.legs?.[0]
  const totalTime = trip?.summary?.time
  const totalMeters = trip?.summary?.length * 1000
  if (trip?.status !== 0 || trip?.units !== 'kilometers' || trip?.legs?.length !== 1 ||
      !Number.isFinite(totalTime) || totalTime <= 0 || !Number.isFinite(totalMeters) || totalMeters <= 0) {
    throw new Error('Hasil rute tidak memiliki jarak dan waktu tempuh yang valid.')
  }
  const points = decodeRouteShape(leg.shape)
  if (points.length < 2) throw new Error('Geometri rute tidak lengkap.')
  if (meters(points[0], origin) > 5000 || meters(points.at(-1), destination) > 5000) {
    throw new Error('Jalan yang tersambung terlalu jauh dari salah satu lokasi. Pilih titik dekat jalan atau pelabuhan.')
  }

  // Maneuvers carry times at shape indexes. Estimate the time at each vertex
  // by distance within that maneuver, then reconcile rounding with the trip.
  const distances = [0]
  for (let i = 1; i < points.length; i++) {
    distances.push(distances[i - 1] + meters(points[i - 1], points[i]))
  }
  const maneuverTimes = new Array(points.length).fill(null)
  const names = new Array(points.length).fill('')
  maneuverTimes[0] = 0
  let endIndex = 0, elapsed = 0
  for (const m of leg.maneuvers ?? []) {
    const {begin_shape_index: begin, end_shape_index: end, time} = m
    if (!Number.isInteger(begin) || !Number.isInteger(end) || begin !== endIndex ||
        end < begin || end >= points.length || !Number.isFinite(time) || time < 0) break
    const span = distances[end] - distances[begin]
    for (let i = begin + 1; i <= end; i++) {
      const fraction = span > 0 ? (distances[i] - distances[begin]) / span : (i - begin) / (end - begin)
      maneuverTimes[i] = elapsed + time * fraction
      names[i] = m.street_names?.[0] || m.begin_street_names?.[0] || ''
    }
    elapsed += time
    endIndex = end
  }
  const hasManeuverTimes = endIndex === points.length - 1 && elapsed > 0
  const length = distances.at(-1)
  if (!(length > 0)) throw new Error('Asal dan tujuan berada di titik jalan yang sama.')

  const hasFerry = Boolean(trip.summary.has_ferry || leg.summary?.has_ferry)
  return {
    id: 'valhalla-' + [origin.lat, origin.lon, destination.lat, destination.lon].join(','),
    name: origin.name + ' → ' + destination.name,
    summary: hasFerry ? 'jalan dan feri' : 'jaringan jalan',
    hasFerry,
    profile: 'car',
    profileLabel: hasFerry ? 'Mobil + feri' : 'Mobil',
    distanceM: totalMeters,
    durationS: totalTime,
    fetchedUtc: Date.now(),
    zone: origin.zone || 'Asia/Jakarta',
    origin: {...origin, snappedLat: points[0].lat, snappedLon: points[0].lon},
    destination: {...destination, snappedLat: points.at(-1).lat, snappedLon: points.at(-1).lon},
    source: {provider: 'valhalla', name: 'Valhalla FOSSGIS dan OpenStreetMap', url: 'https://valhalla.openstreetmap.de/'},
    points: points.map((point,i) => ({
      ...point,
      cumDurationS: hasManeuverTimes ? maneuverTimes[i] / elapsed * totalTime : distances[i] / length * totalTime,
      cumDistanceM: distances[i] / length * totalMeters,
      roadName: names[i]
    }))
  }
}

export async function fetchDrivingRoute(origin,destination,{signal,request=fetch}={}) {
  if (![origin,destination].every(place => inIndonesia(place?.lat,place?.lon))) {
    throw new Error('Pilih asal dan tujuan di sekitar Indonesia.')
  }
  if (meters(origin,destination) < 25) throw new Error('Asal dan tujuan terlalu dekat untuk disimulasikan.')
  signal?.throwIfAborted()
  const locations = [origin,destination].map(({lat,lon}) => ({lat,lon}))
  const key = JSON.stringify(locations)
  const existing = cache.get(key)
  if (existing && Date.now() - existing.time < 15 * 60 * 1000) {
    return normalizeDrivingRoute(existing.data, origin, destination)
  }
  if (Date.now() - lastRequest < 1100) throw new Error('Tunggu sebentar, lalu hitung rute lagi.')
  lastRequest = Date.now()

  const json = JSON.stringify({
    locations,
    costing: 'auto',
    costing_options: {auto: {use_ferry: 1}},
    units: 'kilometers',
    directions_type: 'maneuvers'
  })
  const timeout = AbortSignal.timeout(25000)
  let response, data
  try {
    response = await request(endpoint + '?' + new URLSearchParams({json}), {
      headers: {'X-Client-Id': clientId},
      signal: signal ? AbortSignal.any([signal,timeout]) : timeout
    })
    if (response.status === 429) throw new Error('rate-limit')
    data = await response.json()
  } catch (error) {
    signal?.throwIfAborted()
    if (response?.status === 429) throw new Error('Layanan rute sedang membatasi permintaan. Coba lagi sebentar.')
    if (timeout.aborted) throw new Error('Perhitungan terlalu lama. Coba lagi atau pilih rute yang lebih pendek.')
    throw new Error('Layanan rute tidak dapat dihubungi. Periksa koneksi dan coba lagi.', {cause:error})
  }
  if (!response.ok) {
    if (data?.error_code === 154) throw new Error('Rute melewati batas jarak layanan. Coba pilih pelabuhan atau bagi perjalanan menjadi beberapa bagian.')
    if ([170,171,442,443].includes(data?.error_code)) {
      throw new Error('Tidak ditemukan jalur mobil atau feri yang tersambung. Coba pilih pelabuhan kendaraan atau titik dekat jalan.')
    }
    throw new Error('Layanan belum dapat menghitung rute ini. Coba lagi atau ubah lokasi.')
  }
  const route = normalizeDrivingRoute(data,origin,destination)
  if (cache.size >= 12) cache.delete(cache.keys().next().value)
  cache.set(key,{data,time:route.fetchedUtc})
  return route
}
