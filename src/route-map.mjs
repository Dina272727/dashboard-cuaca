export const RAIN_BANDS = [
  { id: 'low', label: '0–19%', min: 0, max: 19.999, color: '#0d7a6c', textColor: '#ffffff' },
  { id: 'mid', label: '20–49%', min: 20, max: 49.999, color: '#d99012', textColor: '#0f1c2a' },
  { id: 'high', label: '50–74%', min: 50, max: 74.999, color: '#d14d1f', textColor: '#ffffff' },
  { id: 'very-high', label: '75–100%', min: 75, max: 100, color: '#c52b44', textColor: '#ffffff' }
];

export const MISSING_RAIN_COLOR = '#8190a0';

const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function round6(v) {
  return Math.round(v * 1_000_000) / 1_000_000;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtNum(v, decimals = 0) {
  if (!isFiniteNum(v)) return '—';
  const rounded = decimals === 0 ? Math.round(v) : Number(v.toFixed(decimals));
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : decimals,
    maximumFractionDigits: decimals
  }).format(rounded);
}

export function rainStyleFor(rainPct, hasForecast = true) {
  if (!hasForecast || !isFiniteNum(rainPct)) {
    return {
      id: 'missing',
      label: 'Data kosong',
      color: MISSING_RAIN_COLOR,
      textColor: '#ffffff',
      dashed: true
    };
  }
  const clamped = Math.max(0, Math.min(100, rainPct));
  const band = RAIN_BANDS.find((b) => clamped >= b.min && clamped <= b.max) || RAIN_BANDS[RAIN_BANDS.length - 1];
  return {
    id: band.id,
    label: band.label,
    color: band.color,
    textColor: band.textColor,
    dashed: false
  };
}

function normalizePoints(route) {
  if (!route || !Array.isArray(route.points)) return [];
  return route.points.filter((p) => p && isFiniteNum(p.lat) && isFiniteNum(p.lon) && isFiniteNum(p.cumDurationS));
}

function computeBearingDeg(lat1, lon1, lat2, lon2) {
  const dLat = lat2 - lat1;
  const dLon = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  if (Math.abs(dLat) < 1e-9 && Math.abs(dLon) < 1e-9) return 0;
  const rad = Math.atan2(dLon, dLat);
  return ((rad * 180) / Math.PI + 360) % 360;
}

function activeSegmentForTime(segments, elapsedS) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return { index: -1, segment: null };
  }
  if (segments.length === 1) {
    return { index: 0, segment: segments[0] };
  }
  for (let i = 0; i < segments.length - 1; i++) {
    const mid = (segments[i].cumDurationS + segments[i + 1].cumDurationS) / 2;
    if (elapsedS <= mid) {
      return { index: i, segment: segments[i] };
    }
  }
  return { index: segments.length - 1, segment: segments[segments.length - 1] };
}

export function interpolateRouteAtTime(route, elapsedS, segments = []) {
  const pts = normalizePoints(route);
  if (pts.length === 0) {
    return {
      lat: -6.96877,
      lon: 107.62833,
      elapsedS: 0,
      totalDurationS: 0,
      progress: 0,
      cumDistanceM: 0,
      roadName: '',
      bearingDeg: 0,
      activeSegmentIndex: -1,
      activeSegment: null
    };
  }

  const totalDurationS = isFiniteNum(route.durationS)
    ? route.durationS
    : pts[pts.length - 1].cumDurationS;
  const clamped = Math.max(0, Math.min(totalDurationS, isFiniteNum(elapsedS) ? elapsedS : 0));
  const progress = totalDurationS > 0 ? clamped / totalDurationS : 0;

  let lat = pts[0].lat;
  let lon = pts[0].lon;
  let cumDistanceM = pts[0].cumDistanceM || 0;
  let roadName = pts[0].roadName || '';
  let bearingDeg = pts.length > 1 ? computeBearingDeg(pts[0].lat, pts[0].lon, pts[1].lat, pts[1].lon) : 0;

  if (clamped >= pts[pts.length - 1].cumDurationS) {
    const last = pts[pts.length - 1];
    const prev = pts[Math.max(0, pts.length - 2)];
    lat = last.lat;
    lon = last.lon;
    cumDistanceM = last.cumDistanceM || 0;
    roadName = last.roadName || '';
    bearingDeg = computeBearingDeg(prev.lat, prev.lon, last.lat, last.lon);
  } else {
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      if (clamped <= b.cumDurationS) {
        const span = b.cumDurationS - a.cumDurationS;
        const t = span > 0 ? (clamped - a.cumDurationS) / span : 0;
        lat = round6(a.lat + (b.lat - a.lat) * t);
        lon = round6(a.lon + (b.lon - a.lon) * t);
        cumDistanceM = (a.cumDistanceM || 0) + ((b.cumDistanceM || 0) - (a.cumDistanceM || 0)) * t;
        roadName = b.roadName || a.roadName || '';
        bearingDeg = computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
        break;
      }
    }
  }

  const { index: activeSegmentIndex, segment: activeSegment } = activeSegmentForTime(segments, clamped);

  return {
    lat,
    lon,
    elapsedS: clamped,
    totalDurationS,
    progress,
    cumDistanceM,
    roadName,
    bearingDeg,
    activeSegmentIndex,
    activeSegment
  };
}

