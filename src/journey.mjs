const HOUR_MS = 3_600_000;
const MAX_ROUTE_SAMPLES = 8;

export const JOURNEY_METHODOLOGY_NOTE =
  'Pembandingan memakai peluang hujan tertinggi di antara titik sampel pada jam tiba masing-masing — bukan penjumlahan probabilitas sepanjang perjalanan.';

export const JOURNEY_LIMITATIONS =
  'Rute memakai profil mobil tanpa kondisi lalu lintas langsung, bukan profil motor, dan tidak menjamin kepastian hujan pada tiap ruas jalan.';

export const JOURNEY_FERRY_NOTICE =
  'Rute ini mencakup penyeberangan feri. Waktu tempuh belum menyertakan jadwal kapal, antrean pelabuhan, atau penundaan cuaca laut; prakiraan hujan mengikuti grid model Open-Meteo pada titik sampel.';

export function resolveOriginZone(route, hours = []) {
  if (Array.isArray(hours) && hours.length > 0) {
    const samples = sampleRoutePoints(route, 2);
    const originId = samples[0]?.placeId || route?.origin?.id;
    const match = originId
      ? hours.find((h) => h && h.placeId === originId && typeof h.zone === 'string' && h.zone.trim())
      : hours.find((h) => h && typeof h.zone === 'string' && h.zone.trim());
    if (match) return match.zone.trim();
  }
  if (typeof route?.origin?.zone === 'string' && route.origin.zone.trim()) {
    return route.origin.zone.trim();
  }
  if (typeof route?.zone === 'string' && route.zone.trim()) {
    return route.zone.trim();
  }
  return 'Asia/Jakarta';
}