function sliceRouteLatLngs(route, startS, endS) {
  const pts = normalizePoints(route);
  if (pts.length === 0) return [];
  const startPt = interpolateRouteAtTime(route, startS);
  const endPt = interpolateRouteAtTime(route, endS);

  const coords = [[startPt.lat, startPt.lon]];
  for (const p of pts) {
    if (p.cumDurationS > startS && p.cumDurationS < endS) {
      coords.push([p.lat, p.lon]);
    }
  }
  coords.push([endPt.lat, endPt.lon]);
  return coords;
}

export function buildColoredRouteSegments(route, segments) {
  const pts = normalizePoints(route);
  if (pts.length < 2 || !Array.isArray(segments) || segments.length === 0) return [];

  const totalDurationS = isFiniteNum(route.durationS)
    ? route.durationS
    : pts[pts.length - 1].cumDurationS;

  return segments.map((seg, i) => {
    const startS = i === 0 ? 0 : (segments[i - 1].cumDurationS + seg.cumDurationS) / 2;
    const endS = i === segments.length - 1 ? totalDurationS : (seg.cumDurationS + segments[i + 1].cumDurationS) / 2;
    const style = rainStyleFor(seg.rainPct, seg.hasForecast);
    return {
      index: i,
      segment: seg,
      startS,
      endS,
      latlngs: sliceRouteLatLngs(route, startS, endS),
      color: style.color,
      textColor: style.textColor,
      dashed: style.dashed,
      rainPct: seg.rainPct,
      hasForecast: seg.hasForecast
    };
  });
}

function vehicleIconHtml(bearingDeg) {
  const deg = Math.round(isFiniteNum(bearingDeg) ? bearingDeg : 0);
  return `
    <div class="pln-veh" style="--veh-rot:${deg}deg">
      <span class="pln-veh-pulse" aria-hidden="true"></span>
      <span class="pln-veh-core" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 4l6 14-6-3.5L6 18z" fill="currentColor"/>
        </svg>
      </span>
    </div>
  `;
}