export const DEFAULT_ROUTE_ENDPOINTS = {
  origin: {
    id: 'telkom-braga-p0',
    name: 'Telkom University (Sukapura)',
    lat: -6.96877,
    lon: 107.62833,
    zone: 'Asia/Jakarta'
  },
  destination: {
    id: 'telkom-braga-p1',
    name: 'Jalan Braga, Bandung',
    lat: -6.9177,
    lon: 107.6097,
    zone: 'Asia/Jakarta'
  }
};

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function round6(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function coordKey(lat, lon) {
  return `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
}

function normalizeRoutePoints(route) {
  if (!route || typeof route !== 'object') return [];
  if (Array.isArray(route.points) && route.points.length > 0) {
    return route.points
      .filter((p) => p && isFiniteNum(p.lat) && isFiniteNum(p.lon) && isFiniteNum(p.cumDurationS))
      .map((p) => ({
        lat: p.lat,
        lon: p.lon,
        cumDurationS: Math.max(0, p.cumDurationS),
        cumDistanceM: isFiniteNum(p.cumDistanceM) ? Math.max(0, p.cumDistanceM) : 0,
        roadName: typeof p.roadName === 'string' && p.roadName.trim() ? p.roadName.trim() : ''
      }));
  }
  return [];
}

function interpolateAtTime(points, targetSec) {
  if (targetSec <= points[0].cumDurationS) {
    return { ...points[0] };
  }
  const last = points[points.length - 1];
  if (targetSec >= last.cumDurationS) {
    return { ...last };
  }

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (targetSec <= b.cumDurationS) {
      const span = b.cumDurationS - a.cumDurationS;
      const t = span > 0 ? (targetSec - a.cumDurationS) / span : 0;
      return {
        lat: round6(a.lat + (b.lat - a.lat) * t),
        lon: round6(a.lon + (b.lon - a.lon) * t),
        cumDurationS: round1(targetSec),
        cumDistanceM: round1(a.cumDistanceM + (b.cumDistanceM - a.cumDistanceM) * t),
        roadName: b.roadName || a.roadName || ''
      };
    }
  }
  return { ...last };
}

export function sampleRoutePoints(route, maxSamples = MAX_ROUTE_SAMPLES) {
  const points = normalizeRoutePoints(route);
  if (points.length === 0) return [];

  const routeId =
    typeof route.id === 'string' && route.id.trim()
      ? route.id.trim()
      : `route-${coordKey(points[0].lat, points[0].lon)}-${coordKey(points[points.length - 1].lat, points[points.length - 1].lon)}`;
  const originZone =
    (typeof route.origin?.zone === 'string' && route.origin.zone.trim()) ||
    (typeof route.zone === 'string' && route.zone.trim()) ||
    'Asia/Jakarta';
  const destZone =
    (typeof route.destination?.zone === 'string' && route.destination.zone.trim()) ||
    originZone;
  const limit = Math.min(MAX_ROUTE_SAMPLES, Math.max(2, Math.floor(Number(maxSamples) || MAX_ROUTE_SAMPLES)));

  const totalDurationS = isFiniteNum(route.durationS)
    ? route.durationS
    : points[points.length - 1].cumDurationS;

  const sampleCount = points.length === 1 ? 1 : limit;
  const rawSamples = [];

  if (sampleCount === 1 || totalDurationS <= 0) {
    const first = points[0];
    const last = points[points.length - 1];
    rawSamples.push({ ...first, cumDurationS: 0 });
    if (points.length > 1) {
      rawSamples.push({ ...last, cumDurationS: round1(totalDurationS) });
    }
  } else {
    for (let i = 0; i < sampleCount; i++) {
      const targetSec = i === sampleCount - 1 ? totalDurationS : (totalDurationS * i) / (sampleCount - 1);
      const pt = interpolateAtTime(points, targetSec);
      if (i === 0) pt.cumDurationS = 0;
      if (i === sampleCount - 1) pt.cumDurationS = round1(totalDurationS);
      rawSamples.push(pt);
    }
  }

  // Deduplicate coordinate keys so identical locations share a single placeId request
  const keyToPlaceId = new Map();
  let uniqueCounter = 0;

  return rawSamples.map((pt, index) => {
    const key = coordKey(pt.lat, pt.lon);
    let placeId = keyToPlaceId.get(key);
    if (!placeId) {
      placeId = `${routeId}-p${uniqueCounter}`;
      keyToPlaceId.set(key, placeId);
      uniqueCounter += 1;
    }

    let name;
    if (index === 0) {
      name = route.origin?.name || pt.roadName || 'Titik awal';
    } else if (index === rawSamples.length - 1) {
      name = route.destination?.name || pt.roadName || 'Titik tujuan';
    } else {
      name = pt.roadName || `Titik sampel ${index + 1}`;
    }

    const sampleZone = index === rawSamples.length - 1 ? destZone : originZone;

    return {
      index,
      placeId,
      coordKey: key,
      name,
      roadName: pt.roadName || name,
      lat: round6(pt.lat),
      lon: round6(pt.lon),
      cumDurationS: round1(pt.cumDurationS),
      cumDistanceM: round1(pt.cumDistanceM),
      zone: sampleZone
    };
  });
}

export function routeSamplePlaces(route, maxSamples = MAX_ROUTE_SAMPLES) {
  const samples = sampleRoutePoints(route, maxSamples);
  const seen = new Set();
  const places = [];

  for (const s of samples) {
    if (seen.has(s.placeId)) continue;
    seen.add(s.placeId);
    places.push({
      id: s.placeId,
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      zone: s.zone
    });
  }

  return places;
}

function indexHoursByPlaceAndTime(hours) {
  const byPlace = new Map();
  if (!Array.isArray(hours)) return byPlace;

  for (const h of hours) {
    if (!h || !h.placeId || !isFiniteNum(h.validUtc)) continue;
    let timeMap = byPlace.get(h.placeId);
    if (!timeMap) {
      timeMap = new Map();
      byPlace.set(h.placeId, timeMap);
    }
    const prev = timeMap.get(h.validUtc);
    if (!prev || (isFiniteNum(h.fetchedUtc) && (!isFiniteNum(prev.fetchedUtc) || h.fetchedUtc >= prev.fetchedUtc))) {
      timeMap.set(h.validUtc, h);
    }
  }

  return byPlace;
}

function buildSegmentFromHour(sample, arrivalUtc, hour) {
  const intervalStartUtc = Math.floor(arrivalUtc / HOUR_MS) * HOUR_MS;
  const intervalEndUtc = intervalStartUtc + HOUR_MS;
  const zone =
    hour && typeof hour.zone === 'string' && hour.zone.trim()
      ? hour.zone.trim()
      : sample.zone || 'Asia/Jakarta';
  const rainPct = hour && isFiniteNum(hour.rainPct) ? hour.rainPct : null;
  const rainMm = hour && isFiniteNum(hour.rainMm) ? hour.rainMm : null;
  const tempC = hour && isFiniteNum(hour.tempC) ? hour.tempC : null;
  const feelsC = hour && isFiniteNum(hour.feelsC) ? hour.feelsC : null;
  const windKmh = hour && isFiniteNum(hour.windKmh) ? hour.windKmh : null;
  const code = hour && isFiniteNum(hour.code) ? hour.code : null;
  const gridLat = hour && isFiniteNum(hour.gridLat) ? hour.gridLat : null;
  const gridLon = hour && isFiniteNum(hour.gridLon) ? hour.gridLon : null;

  const hasForecast = Boolean(hour && rainPct !== null);
  let missingReason = null;
  if (!hour) {
    missingReason = 'Prakiraan tidak tersedia untuk interval jam tiba ini';
  } else if (rainPct === null) {
    missingReason = 'Peluang hujan kosong pada interval ini';
  }

  return {
    index: sample.index,
    placeId: sample.placeId,
    name: sample.name,
    roadName: sample.roadName,
    lat: sample.lat,
    lon: sample.lon,
    cumDurationS: sample.cumDurationS,
    cumDistanceM: sample.cumDistanceM,
    arrivalUtc,
    intervalStartUtc,
    intervalEndUtc,
    zone,
    hour: hour || null,
    rainPct,
    rainMm,
    tempC,
    feelsC,
    windKmh,
    code,
    gridLat,
    gridLon,
    source: hour?.source || null,
    fetchedUtc: hour && isFiniteNum(hour.fetchedUtc) ? hour.fetchedUtc : null,
    hasForecast,
    missingReason
  };
}

export function journey(route, departureUtc, hours, options = {}) {
  if (!isFiniteNum(departureUtc)) return [];
  const samples = sampleRoutePoints(route, options.maxSamples ?? MAX_ROUTE_SAMPLES);
  if (samples.length === 0) return [];

  const byPlace = indexHoursByPlaceAndTime(hours);

  return samples.map((sample, idx) => {
    const arrivalUtc = Math.round(departureUtc + sample.cumDurationS * 1000);
    const intervalStartUtc = Math.floor(arrivalUtc / HOUR_MS) * HOUR_MS;

    let hour = byPlace.get(sample.placeId)?.get(intervalStartUtc) || null;
    // Allow matching origin/destination IDs if caller provided hours keyed by route.origin.id / route.destination.id
    if (!hour && idx === 0 && route?.origin?.id) {
      hour = byPlace.get(route.origin.id)?.get(intervalStartUtc) || null;
    }
    if (!hour && idx === samples.length - 1 && route?.destination?.id) {
      hour = byPlace.get(route.destination.id)?.get(intervalStartUtc) || null;
    }

    return buildSegmentFromHour(sample, arrivalUtc, hour);
  });
}

function summarizeOption(offsetHours, departureUtc, segments) {
  const validSegments = segments.filter((s) => s.hasForecast);
  const validRainPcts = validSegments.map((s) => s.rainPct).filter(isFiniteNum);
  const validRainMms = segments.map((s) => s.rainMm).filter(isFiniteNum);

  const totalSamples = segments.length;
  const validSamples = validSegments.length;
  const missingSamples = totalSamples - validSamples;
  const complete = totalSamples > 0 && validSamples === totalSamples;

  const peakRainPct = validRainPcts.length > 0 ? round1(Math.max(...validRainPcts)) : null;
  const peakRainMm = validRainMms.length > 0 ? round1(Math.max(...validRainMms)) : null;

  const gridSet = new Set();
  for (const s of segments) {
    if (isFiniteNum(s.gridLat) && isFiniteNum(s.gridLon)) {
      gridSet.add(`${s.gridLat.toFixed(4)},${s.gridLon.toFixed(4)}`);
    }
  }

  const firstInterval = segments[0]?.intervalStartUtc ?? null;
  const lastInterval = segments[segments.length - 1]?.intervalStartUtc ?? null;
  const originZone = segments[0]?.zone || null;
  const destinationZone = segments[segments.length - 1]?.zone || null;

  return {
    offsetHours,
    label: offsetHours === 0 ? 'Berangkat sesuai pilihan' : `+${offsetHours} jam kemudian`,
    departureUtc,
    arrivalEndUtc: segments[segments.length - 1]?.arrivalUtc ?? departureUtc,
    segments,
    totalSamples,
    validSamples,
    missingSamples,
    complete,
    peakRainPct,
    peakRainMm,
    uniqueGridCells: gridSet.size,
    originZone,
    destinationZone,
    crossesTimezone: Boolean(originZone && destinationZone && originZone !== destinationZone),
    crossesHourBoundary: firstInterval !== null && lastInterval !== null && firstInterval !== lastInterval,
    isBest: false,
    statusNote: complete
      ? `Cakupan lengkap (${validSamples}/${totalSamples} titik)`
      : `Cakupan tidak lengkap (${validSamples}/${totalSamples} titik) · tidak dapat dinobatkan terbaik`
  };
}

export function compareDepartures(route, departureUtc, hours, offsetsHours = [0, 1, 2], options = {}) {
  const offsets = Array.isArray(offsetsHours) && offsetsHours.length > 0 ? offsetsHours : [0, 1, 2];
  const evaluated = offsets.map((offset) => {
    const depUtc = Math.round(departureUtc + offset * HOUR_MS);
    const segs = journey(route, depUtc, hours, options);
    return summarizeOption(offset, depUtc, segs);
  });

  const eligible = evaluated
    .filter((opt) => opt.complete && isFiniteNum(opt.peakRainPct))
    .slice()
    .sort((a, b) => {
      if (a.peakRainPct !== b.peakRainPct) return a.peakRainPct - b.peakRainPct;
      const mmA = isFiniteNum(a.peakRainMm) ? a.peakRainMm : Infinity;
      const mmB = isFiniteNum(b.peakRainMm) ? b.peakRainMm : Infinity;
      if (mmA !== mmB) return mmA - mmB;
      return a.departureUtc - b.departureUtc;
    });

  let bestOption = null;
  if (eligible.length > 0) {
    eligible[0].isBest = true;
    bestOption = eligible[0];
  }

  let summaryNote;
  if (bestOption) {
    summaryNote = `Pilihan terbaik dengan cakupan lengkap: ${bestOption.label} (peluang hujan tertinggi ${bestOption.peakRainPct}%).`;
  } else {
    summaryNote =
      'Belum ada opsi keberangkatan dengan cakupan prakiraan lengkap di seluruh titik sampel, sehingga tidak ada pilihan yang dinobatkan terbaik.';
  }

  return {
    options: evaluated,
    bestOption,
    summaryNote,
    methodologyNote: JOURNEY_METHODOLOGY_NOTE,
    limitations: JOURNEY_LIMITATIONS
  };
}

export function fallbackOriginDestination(origin, destination, departureUtc, hours) {
  const safeOrigin = origin || DEFAULT_ROUTE_ENDPOINTS.origin;
  const safeDest = destination || DEFAULT_ROUTE_ENDPOINTS.destination;
  const byPlace = indexHoursByPlaceAndTime(hours);
  const intervalStartUtc = Math.floor(departureUtc / HOUR_MS) * HOUR_MS;

  const endpoints = [
    {
      index: 0,
      placeId: safeOrigin.id,
      name: safeOrigin.name,
      roadName: safeOrigin.name,
      lat: safeOrigin.lat,
      lon: safeOrigin.lon,
      cumDurationS: 0,
      cumDistanceM: 0,
      zone: safeOrigin.zone || 'Asia/Jakarta'
    },
    {
      index: 1,
      placeId: safeDest.id,
      name: safeDest.name,
      roadName: safeDest.name,
      lat: safeDest.lat,
      lon: safeDest.lon,
      cumDurationS: 0,
      cumDistanceM: 0,
      zone: safeDest.zone || safeOrigin.zone || 'Asia/Jakarta'
    }
  ];

  const segments = endpoints.map((pt) => {
    const hour = byPlace.get(pt.placeId)?.get(intervalStartUtc) || null;
    return buildSegmentFromHour(pt, departureUtc, hour);
  });

  return {
    isFallback: true,
    departureUtc,
    segments,
    notice:
      'Data geometri rute tidak tersedia. Menampilkan prakiraan pada titik asal dan tujuan saja tanpa estimasi waktu tempuh per ruas.',
    limitations: JOURNEY_LIMITATIONS
  };
}