export function shortPlaceLabel(name, fallback = '') {
  if (typeof name !== 'string' || !name.trim()) return fallback;
  const primary = name.split(/[,(]/)[0].trim() || name.trim();
  if (primary.length <= 18) return primary;
  return `${primary.slice(0, 17).trimEnd()}…`;
}

export function computePlaybackSpeed(durationS) {
  if (!isFiniteNum(durationS) || durationS <= 0) return 60;
  if (durationS <= 1200) return 60;
  return Math.max(60, Math.round(durationS / 14 / 30) * 30);
}

export function pinSideFor(index, totalCount) {
  if (index === 0) return 'left';
  if (index === 1) return 'above';
  if (index === 2) return 'below';
  if (index === totalCount - 1) return 'right';
  return index % 2 ? 'right' : 'left';
}

function samplePinHtml(index, seg, totalCount, isActive, endpointLabels = {}) {
  // The first three samples cluster on the loop by campus or start junction.
  // Fan their labels out, then alternate sides along the rest of the route.
  const side = pinSideFor(index, totalCount);
  const style = rainStyleFor(seg.rainPct, seg.hasForecast);
  const rainText = seg.hasForecast ? `${fmtNum(seg.rainPct, 0)}%` : '—';
  const roleTag =
    index === 0
      ? shortPlaceLabel(endpointLabels.origin || seg.name, 'Asal')
      : index === totalCount - 1
        ? shortPlaceLabel(endpointLabels.destination || seg.name, 'Tujuan')
        : '';
  return `
    <div class="pln-pin pln-pin-${side}${isActive ? ' pln-pin-active' : ''}${style.dashed ? ' pln-pin-missing' : ''}" style="--pin-bg:${style.color};--pin-fg:${style.textColor}">
      <span class="pln-pin-num">${index + 1}</span>
      <span class="pln-pin-val">${escapeHtml(rainText)}</span>
      ${roleTag ? `<span class="pln-pin-role">${escapeHtml(roleTag)}</span>` : ''}
    </div>
  `;
}

export function createRouteMap(container, options = {}) {
  const getLeaflet = () => options.L || (typeof window !== 'undefined' ? window.L : null);
  const fixedSpeedMultiplier = isFiniteNum(options.speedMultiplier) && options.speedMultiplier > 0 ? options.speedMultiplier : null;
  let activeSpeedMultiplier = fixedSpeedMultiplier || 60;
  const checkReducedMotion = () => {
    if (typeof options.reducedMotion === 'boolean') return options.reducedMotion;
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    return false;
  };

  let map = null;
  let routeGroup = null;
  let markersGroup = null;
  let sampleMarkers = [];
  let vehicleMarker = null;
  let currentRoute = null;
  let currentSegments = [];
  let elapsedS = 0;
  let playing = false;
  let rafId = null;
  let stepTimerId = null;
  let lastTs = null;
  let destroyed = false;
  let resizeObserver = null;

  function syncPinStates(frame) {
    if (!sampleMarkers.length) return;
    const passingWindowS = Math.max(45, (frame.totalDurationS || 843) * 0.065);
    sampleMarkers.forEach(({ marker, seg, idx }) => {
      const isActive = idx === frame.activeSegmentIndex;
      const isPassing = Math.abs(frame.elapsedS - seg.cumDurationS) <= passingWindowS;
      const isEndpoint = idx === 0 || idx === currentSegments.length - 1;
      marker.setZIndexOffset(isActive ? 650 : isEndpoint ? 500 : 300);
      const pinEl = marker.getElement?.()?.querySelector?.('.pln-pin');
      if (pinEl) {
        pinEl.classList.toggle('pln-pin-active', isActive);
        pinEl.classList.toggle('pln-pin-passing', isPassing);
      }
    });
  }

  function emitFrame() {
    const frame = interpolateRouteAtTime(currentRoute, elapsedS, currentSegments);
    if (vehicleMarker) {
      vehicleMarker.setLatLng([frame.lat, frame.lon]);
      const L = getLeaflet();
      if (L) {
        vehicleMarker.setIcon(
          L.divIcon({
            className: 'pln-veh-wrap',
            html: vehicleIconHtml(frame.bearingDeg),
            iconSize: [30, 30],
            iconAnchor: [15, 15]
          })
        );
      }
    }
    syncPinStates(frame);
    options.onFrame?.({
      ...frame,
      playing,
      speedMultiplier: activeSpeedMultiplier,
      mounted: Boolean(map)
    });
  }

  function stopTimers() {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
    }
    rafId = null;
    if (stepTimerId !== null) {
      clearInterval(stepTimerId);
      stepTimerId = null;
    }
    lastTs = null;
  }

  function fitRoute(animate = false) {
    if (!map || !currentRoute) return;
    const pts = normalizePoints(currentRoute);
    if (pts.length < 2) return;
    const bounds = pts.map((p) => [p.lat, p.lon]);
    const isNarrow = container && container.clientWidth > 0 && container.clientWidth < 520;
    map.fitBounds(bounds, {
      paddingTopLeft: isNarrow ? [38, 42] : [52, 46],
      paddingBottomRight: isNarrow ? [38, 66] : [52, 66],
      maxZoom: 15,
      animate
    });
  }

  function redrawLayers(shouldFit) {
    const L = getLeaflet();
    if (!map || !L || !currentRoute) return;
    routeGroup.clearLayers();
    markersGroup.clearLayers();
    sampleMarkers = [];

    const fullPts = normalizePoints(currentRoute).map((p) => [p.lat, p.lon]);
    if (fullPts.length >= 2) {
      // Crisp light casing behind colored segments for contrast over OSM streets
      routeGroup.addLayer(
        L.polyline(fullPts, {
          color: '#0f1c2a',
          weight: 9,
          opacity: 0.16,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: false
        })
      );
    }

    const colored = buildColoredRouteSegments(currentRoute, currentSegments);
    if (colored.length > 0) {
      for (const seg of colored) {
        const poly = L.polyline(seg.latlngs, {
          color: seg.color,
          weight: 5.5,
          opacity: seg.dashed ? 0.85 : 0.96,
          dashArray: seg.dashed ? '7 7' : null,
          lineCap: 'round',
          lineJoin: 'round'
        });
        const rainLabel = seg.hasForecast ? `${fmtNum(seg.rainPct, 0)}%` : 'Data kosong';
        poly.bindTooltip(
          `<strong>${escapeHtml(seg.segment.name)}</strong><br>Peluang hujan: ${escapeHtml(rainLabel)}`,
          { sticky: true, direction: 'top' }
        );
        poly.on('click', () => {
          seek(seg.segment.cumDurationS);
          options.onSelectSegment?.(seg.index);
        });
        routeGroup.addLayer(poly);
      }
    } else if (fullPts.length >= 2) {
      // Geometry-only rendering when weather segments are unavailable
      routeGroup.addLayer(
        L.polyline(fullPts, {
          color: MISSING_RAIN_COLOR,
          weight: 5.5,
          opacity: 0.9,
          dashArray: '8 7',
          lineCap: 'round',
          lineJoin: 'round'
        })
      );
    }

    const endpointLabels = {
      origin: currentRoute?.origin?.name,
      destination: currentRoute?.destination?.name
    };

    currentSegments.forEach((seg, idx) => {
      const icon = L.divIcon({
        className: 'pln-pin-wrap',
        html: samplePinHtml(idx, seg, currentSegments.length, false, endpointLabels),
        iconSize: [0, 0]
      });
      const marker = L.marker([seg.lat, seg.lon], {
        icon,
        title: `Titik ${idx + 1}: ${seg.name}`,
        zIndexOffset: idx === 0 || idx === currentSegments.length - 1 ? 500 : 300
      });
      const rainLabel = seg.hasForecast ? `${fmtNum(seg.rainPct, 0)}%` : 'Tidak tersedia';
      const mmLabel = isFiniteNum(seg.rainMm) ? ` · ${fmtNum(seg.rainMm, 1)} mm` : '';
      marker.bindTooltip(
        `<strong>#${idx + 1} ${escapeHtml(seg.name)}</strong><br>Hujan: ${escapeHtml(rainLabel)}${escapeHtml(mmLabel)}`,
        { direction: 'top', offset: [0, -10] }
      );
      marker.on('click', () => {
        seek(seg.cumDurationS);
        options.onSelectSegment?.(idx);
      });
      markersGroup.addLayer(marker);
      sampleMarkers.push({ marker, seg, idx });
    });

    const startFrame = interpolateRouteAtTime(currentRoute, elapsedS, currentSegments);
    if (!vehicleMarker) {
      vehicleMarker = L.marker([startFrame.lat, startFrame.lon], {
        icon: L.divIcon({
          className: 'pln-veh-wrap',
          html: vehicleIconHtml(startFrame.bearingDeg),
          iconSize: [30, 30],
          iconAnchor: [15, 15]
        }),
        title: 'Simulasi posisi kendaraan',
        zIndexOffset: 1000,
        interactive: false
      }).addTo(map);
    }

    if (shouldFit) {
      fitRoute(false);
    }
    emitFrame();
  }

  function mount() {
    if (destroyed) return false;
    if (map) return true;
    const L = getLeaflet();
    if (!L || !container) return false;

    const reduced = checkReducedMotion();
    map = L.map(container, {
      scrollWheelZoom: false,
      zoomControl: false,
      zoomSnap: 0.25,
      minZoom: 10,
      maxZoom: 18,
      zoomAnimation: !reduced
    });

    L.control.zoom({ position: 'topright' }).addTo(map);
    L.tileLayer(options.tileUrl || DEFAULT_TILE_URL, {
      maxZoom: 19,
      attribution: options.attribution || DEFAULT_ATTRIBUTION
    })
      .on('tileerror', () => {
        options.onTileError?.('Sebagian ubin peta gagal dimuat. Jalur warna hujan dan tabel tetap tersedia.');
      })
      .addTo(map);

    routeGroup = L.layerGroup().addTo(map);
    markersGroup = L.layerGroup().addTo(map);

    if (typeof ResizeObserver !== 'undefined' && container instanceof Element) {
      let width = container.clientWidth;
      resizeObserver = new ResizeObserver(() => {
        if (map && container.clientWidth > 0 && container.clientHeight > 0) {
          map.invalidateSize({ pan: false, animate: false });
          if (width !== container.clientWidth) fitRoute(false);
          width = container.clientWidth;
        }
      });
      resizeObserver.observe(container);
    }

    if (currentRoute) {
      redrawLayers(true);
    }
    return true;
  }

  function setData(route, segments, { fit = true, resetTime = false } = {}) {
    currentRoute = route || null;
    currentSegments = Array.isArray(segments) ? segments : [];
    const total = isFiniteNum(currentRoute?.durationS) ? currentRoute.durationS : 0;
    activeSpeedMultiplier = fixedSpeedMultiplier || computePlaybackSpeed(total);
    if (resetTime || elapsedS > total) {
      elapsedS = 0;
    }
    if (map && currentRoute) {
      redrawLayers(fit);
    } else {
      emitFrame();
    }
  }

  function pause() {
    if (!playing && rafId === null && stepTimerId === null) return;
    playing = false;
    stopTimers();
    emitFrame();
  }

  function play() {
    if (!currentRoute || destroyed) return;
    const total = isFiniteNum(currentRoute.durationS) ? currentRoute.durationS : 0;
    if (total <= 0) return;
    if (elapsedS >= total - 0.5) {
      elapsedS = 0;
    }
    if (playing) return;
    playing = true;
    emitFrame();

    if (checkReducedMotion() || typeof requestAnimationFrame !== 'function') {
      // Calm stepped progression across route samples under reduced motion
      const stepTimes = currentSegments.length >= 2
        ? currentSegments.map((s) => s.cumDurationS)
        : [0, total];
      stepTimerId = setInterval(() => {
        if (!playing || destroyed) {
          stopTimers();
          return;
        }
        const nextTime = stepTimes.find((t) => t > elapsedS + 0.5);
        if (nextTime === undefined) {
          elapsedS = total;
          playing = false;
          stopTimers();
          emitFrame();
          return;
        }
        elapsedS = nextTime;
        emitFrame();
      }, 900);
      return;
    }

    lastTs = null;
    const tick = (ts) => {
      if (!playing || destroyed) return;
      if (lastTs === null) {
        lastTs = ts;
      } else {
        const dtSec = Math.min(0.25, Math.max(0, (ts - lastTs) / 1000));
        lastTs = ts;
        elapsedS += dtSec * activeSpeedMultiplier;
      }

      if (elapsedS >= total) {
        elapsedS = total;
        playing = false;
        stopTimers();
        emitFrame();
        return;
      }

      emitFrame();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  }

  function replay() {
    pause();
    elapsedS = 0;
    emitFrame();
    play();
  }

  function seek(targetSec) {
    const total = isFiniteNum(currentRoute?.durationS) ? currentRoute.durationS : 0;
    elapsedS = Math.max(0, Math.min(total, isFiniteNum(targetSec) ? targetSec : 0));
    emitFrame();
  }

  function invalidateSize(refit = false) {
    if (!map) return;
    map.invalidateSize({ pan: false, animate: false });
    if (refit) {
      fitRoute(false);
    }
  }

  function destroy() {
    destroyed = true;
    playing = false;
    stopTimers();
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (map) {
      map.remove();
      map = null;
    }
    routeGroup = null;
    markersGroup = null;
    sampleMarkers = [];
    vehicleMarker = null;
  }

  return {
    mount,
    setData,
    play,
    pause,
    replay,
    seek,
    invalidateSize,
    isMounted: () => Boolean(map),
    isPlaying: () => playing,
    getState: () => ({
      ...interpolateRouteAtTime(currentRoute, elapsedS, currentSegments),
      playing,
      speedMultiplier: activeSpeedMultiplier,
      mounted: Boolean(map)
    }),
    destroy
  };
}
