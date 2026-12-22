import {
  ACTIVITY_DISCLAIMER,
  ACTIVITY_PRESETS,
  evaluateActivity,
  getPresetById
} from './activity.mjs';
import {
  DEFAULT_ROUTE_ENDPOINTS,
  JOURNEY_FERRY_NOTICE,
  JOURNEY_LIMITATIONS,
  JOURNEY_METHODOLOGY_NOTE,
  compareDepartures,
  fallbackOriginDestination,
  journey,
  resolveOriginZone,
  routeSamplePlaces
} from './journey.mjs';
import {
  RAIN_BANDS,
  computePlaybackSpeed,
  createRouteMap,
  rainStyleFor,
  shortPlaceLabel
} from './route-map.mjs';
import { initRoutePicker } from './route-picker.mjs';
import { fetchDrivingRoute } from './routing.mjs';

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;

const LIGHT_MODES = [
  { id: 'any', label: 'Bebas (siang/malam)', daylightRange: null, preferredHours: null },
  { id: 'daylight', label: 'Siang (06.00–17.00)', daylightRange: [6, 17], preferredHours: null },
  { id: 'early', label: 'Pagi–Sore (05.00–18.00)', daylightRange: [5, 18], preferredHours: null },
  { id: 'sun', label: 'Terik jemur (08.00–16.00)', daylightRange: [8, 16], preferredHours: null },
  { id: 'golden', label: 'Cahaya lembut (06–08 & 16–17)', daylightRange: [6, 17], preferredHours: [6, 7, 8, 16, 17] }
];

function isFiniteNum(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtNum(v, decimals = 1) {
  if (!isFiniteNum(v)) return '—';
  const rounded = decimals === 0 ? Math.round(v) : Number(v.toFixed(decimals));
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : decimals,
    maximumFractionDigits: decimals
  }).format(rounded);
}

function fmtDurationBrief(seconds) {
  if (!isFiniteNum(seconds) || seconds < 0) return '—';
  const totalMin = Math.round(seconds / 60);
  if (totalMin < 60) return `${totalMin} mnt`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `${h} jam ${m} mnt` : `${h} jam`;
}

function fmtSegmentOffset(seconds) {
  if (!isFiniteNum(seconds) || seconds < 0) return '—';
  if (seconds < 3600) return `+${fmtNum(seconds / 60, 1)} mnt`;
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `+${h}j ${m}m` : `+${h}j`;
}

function fmtElapsedPair(elapsedS, totalS) {
  if (!isFiniteNum(totalS) || totalS <= 0) return '+0 mnt';
  if (totalS < 3600) {
    return `+${fmtNum(elapsedS / 60, 1)} / ${fmtNum(totalS / 60, 1)} mnt`;
  }
  const fmtHM = (s) => {
    const mins = Math.round(s / 60);
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}j ${String(m).padStart(2, '0')}m`;
  };
  return `+${fmtHM(elapsedS)} / ${fmtHM(totalS)}`;
}

function toSafeErrorMessage(err, fallback) {
  const raw = typeof err?.message === 'string' ? err.message.trim() : '';
  if (!raw || raw.length > 220 || /<|>|https?:\/\/|TypeError|SyntaxError|Failed to fetch|NetworkError/i.test(raw)) {
    return fallback;
  }
  return raw;
}

function zoneShortLabel(zone) {
  if (zone === 'Asia/Jakarta' || zone === 'Asia/Pontianak') return 'WIB';
  if (zone === 'Asia/Makassar') return 'WITA';
  if (zone === 'Asia/Jayapura') return 'WIT';
  return zone || 'WIB';
}

function safeFormat(utcMs, zone, options) {
  if (!isFiniteNum(utcMs)) return '—';
  const z = typeof zone === 'string' && zone.trim() ? zone.trim() : 'Asia/Jakarta';
  try {
    return new Intl.DateTimeFormat('id-ID', { timeZone: z, ...options }).format(new Date(utcMs));
  } catch {
    return new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(new Date(utcMs));
  }
}

function fmtHourMin(utcMs, zone) {
  return safeFormat(utcMs, zone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':', '.');
}

function fmtDayShort(utcMs, zone) {
  return safeFormat(utcMs, zone, { weekday: 'short', day: 'numeric', month: 'short' });
}

function fmtWindowRange(startUtc, endUtc, zone) {
  const day = fmtDayShort(startUtc, zone);
  const start = fmtHourMin(startUtc, zone);
  const end = fmtHourMin(endUtc, zone);
  return `${day} · ${start}–${end} ${zoneShortLabel(zone)}`;
}

function fmtDateTime(utcMs, zone) {
  if (!isFiniteNum(utcMs)) return '—';
  return `${fmtDayShort(utcMs, zone)}, ${fmtHourMin(utcMs, zone)} ${zoneShortLabel(zone)}`;
}

export function prioritizeWindowReasons(win, maxCount = 3) {
  const limit = Math.max(1, Math.floor(Number(maxCount) || 3));
  const breakdown = Array.isArray(win?.breakdown) ? win.breakdown : [];
  if (breakdown.length === 0) {
    return (Array.isArray(win?.reasons) ? win.reasons : [])
      .slice(0, limit)
      .map((text) => ({ text, penalty: false, key: null }));
  }

  const penalties = [];
  const fulfilled = [];

  for (const b of breakdown) {
    if (b.missingHours > 0) {
      penalties.push({
        key: b.key,
        penalty: true,
        text: `${b.label}: data kosong di ${b.missingHours}/${b.totalHours} jam`
      });
    } else if (!b.passed) {
      const validVals = Array.isArray(b.values) ? b.values.filter((v) => v !== null && v !== undefined) : [];
      const valText =
        validVals.length > 0
          ? validVals
              .map((v) =>
                b.key === 'daylight'
                  ? `${String(v).padStart(2, '0')}.00`
                  : `${fmtNum(v, 1)}${b.unit && b.unit !== 'jam lokal' ? (b.unit === '%' ? '%' : ` ${b.unit}`) : ''}`
              )
              .join(', ')
          : '';
      const detail = valText ? `${b.label} ${valText}` : b.label;
      penalties.push({
        key: b.key,
        penalty: true,
        text: `${detail} belum memenuhi ${b.ruleText} (${b.matchedHours}/${b.totalHours} jam)`
      });
    } else {
      fulfilled.push({
        key: b.key,
        penalty: false,
        text: `${b.label} memenuhi ${b.ruleText} (${b.matchedHours}/${b.totalHours} jam)`
      });
    }
  }

  return [...penalties, ...fulfilled].slice(0, limit);
}

export function dispatchShowWeather(target, placeId, atUtc) {
  if (!target || typeof target.dispatchEvent !== 'function') return false;
  if (typeof placeId !== 'string' || !placeId.trim() || !isFiniteNum(atUtc)) return false;
  const EventCtor = typeof CustomEvent === 'function' ? CustomEvent : null;
  if (!EventCtor) return false;
  target.dispatchEvent(
    new EventCtor('langit:show-weather', {
      detail: { placeId: placeId.trim(), atUtc: Math.round(atUtc) }
    })
  );
  return true;
}

function isElementVisible(el) {
  if (!el) return false;
  if (el.hidden === true) return false;
  if (typeof el.hasAttribute === 'function' && el.hasAttribute('hidden')) return false;
  if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function' &&
    el.isConnected
  ) {
    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
  }
  return true;
}

function ensureStylesheet(targetRoot) {
  if (typeof document === 'undefined' || !targetRoot) return;
  if (document.querySelector('link[data-pln-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./journey.css', import.meta.url).href;
  link.setAttribute('data-pln-css', '1');
  (document.head || targetRoot).appendChild(link);
}

function inferLightMode(prefs) {
  if (Array.isArray(prefs?.preferredHours) && prefs.preferredHours.length > 0) return 'golden';
  if (!Array.isArray(prefs?.daylightRange)) return 'any';
  const [a, b] = prefs.daylightRange;
  if (a === 5 && b === 18) return 'early';
  if (a === 8 && b === 16) return 'sun';
  return 'daylight';
}

function presetToEditableState(preset) {
  const p = preset.preferences || {};
  const mandatorySet = new Set(Array.isArray(p.mandatory) ? p.mandatory : ['rainPct']);
  return {
    presetId: preset.id,
    durationHours: preset.durationHours || 1,
    maxRainPct: isFiniteNum(p.maxRainPct) ? p.maxRainPct : 30,
    rainMandatory: mandatorySet.has('rainPct'),
    minFeelsC: isFiniteNum(p.minFeelsC) ? p.minFeelsC : '',
    maxFeelsC: isFiniteNum(p.maxFeelsC) ? p.maxFeelsC : '',
    maxWindKmh: isFiniteNum(p.maxWindKmh) ? p.maxWindKmh : '',
    windMandatory: mandatorySet.has('windKmh'),
    maxRhPct: isFiniteNum(p.maxRhPct) ? p.maxRhPct : '',
    maxPm25: isFiniteNum(p.maxPm25) ? p.maxPm25 : '',
    lightMode: inferLightMode(p),
    lightMandatory: mandatorySet.has('daylight')
  };
}

function parseOptionalNum(val) {
  if (val === '' || val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function buildPreferencesFromState(state, placeId, zone, nowUtc) {
  const mandatory = [];
  if (state.rainMandatory) mandatory.push('rainPct');
  if (state.windMandatory) mandatory.push('windKmh');
  if (state.lightMandatory && state.lightMode !== 'any') mandatory.push('daylight');

  const light = LIGHT_MODES.find((m) => m.id === state.lightMode) || LIGHT_MODES[0];

  const prefs = {
    placeId,
    zone,
    nowUtc: isFiniteNum(nowUtc) ? nowUtc : undefined,
    mandatory
  };

  const maxRainPct = parseOptionalNum(state.maxRainPct);
  if (maxRainPct !== null) prefs.maxRainPct = maxRainPct;

  const minFeelsC = parseOptionalNum(state.minFeelsC);
  const maxFeelsC = parseOptionalNum(state.maxFeelsC);
  if (minFeelsC !== null) prefs.minFeelsC = minFeelsC;
  if (maxFeelsC !== null) prefs.maxFeelsC = maxFeelsC;

  const maxWindKmh = parseOptionalNum(state.maxWindKmh);
  if (maxWindKmh !== null) prefs.maxWindKmh = maxWindKmh;

  const maxRhPct = parseOptionalNum(state.maxRhPct);
  if (maxRhPct !== null) prefs.maxRhPct = maxRhPct;

  const maxPm25 = parseOptionalNum(state.maxPm25);
  if (maxPm25 !== null) prefs.maxPm25 = maxPm25;

  if (light.daylightRange) prefs.daylightRange = light.daylightRange;
  if (light.preferredHours) prefs.preferredHours = light.preferredHours;

  return prefs;
}

function renderFallbackRouteSvg(route, segments) {
  const pts = Array.isArray(route?.points) && route.points.length >= 2 ? route.points : segments;
  if (!pts || pts.length === 0) return '';

  const lats = pts.map((p) => p.lat);
  const lons = pts.map((p) => p.lon);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);

  const latSpan = Math.max(0.005, maxLat - minLat);
  const lonSpan = Math.max(0.005, maxLon - minLon);

  const width = 420;
  const height = 260;
  const padX = 56;
  const padY = 28;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const scale = Math.min(innerW / lonSpan, innerH / latSpan);
  const offsetX = padX + (innerW - lonSpan * scale) / 2;
  const offsetY = padY + (innerH - latSpan * scale) / 2;

  const project = (lat, lon) => ({
    x: Number((offsetX + (lon - minLon) * scale).toFixed(1)),
    y: Number((offsetY + (maxLat - lat) * scale).toFixed(1))
  });

  const polylinePoints = pts
    .map((p) => {
      const { x, y } = project(p.lat, p.lon);
      return `${x},${y}`;
    })
    .join(' ');

  const markersHtml = segments
    .map((seg, i) => {
      const { x, y } = project(seg.lat, seg.lon);
      const style = rainStyleFor(seg.rainPct, seg.hasForecast);
      const dash = style.dashed ? ' stroke-dasharray="3 2"' : '';
      return `
        <g>
          <circle cx="${x}" cy="${y}" r="9" fill="${style.color}" stroke="#0f1c2a" stroke-width="1.5"${dash} />
          <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${style.textColor}">${i + 1}</text>
        </g>`;
    })
    .join('');

  const originLabel = shortPlaceLabel(route?.origin?.name || segments[0]?.name, 'Asal');
  const destLabel = shortPlaceLabel(route?.destination?.name || segments[segments.length - 1]?.name, 'Tujuan');
  const startPt = project(segments[0].lat, segments[0].lon);
  const endPt = project(segments[segments.length - 1].lat, segments[segments.length - 1].lon);

  return `
    <svg class="pln-route-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Diagram cadangan jalur rute ${escapeHtml(route?.name || `${originLabel} ke ${destLabel}`)}">
      <rect x="0" y="0" width="${width}" height="${height}" fill="#eef1f3" />
      <polyline points="${polylinePoints}" fill="none" stroke="#8fa0af" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" />
      ${markersHtml}
      <text x="${Math.max(10, startPt.x - 14)}" y="${Math.min(height - 8, startPt.y + 4)}" text-anchor="end" font-size="11" font-weight="700" fill="#0f1c2a">${escapeHtml(originLabel)}</text>
      <text x="${Math.min(width - 10, endPt.x + 14)}" y="${Math.max(16, endPt.y + 4)}" font-size="11" font-weight="700" fill="#0f1c2a">${escapeHtml(destLabel)}</text>
    </svg>
  `;
}

export function initPlanner(activityRoot, journeyRoot, loadHours, options = {}) {
  const cssHost = activityRoot || journeyRoot;
  ensureStylesheet(cssHost);

  const pickerInitFn = options.initRoutePicker || initRoutePicker;
  const routingFetchFn = options.fetchDrivingRoute || fetchDrivingRoute;

  const state = {
    hours: [],
    places: [],
    view: { placeId: null, atUtc: null, layer: 'tempC', playing: false, speed: 1 },
    // Activity UI state
    act: presetToEditableState(ACTIVITY_PRESETS[0]),
    actRev: 0,
    lastActKey: null,
    lastActHoursRef: null,
    // Journey UI state
    journeyVisible: isElementVisible(journeyRoot),
    routeMode: 'example', // 'example' | 'custom'
    customOrigin: null,
    customDestination: null,
    route: options.routeData || null,
    routeLoading: false,
    routeError: null,
    routeFallbackMode: false,
    routeHours: [],
    routeHoursLoading: false,
    routeHoursError: null,
    routeHoursLoaded: false,
    routeReqSeq: 0,
    activeAbort: null,
    followDashboardTime: true,
    customBaseHourUtc: null,
    minuteOffset: 0,
    selectedOptionIdx: 0,
    activeDepartureUtc: null,
    activeZone: 'Asia/Jakarta',
    lastMapRouteId: null,
    lastMapOptionSig: null
  };

  let actRefs = null;
  let jrnRefs = null;
  let routeMap = null;
  let routePicker = null;
  let visibilityObserver = null;

  function getEventTarget() {
    return options.eventTarget || (typeof window !== 'undefined' ? window : null);
  }

  function activePlaceAndZone() {
    const place =
      state.places.find((p) => p && p.id === state.view?.placeId) ||
      state.places[0] ||
      { id: state.view?.placeId || 'bandung', name: state.view?.placeId || 'Lokasi aktif', zone: 'Asia/Jakarta' };
    return {
      place,
      placeId: place.id,
      zone: place.zone || 'Asia/Jakarta'
    };
  }

  // =========================================================================
  // ACTIVITY PANEL (T6)
  // =========================================================================

  function mountActivity() {
    if (!activityRoot || typeof document === 'undefined') return;
    const needsPanelClass = !activityRoot.classList.contains('panel');
    const wrap = document.createElement('div');
    wrap.className = `pln-scope${needsPanelClass ? ' panel pln-card-fallback' : ''}`;
    wrap.innerHTML = `
      <div class="pln-header">
        <div class="pln-header-main">
          <h2 class="pln-title">Rekomendasi Jam Aktivitas</h2>
          <p class="pln-subtitle" data-act-subtitle>Memilih jendela jam berurutan berdasarkan preferensi cuaca yang dapat dihitung ulang.</p>
        </div>
        <div class="pln-meta-pills" data-act-pills></div>
      </div>

      <div class="pln-activity-bar">
        <div class="pln-presets" role="group" aria-label="Preset aktivitas" data-act-presets></div>
        <div class="pln-duration-inline">
          <label class="pln-label" for="pln-act-duration">Durasi</label>
          <select id="pln-act-duration" class="pln-select" data-act-input="durationHours">
            <option value="1">1 jam</option>
            <option value="2">2 jam</option>
            <option value="3">3 jam</option>
            <option value="4">4 jam</option>
          </select>
        </div>
      </div>
      <p class="pln-preset-desc" data-act-preset-desc></p>

      <div data-act-results aria-live="polite"></div>

      <details class="pln-disclosure" data-act-disclosure>
        <summary class="pln-disclosure-summary">
          <span class="pln-disclosure-title">Ubah kriteria &amp; batas wajib</span>
          <span class="pln-disclosure-preview" data-act-criteria-preview></span>
        </summary>
        <div class="pln-disclosure-body">
          <div class="pln-controls" data-act-controls>
            <div class="pln-field" data-act-field="rainPct">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-rain">Maks. peluang hujan (%)</label>
                <label class="pln-mandatory-toggle">
                  <input type="checkbox" data-act-input="rainMandatory" /> Wajib
                </label>
              </div>
              <input id="pln-act-rain" class="pln-input" type="number" min="0" max="100" step="5" data-act-input="maxRainPct" />
              <span class="pln-field-note" data-act-note="rainPct"></span>
            </div>

            <div class="pln-field" data-act-field="feelsC">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-feels-min">Suhu terasa (°C)</label>
              </div>
              <div class="pln-range-pair">
                <input id="pln-act-feels-min" class="pln-input" type="number" min="0" max="50" step="1" placeholder="Min" aria-label="Suhu terasa minimum (°C)" data-act-input="minFeelsC" />
                <input id="pln-act-feels-max" class="pln-input" type="number" min="0" max="50" step="1" placeholder="Maks" aria-label="Suhu terasa maksimum (°C)" data-act-input="maxFeelsC" />
              </div>
              <span class="pln-field-note" data-act-note="feelsC"></span>
            </div>

            <div class="pln-field" data-act-field="windKmh">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-wind">Maks. angin (km/j)</label>
                <label class="pln-mandatory-toggle">
                  <input type="checkbox" data-act-input="windMandatory" /> Wajib
                </label>
              </div>
              <input id="pln-act-wind" class="pln-input" type="number" min="0" max="120" step="1" placeholder="Tidak dibatasi" data-act-input="maxWindKmh" />
              <span class="pln-field-note" data-act-note="windKmh"></span>
            </div>

            <div class="pln-field" data-act-field="rhPct">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-rh">Maks. kelembapan (%)</label>
              </div>
              <input id="pln-act-rh" class="pln-input" type="number" min="10" max="100" step="5" placeholder="Tidak dibatasi" data-act-input="maxRhPct" />
              <span class="pln-field-note" data-act-note="rhPct"></span>
            </div>

            <div class="pln-field" data-act-field="pm25">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-pm25">Maks. PM2.5 (µg/m³)</label>
              </div>
              <input id="pln-act-pm25" class="pln-input" type="number" min="5" max="200" step="5" placeholder="Tidak dibatasi" data-act-input="maxPm25" />
              <span class="pln-field-note" data-act-note="pm25"></span>
            </div>

            <div class="pln-field" data-act-field="daylight">
              <div class="pln-field-top">
                <label class="pln-label" for="pln-act-light">Kebutuhan cahaya</label>
                <label class="pln-mandatory-toggle">
                  <input type="checkbox" data-act-input="lightMandatory" /> Wajib
                </label>
              </div>
              <select id="pln-act-light" class="pln-select" data-act-input="lightMode">
                ${LIGHT_MODES.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join('')}
              </select>
            </div>
          </div>

          <div class="pln-controls-bar">
            <div class="pln-disabled-list" data-act-disabled></div>
            <button type="button" class="pln-btn-secondary" data-act-reset>Atur ulang preset</button>
          </div>
        </div>
      </details>

      <div class="pln-footer" data-act-footer></div>
    `;

    activityRoot.appendChild(wrap);

    const presetsEl = wrap.querySelector('[data-act-presets]');
    for (const preset of ACTIVITY_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pln-preset-btn';
      btn.textContent = preset.label;
      btn.dataset.presetId = preset.id;
      btn.setAttribute('aria-pressed', preset.id === state.act.presetId ? 'true' : 'false');
      btn.addEventListener('click', () => {
        state.act = presetToEditableState(preset);
        state.actRev += 1;
        syncActivityControlsFromState();
        renderActivity(true);
      });
      presetsEl.appendChild(btn);
    }

    const inputs = wrap.querySelectorAll('[data-act-input]');
    inputs.forEach((el) => {
      const key = el.dataset.actInput;
      const evt = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        if (el.type === 'checkbox') {
          state.act[key] = el.checked;
        } else if (key === 'durationHours') {
          state.act[key] = Math.max(1, Number(el.value) || 1);
        } else {
          state.act[key] = el.value;
        }
        state.actRev += 1;
        renderActivity(true);
      });
    });

    wrap.querySelector('[data-act-reset]').addEventListener('click', () => {
      const preset = getPresetById(state.act.presetId);
      state.act = presetToEditableState(preset);
      state.actRev += 1;
      syncActivityControlsFromState();
      renderActivity(true);
    });

    actRefs = {
      wrap,
      subtitle: wrap.querySelector('[data-act-subtitle]'),
      pills: wrap.querySelector('[data-act-pills]'),
      presetsEl,
      presetDesc: wrap.querySelector('[data-act-preset-desc]'),
      criteriaPreview: wrap.querySelector('[data-act-criteria-preview]'),
      disabledEl: wrap.querySelector('[data-act-disabled]'),
      resultsEl: wrap.querySelector('[data-act-results]'),
      footerEl: wrap.querySelector('[data-act-footer]')
    };

    syncActivityControlsFromState();
  }

  function syncActivityControlsFromState() {
    if (!actRefs) return;
    actRefs.presetsEl.querySelectorAll('button[data-preset-id]').forEach((btn) => {
      btn.setAttribute('aria-pressed', btn.dataset.presetId === state.act.presetId ? 'true' : 'false');
    });
    const preset = getPresetById(state.act.presetId);
    actRefs.presetDesc.textContent = preset.description;

    actRefs.wrap.querySelectorAll('[data-act-input]').forEach((el) => {
      const key = el.dataset.actInput;
      if (el.type === 'checkbox') {
        el.checked = Boolean(state.act[key]);
      } else {
        el.value = state.act[key] === null || state.act[key] === undefined ? '' : String(state.act[key]);
      }
    });
  }

  function renderActivityWindowCard(win, idx, zone) {
    const isTop = idx === 0;
    const rankText = isTop ? '#1 Rekomendasi Utama' : `#${idx + 1}`;
    const chips = [];
    if (isFiniteNum(win.maxRainPct)) chips.push(`Hujan maks ${fmtNum(win.maxRainPct, 0)}%`);
    if (isFiniteNum(win.avgFeelsC)) chips.push(`Terasa ${fmtNum(win.avgFeelsC, 1)} °C`);
    if (isFiniteNum(win.maxWindKmh)) chips.push(`Angin maks ${fmtNum(win.maxWindKmh, 1)} km/j`);
    if (isFiniteNum(win.avgRhPct)) chips.push(`Lembap ${fmtNum(win.avgRhPct, 0)}%`);
    if (isFiniteNum(win.avgPm25)) chips.push(`PM2.5 ${fmtNum(win.avgPm25, 1)} µg/m³`);

    const breakdownRows = win.breakdown
      .map((b) => {
        const valsText = b.values
          .map((v) => (v === null ? 'kosong' : b.key === 'daylight' ? `${String(v).padStart(2, '0')}.00` : fmtNum(v, 1)))
          .join(', ');
        const statusTag = b.mandatory
          ? '<span class="pln-status-tag pln-tag-ok">Wajib · lolos</span>'
          : b.passed
            ? '<span class="pln-status-tag pln-tag-ok">Penuh</span>'
            : '<span class="pln-status-tag pln-tag-warn">Sebagian</span>';
        return `
          <tr>
            <td>${escapeHtml(b.label)}</td>
            <td>${escapeHtml(b.ruleText)}</td>
            <td>${statusTag}</td>
            <td>${b.matchedHours}/${b.totalHours} jam</td>
            <td>${fmtNum(b.weight, 1)}</td>
            <td>${fmtNum(b.contributionPct, 1)}%</td>
            <td>${escapeHtml(valsText)}</td>
          </tr>
        `;
      })
      .join('');

    const prioritizedReasons = prioritizeWindowReasons(win, isTop ? 4 : 3);
    const rangeLabel = fmtWindowRange(win.startUtc, win.endUtc, zone);

    return `
      <article class="pln-window-card${isTop ? ' pln-window-top' : ''}">
        <div class="pln-window-head">
          <span class="pln-rank-badge">${rankText}</span>
          <div class="pln-score-num">${fmtNum(win.score, 1)} <span>/ 100</span></div>
        </div>
        <h3 class="pln-window-time">${escapeHtml(rangeLabel)}</h3>
        <div class="pln-score-bar" role="progressbar" aria-valuenow="${Math.round(win.score)}" aria-valuemin="0" aria-valuemax="100" aria-label="Skor kecocokan ${fmtNum(win.score, 1)} dari 100">
          <div class="pln-score-fill" style="width:${Math.max(0, Math.min(100, win.score))}%"></div>
        </div>
        <div class="pln-metrics-row">
          ${chips.map((c) => `<span class="pln-metric-chip">${escapeHtml(c)}</span>`).join('')}
        </div>
        <ul class="pln-reasons-list">
          ${prioritizedReasons
            .map((r) => `<li class="${r.penalty ? 'pln-reason-penalty' : ''}">${escapeHtml(r.text)}</li>`)
            .join('')}
        </ul>
        <div class="pln-window-actions">
          <button
            type="button"
            class="pln-btn-map-jump"
            data-act-show-map
            data-place-id="${escapeHtml(win.placeId)}"
            data-at-utc="${win.startUtc}"
            aria-label="Lihat cuaca ${escapeHtml(rangeLabel)} di peta"
          >Lihat di peta ↗</button>
        </div>
        <details class="pln-details">
          <summary>Rincian perhitungan skor (hitung ulang)</summary>
          <div class="pln-table-wrap">
            <table class="pln-table">
              <thead>
                <tr>
                  <th>Kriteria</th>
                  <th>Target</th>
                  <th>Status</th>
                  <th>Cocok</th>
                  <th>Bobot</th>
                  <th>Kontribusi</th>
                  <th>Nilai/jam</th>
                </tr>
              </thead>
              <tbody>${breakdownRows}</tbody>
              <tfoot>
                <tr>
                  <td colspan="4">Jumlah (${fmtNum(win.earnedWeight, 2)} / ${fmtNum(win.totalWeight, 1)} bobot)</td>
                  <td>${fmtNum(win.totalWeight, 1)}</td>
                  <td colspan="2">${fmtNum(win.score, 1)} / 100</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </details>
      </article>
    `;
  }

  function renderActivity(force = false) {
    if (!actRefs) return;
    const { place, placeId, zone } = activePlaceAndZone();
    const nowUtc = isFiniteNum(state.view?.atUtc) ? state.view.atUtc : null;

    const placeHours = Array.isArray(state.hours)
      ? state.hours.filter((h) => h && h.placeId === placeId && isFiniteNum(h.validUtc))
      : [];

    const renderKey = `${placeId}|${nowUtc}|${state.actRev}`;
    if (!force && renderKey === state.lastActKey && state.hours === state.lastActHoursRef) return;
    state.lastActKey = renderKey;
    state.lastActHoursRef = state.hours;

    const futureHours = isFiniteNum(nowUtc)
      ? placeHours.filter((h) => h.validUtc >= nowUtc)
      : placeHours;

    const avail = {
      rainPct: futureHours.some((h) => isFiniteNum(h.rainPct)),
      feelsC: futureHours.some((h) => isFiniteNum(h.feelsC)),
      windKmh: futureHours.some((h) => isFiniteNum(h.windKmh)),
      rhPct: futureHours.some((h) => isFiniteNum(h.rhPct)),
      pm25: futureHours.some((h) => isFiniteNum(h.pm25))
    };

    for (const [fieldKey, isAvail] of Object.entries(avail)) {
      const fieldBox = actRefs.wrap.querySelector(`[data-act-field="${fieldKey}"]`);
      const noteEl = actRefs.wrap.querySelector(`[data-act-note="${fieldKey}"]`);
      if (fieldBox) {
        fieldBox.classList.toggle('pln-field-disabled', !isAvail && futureHours.length > 0);
        fieldBox.querySelectorAll('input, select').forEach((inp) => {
          inp.disabled = !isAvail && futureHours.length > 0;
        });
      }
      if (noteEl) {
        noteEl.textContent = !isAvail && futureHours.length > 0 ? 'Data tidak tersedia' : '';
      }
    }

    const prefs = buildPreferencesFromState(state.act, placeId, zone, nowUtc);
    const report = evaluateActivity(placeHours, prefs, state.act.durationHours);

    actRefs.subtitle.textContent = `Evaluasi untuk ${place.name} (${zoneShortLabel(zone)}) mulai dari waktu aktif dashboard.`;
    actRefs.pills.innerHTML = `
      <span class="pln-pill pln-pill-accent">${escapeHtml(place.name)}</span>
      <span class="pln-pill pln-mono">Acuan: ${escapeHtml(nowUtc ? fmtDateTime(nowUtc, zone) : 'Semua jam')}</span>
      <span class="pln-pill pln-mono">${report.windows.length} jendela cocok</span>
    `;

    const activePreviewText = report.activeCriteria
      .slice(0, 3)
      .map((c) => `${c.label} ${c.ruleText}${c.mandatory ? ' [Wajib]' : ''}`)
      .join(' · ');
    actRefs.criteriaPreview.textContent = activePreviewText || 'Sesuaikan ambang kriteria';

    if (report.disabledCriteria.length > 0) {
      actRefs.disabledEl.textContent = `Kriteria nonaktif (data kosong): ${report.disabledCriteria.map((d) => d.label).join(', ')}.`;
    } else {
      actRefs.disabledEl.textContent = `Kriteria aktif (${report.activeCriteria.length}): ${report.activeCriteria.map((c) => c.label + (c.mandatory ? ' [Wajib]' : '')).join(' · ')}.`;
    }

    if (report.topWindows.length === 0) {
      actRefs.resultsEl.innerHTML = `
        <div class="pln-callout pln-callout-warn">
          <p class="pln-callout-title">Tidak ada jendela jam yang memenuhi kriteria</p>
          <p>${escapeHtml(report.reasonIfEmpty || 'Tidak ada hasil yang cocok.')}</p>
        </div>
      `;
    } else {
      const heroHtml = renderActivityWindowCard(report.topWindows[0], 0, zone);
      const secondaryCards = report.topWindows.slice(1).map((w, i) => renderActivityWindowCard(w, i + 1, zone)).join('');

      let comparisonHtml = '';
      if (report.comparisonWindow) {
        const cmp = report.comparisonWindow;
        const cmpLabel = fmtWindowRange(cmp.startUtc, cmp.endUtc, zone);
        const cmpDetail = cmp.passedMandatory
          ? `Skor ${fmtNum(cmp.score, 1)}/100 (lebih rendah ${fmtNum(report.topWindows[0].score - cmp.score, 1)} poin dari #1), peluang hujan maks ${isFiniteNum(cmp.maxRainPct) ? fmtNum(cmp.maxRainPct, 0) + '%' : 'tidak tersedia'}.`
          : `Tidak lolos batas wajib: ${cmp.failedMandatory.map((f) => f.reason).join('; ')}. Peluang hujan maks ${isFiniteNum(cmp.maxRainPct) ? fmtNum(cmp.maxRainPct, 0) + '%' : 'tidak tersedia'}.`;
        comparisonHtml = `
          <div class="pln-callout">
            <p class="pln-callout-title">Jam pembanding · ${escapeHtml(cmpLabel)}</p>
            <p>${escapeHtml(cmpDetail)}</p>
          </div>
        `;
      }

      actRefs.resultsEl.innerHTML = `
        <div class="pln-windows-spotlight">
          <div class="pln-windows-primary">${heroHtml}</div>
          ${secondaryCards ? `<div class="pln-windows-secondary">${secondaryCards}</div>` : ''}
        </div>
        ${comparisonHtml}
      `;

      actRefs.resultsEl.querySelectorAll('button[data-act-show-map]').forEach((btn) => {
        btn.addEventListener('click', () => {
          dispatchShowWeather(getEventTarget(), btn.dataset.placeId, Number(btn.dataset.atUtc));
        });
      });
    }

    const sampleHour = placeHours[0];
    const fetchedStr = sampleHour && isFiniteNum(sampleHour.fetchedUtc)
      ? fmtDateTime(sampleHour.fetchedUtc, zone)
      : '—';
    const gapInfo = report.gapCount > 0 ? ` · ${report.gapCount} jeda jam terdeteksi (tidak digabung menjadi jendela palsu)` : '';
    actRefs.footerEl.innerHTML = `
      <p><strong>Metode:</strong> Jendela jam utuh berurutan, batas wajib diterapkan lebih dahulu, lalu skor 0–100 dihitung sebagai persentase berbobot dari kriteria aktif (bobot awal sama). Seri diurutkan menurut peluang hujan maksimum terendah lalu jam paling awal${escapeHtml(gapInfo)}.</p>
      <p><strong>Catatan:</strong> ${escapeHtml(ACTIVITY_DISCLAIMER)}</p>
      <p><strong>Sumber data:</strong> <a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener noreferrer">Open-Meteo Weather Forecast API</a> &amp; <a href="https://open-meteo.com/en/docs/air-quality-api" target="_blank" rel="noopener noreferrer">Air Quality API (CAMS)</a> · Diambil: ${escapeHtml(fetchedStr)}.</p>
    `;
  }

  // =========================================================================
  // JOURNEY PANEL (T9) — ROUTE PICKER + VALHALLA / STATIC + LEAFLET + WEATHER
  // =========================================================================

  function updatePlaybackHud(frame) {
    if (!jrnRefs || !frame) return;
    const seg = frame.activeSegment;
    const zone = seg?.zone || state.activeZone || 'Asia/Jakarta';
    const totalS = frame.totalDurationS || state.route?.durationS || 0;
    const elapsedS = frame.elapsedS || 0;
    const depUtc = state.activeDepartureUtc;

    jrnRefs.playBtn.textContent = frame.playing ? 'Jeda' : 'Putar';
    jrnRefs.playBtn.setAttribute('aria-pressed', frame.playing ? 'true' : 'false');
    jrnRefs.scrubber.max = String(Math.max(1, Math.round(totalS)));
    jrnRefs.scrubber.value = String(Math.round(elapsedS));
    jrnRefs.scrubber.setAttribute(
      'aria-valuetext',
      `${fmtDurationBrief(elapsedS)} dari ${fmtDurationBrief(totalS)}`
    );

    const simClock = isFiniteNum(depUtc) ? fmtHourMin(depUtc + elapsedS * 1000, zone) : '—';
    const road = frame.roadName || seg?.name || 'Sepanjang rute';
    const rainText = seg && seg.hasForecast ? `${fmtNum(seg.rainPct, 0)}%` : 'Kosong';
    const rainStyle = seg ? rainStyleFor(seg.rainPct, seg.hasForecast) : rainStyleFor(null, false);

    jrnRefs.hudClock.textContent = `${simClock} ${zoneShortLabel(zone)}`;
    jrnRefs.hudElapsed.textContent = fmtElapsedPair(elapsedS, totalS);
    jrnRefs.hudRoad.textContent = road;
    jrnRefs.hudRain.textContent = `Hujan ${rainText}`;
    jrnRefs.hudRain.style.backgroundColor = rainStyle.color;
    jrnRefs.hudRain.style.color = rainStyle.textColor;

    if (jrnRefs.speedNote && totalS > 0) {
      const mult = frame.speedMultiplier || computePlaybackSpeed(totalS);
      const animSec = Math.max(1, Math.round(totalS / mult));
      jrnRefs.speedNote.textContent = `Simulasi ${mult}× waktu tempuh asli (±${animSec} dtk)`;
    }

    if (jrnRefs.detailEl) {
      jrnRefs.detailEl.querySelectorAll('tr[data-seg-idx]').forEach((tr) => {
        tr.classList.toggle('pln-row-active', Number(tr.dataset.segIdx) === frame.activeSegmentIndex);
      });
    }
  }

  function mountJourney() {
    if (!journeyRoot) return;
    if (typeof document === 'undefined') {
      if (typeof options.initRoutePicker === 'function') {
        routePicker = options.initRoutePicker(journeyRoot, {
          onRoute: (origin, destination) => handleCustomRoute(origin, destination),
          onExample: () => handleExampleRoute(true)
        });
      }
      if (options.L) {
        routeMap = createRouteMap(journeyRoot, { L: options.L, onFrame: options.onFrame });
      }
      return;
    }
    const needsPanelClass = !journeyRoot.classList.contains('panel');
    const wrap = document.createElement('div');
    wrap.className = `pln-scope${needsPanelClass ? ' panel pln-card-fallback' : ''}`;
    wrap.innerHTML = `
      <div class="pln-header">
        <div class="pln-header-main">
          <h2 class="pln-title">Simulasi Rute &amp; Peluang Hujan</h2>
          <p class="pln-subtitle" data-jrn-subtitle>Pilih asal dan tujuan di Indonesia atau gunakan contoh Telkom University → Jalan Braga.</p>
        </div>
        <div class="pln-meta-pills" data-jrn-pills></div>
      </div>

      <div class="pln-picker-host" data-jrn-picker></div>

      <div class="pln-journey-controls">
        <div class="pln-field">
          <label class="pln-label" for="pln-jrn-hour">Jam berangkat</label>
          <select id="pln-jrn-hour" class="pln-select" data-jrn-hour></select>
        </div>
        <div class="pln-field pln-field-narrow">
          <label class="pln-label" for="pln-jrn-min">Menit berangkat</label>
          <select id="pln-jrn-min" class="pln-select" data-jrn-min>
            <option value="0">:00 (tepat jam)</option>
            <option value="15">:15</option>
            <option value="30">:30</option>
            <option value="45">:45</option>
            <option value="50">:50 (lintas jam)</option>
          </select>
        </div>
        <div class="pln-journey-actions">
          <button type="button" class="pln-btn-secondary" data-jrn-sync>Ikuti waktu aktif</button>
          <button type="button" class="pln-btn-secondary" data-jrn-reload>Muat ulang cuaca</button>
        </div>
      </div>

      <div data-jrn-status aria-live="polite"></div>
      <div data-jrn-compare></div>

      <div class="pln-map-stage" data-jrn-stage hidden>
        <div class="pln-map-toolbar">
          <div class="pln-playback-btns">
            <button type="button" class="pln-btn-primary" data-jrn-play aria-pressed="false">Putar</button>
            <button type="button" class="pln-btn-secondary" data-jrn-replay>Ulang</button>
            <button type="button" class="pln-btn-secondary" data-jrn-fit title="Pusatkan peta ke seluruh rute">Pusatkan</button>
          </div>
          <div class="pln-scrubber-wrap">
            <label class="pln-sr-only" for="pln-jrn-scrubber">Progres waktu tempuh simulasi kendaraan</label>
            <input id="pln-jrn-scrubber" class="pln-scrubber" type="range" min="0" max="843" value="0" step="1" data-jrn-scrubber />
          </div>
          <div class="pln-hud-readout" aria-live="off">
            <span class="pln-hud-chip pln-mono" data-jrn-hud-clock>—</span>
            <span class="pln-hud-chip pln-mono" data-jrn-hud-elapsed>+0 mnt</span>
            <span class="pln-hud-road" data-jrn-hud-road>—</span>
            <span class="pln-hud-rain pln-mono" data-jrn-hud-rain>Hujan —</span>
          </div>
        </div>

        <div class="pln-map-viewport">
          <div class="pln-map-canvas" data-jrn-map aria-label="Peta geografis rute perjalanan dengan segmen berwarna peluang hujan"></div>
          <div class="pln-map-fallback" data-jrn-map-fallback hidden></div>
          <div class="pln-map-notice" data-jrn-tile-notice role="status" hidden></div>
        </div>

        <div class="pln-map-foot">
          <div class="pln-legend" aria-label="Legenda warna peluang hujan segmen rute">
            ${RAIN_BANDS.map(
              (b) => `<span class="pln-legend-item"><span class="pln-swatch" style="background:${b.color}"></span>${escapeHtml(b.label)}</span>`
            ).join('')}
            <span class="pln-legend-item"><span class="pln-swatch pln-swatch-missing"></span>Data kosong</span>
          </div>
          <span class="pln-field-note pln-mono" data-jrn-speed-note>Simulasi waktu tempuh asli</span>
        </div>
      </div>

      <div data-jrn-detail></div>
      <div class="pln-footer" data-jrn-footer></div>
    `;

    journeyRoot.appendChild(wrap);

    const pickerHost = wrap.querySelector('[data-jrn-picker]');
    if (pickerHost && typeof pickerInitFn === 'function') {
      routePicker = pickerInitFn(pickerHost, {
        onRoute: (origin, destination) => handleCustomRoute(origin, destination),
        onExample: () => handleExampleRoute(true)
      });
    }

    const hourSelect = wrap.querySelector('[data-jrn-hour]');
    const minSelect = wrap.querySelector('[data-jrn-min]');
    const mapCanvas = wrap.querySelector('[data-jrn-map]');
    const tileNotice = wrap.querySelector('[data-jrn-tile-notice]');

    hourSelect.addEventListener('change', () => {
      const val = Number(hourSelect.value);
      if (Number.isFinite(val)) {
        state.followDashboardTime = false;
        state.customBaseHourUtc = val;
        renderJourney();
      }
    });

    minSelect.addEventListener('change', () => {
      state.minuteOffset = Number(minSelect.value) || 0;
      renderJourney();
    });

    wrap.querySelector('[data-jrn-sync]').addEventListener('click', () => {
      state.followDashboardTime = true;
      state.customBaseHourUtc = null;
      state.minuteOffset = 0;
      minSelect.value = '0';
      renderJourney();
    });

    wrap.querySelector('[data-jrn-reload]').addEventListener('click', () => {
      void retryCurrentRouteOrWeather();
    });

    routeMap = createRouteMap(mapCanvas, {
      L: options.L,
      onFrame: updatePlaybackHud,
      onTileError: (msg) => {
        tileNotice.textContent = msg;
        tileNotice.hidden = false;
      }
    });

    const playBtn = wrap.querySelector('[data-jrn-play]');
    const replayBtn = wrap.querySelector('[data-jrn-replay]');
    const fitBtn = wrap.querySelector('[data-jrn-fit]');
    const scrubber = wrap.querySelector('[data-jrn-scrubber]');

    playBtn.addEventListener('click', () => {
      if (!routeMap) return;
      if (routeMap.isPlaying()) routeMap.pause();
      else routeMap.play();
    });

    replayBtn.addEventListener('click', () => {
      routeMap?.replay();
    });

    fitBtn.addEventListener('click', () => {
      routeMap?.invalidateSize(true);
    });

    scrubber.addEventListener('input', () => {
      routeMap?.pause();
      routeMap?.seek(Number(scrubber.value) || 0);
    });

    jrnRefs = {
      wrap,
      subtitle: wrap.querySelector('[data-jrn-subtitle]'),
      pills: wrap.querySelector('[data-jrn-pills]'),
      hourSelect,
      minSelect,
      statusEl: wrap.querySelector('[data-jrn-status]'),
      compareEl: wrap.querySelector('[data-jrn-compare]'),
      stageEl: wrap.querySelector('[data-jrn-stage]'),
      mapCanvas,
      mapFallback: wrap.querySelector('[data-jrn-map-fallback]'),
      tileNotice,
      playBtn,
      scrubber,
      hudClock: wrap.querySelector('[data-jrn-hud-clock]'),
      hudElapsed: wrap.querySelector('[data-jrn-hud-elapsed]'),
      hudRoad: wrap.querySelector('[data-jrn-hud-road]'),
      hudRain: wrap.querySelector('[data-jrn-hud-rain]'),
      speedNote: wrap.querySelector('[data-jrn-speed-note]'),
      detailEl: wrap.querySelector('[data-jrn-detail]'),
      footerEl: wrap.querySelector('[data-jrn-footer]')
    };
  }

  async function fetchStaticRoute() {
    if (options.routeData) return options.routeData;
    if (typeof options.fetchRoute === 'function') return options.fetchRoute();
    const url = new URL('../data/route.json', import.meta.url);
    const res = await fetch(url);
    if (!res.ok) throw new Error('Berkas contoh rute tidak dapat dimuat.');
    return res.json();
  }

  function startNewRouteRequest() {
    state.activeAbort?.abort();
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    state.activeAbort = ctrl;
    const reqSeq = ++state.routeReqSeq;
    routeMap?.pause();
    return { reqSeq, signal: ctrl?.signal };
  }

  async function loadRouteWeather(reqSeq, targetRoute) {
    const targetPlaces = targetRoute
      ? routeSamplePlaces(targetRoute, 8)
      : [DEFAULT_ROUTE_ENDPOINTS.origin, DEFAULT_ROUTE_ENDPOINTS.destination];

    if (typeof loadHours !== 'function') {
      if (reqSeq !== state.routeReqSeq) return;
      state.routeHours = state.hours;
      state.routeHoursLoaded = true;
      state.routeHoursError = null;
      state.routeHoursLoading = false;
      renderJourney();
      return;
    }

    state.routeHoursLoading = true;
    state.routeHoursError = null;
    renderJourney();

    try {
      const fetched = await loadHours(targetPlaces);
      if (reqSeq !== state.routeReqSeq) return;
      state.routeHours = Array.isArray(fetched) ? fetched : [];
      state.routeHoursLoaded = true;
      state.routeHoursError = null;
    } catch (err) {
      if (reqSeq !== state.routeReqSeq) return;
      state.routeHours = [];
      state.routeHoursLoaded = false;
      state.routeHoursError = toSafeErrorMessage(
        err,
        'Prakiraan cuaca titik rute gagal dimuat. Periksa koneksi lalu coba muat ulang cuaca.'
      );
    } finally {
      if (reqSeq === state.routeReqSeq) {
        state.routeHoursLoading = false;
        renderJourney();
      }
    }
  }

  async function handleCustomRoute(origin, destination) {
    if (!origin || !destination || !isFiniteNum(origin.lat) || !isFiniteNum(origin.lon) || !isFiniteNum(destination.lat) || !isFiniteNum(destination.lon)) {
      throw new Error('Pilih titik asal dan tujuan yang valid terlebih dahulu.');
    }

    const { reqSeq, signal } = startNewRouteRequest();
    state.routeMode = 'custom';
    state.customOrigin = origin;
    state.customDestination = destination;
    state.routeLoading = true;
    state.routeError = null;
    state.routeFallbackMode = false;
    state.routeHours = [];
    state.routeHoursLoaded = false;
    state.routeHoursError = null;
    state.selectedOptionIdx = 0;
    state.lastMapOptionSig = null;
    renderJourney();

    let nextRoute;
    try {
      nextRoute = await routingFetchFn(origin, destination, { signal });
      if (!nextRoute || !Array.isArray(nextRoute.points) || nextRoute.points.length < 2) {
        throw new Error('Geometri rute tidak lengkap.');
      }
    } catch (err) {
      if (reqSeq !== state.routeReqSeq || signal?.aborted) {
        return;
      }
      const safeMsg = toSafeErrorMessage(
        err,
        'Rute tidak dapat dihitung saat ini. Coba titik lain atau periksa koneksi.'
      );
      // Never fabricate a fake route or silently revert to Telkom-Braga
      state.route = null;
      state.routeLoading = false;
      state.routeFallbackMode = false;
      state.routeError = safeMsg;
      state.routeHours = [];
      state.routeHoursLoaded = false;
      state.routeHoursLoading = false;
      state.routeHoursError = null;
      renderJourney();
      throw new Error(safeMsg);
    }

    if (reqSeq !== state.routeReqSeq) return;

    state.route = nextRoute;
    state.routeLoading = false;
    state.routeError = null;
    state.routeFallbackMode = false;
    state.lastMapRouteId = null;
    renderJourney();

    await loadRouteWeather(reqSeq, nextRoute);
  }

  async function handleExampleRoute(force = false) {
    if (!journeyRoot) return;
    if (
      !force &&
      state.routeMode === 'example' &&
      (state.routeLoading || state.routeHoursLoading || state.routeHoursLoaded)
    ) {
      return;
    }

    const { reqSeq } = startNewRouteRequest();
    state.routeMode = 'example';
    state.customOrigin = null;
    state.customDestination = null;
    state.routeError = null;
    state.routeHoursError = null;
    state.selectedOptionIdx = 0;
    state.lastMapOptionSig = null;

    if (!state.route || state.route?.source?.provider === 'valhalla' || force) {
      state.routeLoading = true;
      state.routeFallbackMode = false;
      state.routeHours = [];
      state.routeHoursLoaded = false;
      renderJourney();
      try {
        const loadedRoute = await fetchStaticRoute();
        if (reqSeq !== state.routeReqSeq) return;
        state.route = loadedRoute;
        state.routeFallbackMode = false;
        state.lastMapRouteId = null;
        if (loadedRoute?.origin && loadedRoute?.destination) {
          routePicker?.set?.(loadedRoute.origin, loadedRoute.destination);
        }
      } catch (err) {
        if (reqSeq !== state.routeReqSeq) return;
        const safeMsg = toSafeErrorMessage(err, 'Berkas contoh rute tidak tersedia.');
        state.route = null;
        state.routeLoading = false;
        state.routeFallbackMode = true;
        state.routeError = safeMsg;
        await loadRouteWeather(reqSeq, null);
        if (force) {
          throw new Error(safeMsg);
        }
        return;
      } finally {
        if (reqSeq === state.routeReqSeq) {
          state.routeLoading = false;
        }
      }
    }

    if (reqSeq !== state.routeReqSeq) return;
    renderJourney();
    await loadRouteWeather(reqSeq, state.route);
  }

  async function retryCurrentRouteOrWeather() {
    if (state.route && !state.routeFallbackMode) {
      const { reqSeq } = startNewRouteRequest();
      await loadRouteWeather(reqSeq, state.route);
      return;
    }
    if (state.routeMode === 'custom' && state.customOrigin && state.customDestination) {
      try {
        await handleCustomRoute(state.customOrigin, state.customDestination);
      } catch {
        // Error banner already rendered in statusEl
      }
      return;
    }
    try {
      await handleExampleRoute(true);
    } catch {
      // Error banner already rendered in statusEl
    }
  }

  function scheduleInvalidate(refit = true) {
    if (!routeMap || !state.journeyVisible) return;
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (state.journeyVisible) routeMap?.invalidateSize(refit);
      });
    } else {
      routeMap.invalidateSize(refit);
    }
    setTimeout(() => {
      if (state.journeyVisible) routeMap?.invalidateSize(refit);
    }, 90);
  }

  function handleJourneyVisibility(visible) {
    const nextVisible = Boolean(visible);
    const wasVisible = state.journeyVisible;
    state.journeyVisible = nextVisible;

    if (!nextVisible) {
      routeMap?.pause();
      return;
    }

    if (
      state.routeMode === 'example' &&
      !state.route &&
      !state.routeHoursLoaded &&
      !state.routeLoading &&
      !state.routeHoursLoading &&
      !state.routeError
    ) {
      void handleExampleRoute(false);
    } else if (
      state.route &&
      !state.routeHoursLoaded &&
      !state.routeHoursLoading &&
      !state.routeHoursError
    ) {
      const { reqSeq } = startNewRouteRequest();
      void loadRouteWeather(reqSeq, state.route);
    }

    if (!wasVisible || !routeMap?.isMounted()) {
      renderJourney();
      scheduleInvalidate(true);
    } else {
      scheduleInvalidate(false);
    }
  }

  function setupVisibilityListeners() {
    if (!journeyRoot) return;
    const evtTarget = getEventTarget();
    if (evtTarget && typeof evtTarget.addEventListener === 'function') {
      evtTarget.addEventListener('langit:page', (evt) => {
        const page = evt?.detail?.page;
        if (page === 'perjalanan') {
          handleJourneyVisibility(journeyRoot.hidden !== true);
        } else if (typeof page === 'string' && page.length > 0) {
          handleJourneyVisibility(false);
        } else {
          handleJourneyVisibility(isElementVisible(journeyRoot));
        }
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) routeMap?.pause();
      });
    }

    if (typeof MutationObserver !== 'undefined' && journeyRoot instanceof Element) {
      const targetPage = journeyRoot.closest('[data-page]') || journeyRoot;
      visibilityObserver = new MutationObserver(() => {
        const nowVis = isElementVisible(journeyRoot);
        if (nowVis !== state.journeyVisible) {
          handleJourneyVisibility(nowVis);
        }
      });
      visibilityObserver.observe(targetPage, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
      if (targetPage !== journeyRoot) {
        visibilityObserver.observe(journeyRoot, { attributes: true, attributeFilter: ['hidden', 'style', 'class'] });
      }
    }
  }

  function resolveDepartureUtc(zone) {
    const uniqueHours = Array.from(
      new Set(
        state.routeHours
          .map((h) => h?.validUtc)
          .filter(isFiniteNum)
      )
    ).sort((a, b) => a - b);

    const activeBase = isFiniteNum(state.view?.atUtc)
      ? Math.floor(state.view.atUtc / HOUR_MS) * HOUR_MS
      : uniqueHours[0] ?? Math.floor(Date.now() / HOUR_MS) * HOUR_MS;

    const chosenBase = state.followDashboardTime
      ? activeBase
      : isFiniteNum(state.customBaseHourUtc)
        ? state.customBaseHourUtc
        : activeBase;

    if (jrnRefs) {
      const hourSet = new Set(uniqueHours);
      hourSet.add(chosenBase);
      const hourOptions = Array.from(hourSet).sort((a, b) => a - b);
      const sig = `${hourOptions[0]}|${hourOptions[hourOptions.length - 1]}|${hourOptions.length}|${zone}`;
      if (jrnRefs.hourSelect.dataset.sig !== sig) {
        jrnRefs.hourSelect.dataset.sig = sig;
        jrnRefs.hourSelect.innerHTML = hourOptions
          .map((utc) => `<option value="${utc}">${escapeHtml(fmtDateTime(utc, zone))}</option>`)
          .join('');
      }
      jrnRefs.hourSelect.value = String(chosenBase);
      return chosenBase + state.minuteOffset * MIN_MS;
    }

    return chosenBase + state.minuteOffset * MIN_MS;
  }

  function renderMapStage(route, segments, departureUtc, optionSig) {
    if (!jrnRefs || !route) return;
    jrnRefs.stageEl.hidden = false;
    state.activeDepartureUtc = departureUtc;

    jrnRefs.mapCanvas.setAttribute(
      'aria-label',
      `Peta geografis rute ${route.name || 'perjalanan'} dengan segmen berwarna peluang hujan`
    );

    const routeChanged = route.id !== state.lastMapRouteId;
    const optionChanged = optionSig !== state.lastMapOptionSig || routeChanged;
    state.lastMapRouteId = route.id;
    state.lastMapOptionSig = optionSig;

    if (state.journeyVisible && routeMap) {
      const wasMounted = routeMap.isMounted();
      const mounted = routeMap.mount();
      const justMounted = !wasMounted && mounted;
      const shouldFit = justMounted || routeChanged;
      if (mounted) {
        jrnRefs.mapCanvas.hidden = false;
        jrnRefs.mapFallback.hidden = true;
        routeMap.setData(route, segments, { fit: shouldFit, resetTime: optionChanged });
        scheduleInvalidate(shouldFit);
      } else {
        jrnRefs.mapCanvas.hidden = true;
        jrnRefs.mapFallback.hidden = false;
        jrnRefs.mapFallback.innerHTML = `
          ${renderFallbackRouteSvg(route, segments)}
          <p class="pln-field-note" style="margin:6px 0 0;">Peta interaktif Leaflet tidak tersedia; menampilkan diagram jalur cadangan.</p>
        `;
        routeMap.setData(route, segments, { fit: false, resetTime: optionChanged });
      }
    }
  }

  function renderJourney() {
    const originZone = resolveOriginZone(state.route, state.routeHours);
    const departureUtc = resolveDepartureUtc(originZone);
    state.activeZone = originZone;

    if (!jrnRefs) {
      if (routeMap && state.journeyVisible && state.route && !state.routeLoading) {
        const segs = state.routeHoursLoaded && !state.routeHoursError
          ? journey(state.route, departureUtc, state.routeHours, { maxSamples: 8 })
          : journey(state.route, departureUtc, [], { maxSamples: 8 });
        routeMap.mount();
        routeMap.setData(state.route, segs, { fit: state.route.id !== state.lastMapRouteId });
        state.lastMapRouteId = state.route.id;
      } else if (!state.route) {
        routeMap?.pause();
      }
      return;
    }

    const isValhalla = state.route?.source?.provider === 'valhalla';
    const hasFerry = Boolean(state.route?.hasFerry);

    if (state.route) {
      const km = fmtNum(state.route.distanceM / 1000, 1);
      const durText = fmtDurationBrief(state.route.durationS);
      const profileText = hasFerry
        ? 'profil mobil + feri, tanpa lalu lintas langsung'
        : 'profil mobil, tanpa lalu lintas langsung';
      jrnRefs.subtitle.textContent = `${state.route.name} · ${km} km · ±${durText}${state.route.summary ? ` via ${state.route.summary}` : ''} (${profileText}).`;
      jrnRefs.pills.innerHTML = `
        <span class="pln-pill pln-pill-accent pln-mono">${escapeHtml(km)} km · ±${escapeHtml(durText)}</span>
        <span class="pln-pill">${isValhalla ? 'Rute dinamis (Valhalla)' : 'Contoh statis'}</span>
        ${hasFerry ? '<span class="pln-pill pln-pill-warn">Melintasi feri</span>' : ''}
        <span class="pln-pill pln-mono">${escapeHtml(zoneShortLabel(originZone))}</span>
      `;
    } else if (state.routeFallbackMode) {
      jrnRefs.subtitle.textContent = 'Telkom University (Sukapura) & Jalan Braga · mode cadangan asal dan tujuan.';
      jrnRefs.pills.innerHTML = '<span class="pln-pill pln-pill-warn">Fallback asal &amp; tujuan</span>';
    } else if (state.routeLoading) {
      jrnRefs.subtitle.textContent =
        state.routeMode === 'custom' && state.customOrigin && state.customDestination
          ? `Menghitung rute ${state.customOrigin.name} → ${state.customDestination.name}…`
          : 'Memuat informasi contoh rute statis…';
      jrnRefs.pills.innerHTML = '<span class="pln-pill">Menghitung rute…</span>';
    } else if (state.routeError) {
      jrnRefs.subtitle.textContent = 'Rute belum tersedia. Pilih asal/tujuan lain atau gunakan tombol contoh di atas.';
      jrnRefs.pills.innerHTML = '<span class="pln-pill pln-pill-danger">Rute gagal</span>';
    } else if (!state.journeyVisible && !state.routeHoursLoaded) {
      jrnRefs.pills.innerHTML = '<span class="pln-pill">Menunggu halaman dibuka</span>';
    } else {
      jrnRefs.pills.innerHTML = '<span class="pln-pill">Siap memilih rute</span>';
    }

    // Status banners
    const statusParts = [];
    if (state.routeLoading) {
      statusParts.push(`
        <div class="pln-callout">
          <p class="pln-callout-title">Menghitung jalur rute…</p>
          <p>Menunggu jalur mobil dan estimasi waktu tempuh dari layanan rute.</p>
        </div>
      `);
    } else if (state.routeError && !state.route && !state.routeFallbackMode) {
      statusParts.push(`
        <div class="pln-callout pln-callout-danger">
          <p class="pln-callout-title">Rute tidak dapat dimuat</p>
          <p>${escapeHtml(state.routeError)}</p>
        </div>
      `);
    }

    if (hasFerry && state.route) {
      statusParts.push(`
        <div class="pln-callout pln-callout-warn">
          <p class="pln-callout-title">Keterbatasan penyeberangan feri</p>
          <p>${escapeHtml(JOURNEY_FERRY_NOTICE)}</p>
        </div>
      `);
    }

    if (state.routeHoursLoading) {
      statusParts.push(`
        <div class="pln-callout">
          <p class="pln-callout-title">Memuat prakiraan titik rute…</p>
          <p>Mengambil prakiraan per jam untuk hingga 8 titik sampel berdasarkan waktu tempuh dari Open-Meteo.</p>
        </div>
      `);
    }
    if (state.routeHoursError) {
      statusParts.push(`
        <div class="pln-callout pln-callout-danger">
          <p class="pln-callout-title">Prakiraan cuaca titik rute gagal dimuat</p>
          <p>${escapeHtml(state.routeHoursError)} ${state.route ? 'Geometri jalur rute tetap ditampilkan tanpa rekomendasi waktu berangkat.' : ''}</p>
        </div>
      `);
    }
    jrnRefs.statusEl.innerHTML = statusParts.join('');

    // While route itself is loading or failed without fallback: clear comparison, map, and table (no fake route!)
    if (state.routeLoading || (!state.route && !state.routeFallbackMode)) {
      routeMap?.pause();
      jrnRefs.compareEl.replaceChildren();
      jrnRefs.stageEl.hidden = true;
      jrnRefs.detailEl.replaceChildren();
      renderJourneyFooter(originZone);
      return;
    }

    // Static example fallback mode when data/route.json failed
    if (state.routeFallbackMode) {
      routeMap?.pause();
      jrnRefs.stageEl.hidden = true;
      if (state.routeHoursLoading || state.routeHoursError || !state.routeHoursLoaded) {
        jrnRefs.compareEl.replaceChildren();
        jrnRefs.detailEl.replaceChildren();
        renderJourneyFooter(originZone);
        return;
      }
      const fb = fallbackOriginDestination(
        DEFAULT_ROUTE_ENDPOINTS.origin,
        DEFAULT_ROUTE_ENDPOINTS.destination,
        departureUtc,
        state.routeHours.length > 0 ? state.routeHours : state.hours
      );
      jrnRefs.compareEl.innerHTML = `
        <div class="pln-callout pln-callout-warn">
          <p class="pln-callout-title">Rute detail tidak dapat dimuat (${escapeHtml(state.routeError || 'sumber statis tidak tersedia')})</p>
          <p>${escapeHtml(fb.notice)}</p>
        </div>
      `;
      jrnRefs.detailEl.innerHTML = renderSegmentsTable(fb.segments, originZone, true);
      renderJourneyFooter(originZone);
      return;
    }

    // Route geometry IS loaded, but weather is loading or failed:
    // Keep lead fix (d28e67d): withhold departure recommendations, YET display real route geometry!
    if (state.routeHoursLoading || state.routeHoursError || !state.routeHoursLoaded) {
      jrnRefs.compareEl.replaceChildren();
      jrnRefs.detailEl.replaceChildren();
      const geomOnlySegments = journey(state.route, departureUtc, [], { maxSamples: 8 });
      renderMapStage(
        state.route,
        geomOnlySegments,
        departureUtc,
        `geom-only|${state.route.id}|${departureUtc}`
      );
      if (routeMap) {
        updatePlaybackHud(routeMap.getState());
      }
      renderJourneyFooter(originZone);
      return;
    }

    const comparison = compareDepartures(state.route, departureUtc, state.routeHours, [0, 1, 2], { maxSamples: 8 });
    if (state.selectedOptionIdx >= comparison.options.length) {
      state.selectedOptionIdx = 0;
    }

    // Comparison cards (+0h, +1h, +2h) with visual rain mini-strips (compact 3-col on mobile)
    const cardsHtml = comparison.options
      .map((opt, idx) => {
        const isSelected = idx === state.selectedOptionIdx;
        const shortLabel = opt.offsetHours === 0 ? 'Pilihan' : `+${opt.offsetHours} jam`;
        const badge = opt.isBest
          ? '<span class="pln-pill pln-pill-sun"><span class="pln-opt-full">Pilihan terbaik</span><span class="pln-opt-short">Terbaik</span></span>'
          : !opt.complete
            ? '<span class="pln-pill pln-pill-danger"><span class="pln-opt-full">Tidak lengkap</span><span class="pln-opt-short">Kurang</span></span>'
            : '<span class="pln-pill"><span class="pln-opt-full">Lengkap</span><span class="pln-opt-short">OK</span></span>';
        const peakText = isFiniteNum(opt.peakRainPct) ? `${fmtNum(opt.peakRainPct, 0)}%` : '—';
        const mmText = isFiniteNum(opt.peakRainMm) ? `${fmtNum(opt.peakRainMm, 1)} mm` : '—';
        const shiftText = opt.crossesHourBoundary ? ' · Lintas jam' : '';
        const depZone = opt.originZone || originZone;
        const arrZone = opt.destinationZone || depZone;
        const fullTimeText = opt.crossesTimezone
          ? `${fmtHourMin(opt.departureUtc, depZone)} ${zoneShortLabel(depZone)} → ${fmtHourMin(opt.arrivalEndUtc, arrZone)} ${zoneShortLabel(arrZone)}`
          : `${fmtHourMin(opt.departureUtc, depZone)} → ${fmtHourMin(opt.arrivalEndUtc, depZone)} ${zoneShortLabel(depZone)}`;
        const miniBars = opt.segments
          .map((seg, sIdx) => {
            const st = rainStyleFor(seg.rainPct, seg.hasForecast);
            const hPct = seg.hasForecast ? Math.max(18, Math.min(100, seg.rainPct)) : 35;
            return `<span class="pln-mini-bar${st.dashed ? ' pln-mini-bar-missing' : ''}" style="--bar-c:${st.color};--bar-h:${hPct}%" title="Titik ${sIdx + 1}: ${seg.hasForecast ? fmtNum(seg.rainPct, 0) + '%' : 'kosong'}"></span>`;
          })
          .join('');
        return `
          <button type="button" class="pln-option-card${opt.isBest ? ' pln-option-best' : ''}" data-jrn-opt="${idx}" aria-pressed="${isSelected ? 'true' : 'false'}">
            <div class="pln-option-top">
              <span class="pln-option-label"><span class="pln-opt-full">${escapeHtml(opt.label)}</span><span class="pln-opt-short">${escapeHtml(shortLabel)}</span></span>
              ${badge}
            </div>
            <div class="pln-option-time pln-mono"><span class="pln-opt-full">${escapeHtml(fullTimeText)}</span><span class="pln-opt-short">${escapeHtml(fmtHourMin(opt.departureUtc, depZone))}</span></div>
            <div class="pln-option-peak-row">
              <div class="pln-option-peak pln-mono">${escapeHtml(peakText)}</div>
              <span class="pln-option-peak-cap">maks</span>
            </div>
            <div class="pln-mini-strip" aria-hidden="true">${miniBars}</div>
            <div class="pln-option-meta"><span class="pln-opt-full">Curah maks ${escapeHtml(mmText)} · ${opt.validSamples}/${opt.totalSamples} titik${escapeHtml(shiftText)}</span><span class="pln-opt-short">${opt.validSamples}/${opt.totalSamples} titik</span></div>
          </button>
        `;
      })
      .join('');

    jrnRefs.compareEl.innerHTML = `
      <div class="pln-compare-grid" role="group" aria-label="Perbandingan 3 waktu keberangkatan">${cardsHtml}</div>
      <div class="pln-callout pln-compare-summary${comparison.bestOption ? '' : ' pln-callout-warn'}">
        <div class="pln-compare-summary-body">
          <p class="pln-callout-title">${escapeHtml(comparison.summaryNote)}</p>
          <p class="pln-compare-method">${escapeHtml(JOURNEY_METHODOLOGY_NOTE)}</p>
        </div>
        <button type="button" class="pln-btn-jump-sim" data-jrn-jump-sim>Ke simulasi peta ↓</button>
      </div>
    `;

    jrnRefs.compareEl.querySelectorAll('button[data-jrn-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextIdx = Number(btn.dataset.jrnOpt) || 0;
        if (nextIdx !== state.selectedOptionIdx) {
          routeMap?.pause();
          state.selectedOptionIdx = nextIdx;
          renderJourney();
        }
      });
    });

    const jumpSimBtn = jrnRefs.compareEl.querySelector('[data-jrn-jump-sim]');
    if (jumpSimBtn) {
      jumpSimBtn.addEventListener('click', () => {
        if (!jrnRefs.stageEl || jrnRefs.stageEl.hidden) return;
        const reduced =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (typeof jrnRefs.stageEl.scrollIntoView === 'function') {
          jrnRefs.stageEl.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        }
        jrnRefs.playBtn?.focus?.({ preventScroll: true });
      });
    }

    const activeOpt = comparison.options[state.selectedOptionIdx] || comparison.options[0];
    const optionSig = `${state.route.id}|${activeOpt.departureUtc}|${state.selectedOptionIdx}|${activeOpt.validSamples}|${activeOpt.peakRainPct}`;
    renderMapStage(state.route, activeOpt.segments, activeOpt.departureUtc, optionSig);

    const gridNotice =
      activeOpt.uniqueGridCells > 0
        ? `Seluruh ${activeOpt.totalSamples} titik sampel dipetakan ke ${activeOpt.uniqueGridCells} sel grid prakiraan Open-Meteo.`
        : 'Koordinat sel grid prakiraan belum tersedia pada sampel ini.';

    const tzNotice = activeOpt.crossesTimezone
      ? ' · Rute melintasi zona waktu; setiap baris menampilkan jam setempat titik sampel.'
      : '';

    jrnRefs.detailEl.innerHTML = `
      <div class="pln-detail-block">
        <div class="pln-detail-head">
          <h3 class="pln-detail-title">Rincian segmen · ${escapeHtml(activeOpt.label)} (${escapeHtml(fmtHourMin(activeOpt.departureUtc, originZone))} ${zoneShortLabel(originZone)})</h3>
          <span class="pln-field-note">Klik baris untuk memindahkan penanda kendaraan ke ruas tersebut</span>
        </div>
        ${renderSegmentsTable(activeOpt.segments, originZone, false)}
        <p class="pln-field-note" style="margin-top:8px;">${escapeHtml(gridNotice + tzNotice)}</p>
      </div>
    `;

    jrnRefs.detailEl.querySelectorAll('tr[data-seg-idx]').forEach((tr) => {
      const seekRow = () => {
        const idx = Number(tr.dataset.segIdx);
        const seg = activeOpt.segments[idx];
        if (seg && routeMap) {
          routeMap.pause();
          routeMap.seek(seg.cumDurationS);
        }
      };
      tr.addEventListener('click', seekRow);
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          seekRow();
        }
      });
    });

    if (routeMap) {
      updatePlaybackHud(routeMap.getState());
    }

    renderJourneyFooter(originZone);
  }

  function renderSegmentsTable(segments, fallbackZone, isFallback) {
    let prevInterval = null;
    const rowsHtml = segments
      .map((seg, idx) => {
        const segZone = seg.zone || fallbackZone || 'Asia/Jakarta';
        const shifted = !isFallback && prevInterval !== null && seg.intervalStartUtc !== prevInterval;
        prevInterval = seg.intervalStartUtc;

        const rowClass = !seg.hasForecast
          ? 'pln-row-missing'
          : shifted
            ? 'pln-row-shift'
            : '';
        const durationText = isFallback ? '—' : fmtSegmentOffset(seg.cumDurationS);
        const arrivalText = `${fmtHourMin(seg.arrivalUtc, segZone)} ${zoneShortLabel(segZone)}`;
        const intervalText = `${fmtHourMin(seg.intervalStartUtc, segZone)}–${fmtHourMin(seg.intervalEndUtc, segZone)} ${zoneShortLabel(segZone)}`;
        const rainPctText = seg.rainPct !== null ? `${fmtNum(seg.rainPct, 0)}%` : 'Tidak tersedia';
        const rainMmText = seg.rainMm !== null ? `${fmtNum(seg.rainMm, 1)} mm` : '—';
        const tempText = seg.tempC !== null ? `${fmtNum(seg.tempC, 1)} °C` : '—';
        const style = rainStyleFor(seg.rainPct, seg.hasForecast);

        let statusHtml;
        if (!seg.hasForecast) {
          statusHtml = `<span class="pln-status-tag pln-tag-missing">Kosong</span>`;
        } else if (shifted) {
          statusHtml = `<span class="pln-status-tag pln-tag-warn">Pindah interval</span>`;
        } else {
          statusHtml = `<span class="pln-status-tag pln-tag-ok">Tersedia</span>`;
        }

        return `
          <tr class="${rowClass}" data-seg-idx="${idx}" tabindex="0">
            <td class="pln-mono">${idx + 1}</td>
            <td>${escapeHtml(seg.name)}</td>
            <td class="pln-mono">${escapeHtml(durationText)}</td>
            <td class="pln-mono">${escapeHtml(arrivalText)}</td>
            <td class="pln-mono">${escapeHtml(intervalText)}</td>
            <td class="pln-mono"><span class="pln-rain-cell"><span class="pln-swatch" style="background:${style.color}"></span><strong>${escapeHtml(rainPctText)}</strong></span></td>
            <td class="pln-mono">${escapeHtml(rainMmText)}</td>
            <td class="pln-mono">${escapeHtml(tempText)}</td>
            <td>${statusHtml}</td>
          </tr>
        `;
      })
      .join('');

    return `
      <div class="pln-table-wrap">
        <table class="pln-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Titik / Ruas</th>
              <th>Tempuh</th>
              <th>Perkiraan tiba</th>
              <th>Interval</th>
              <th>Peluang hujan</th>
              <th>Curah hujan</th>
              <th>Suhu</th>
              <th>Cakupan</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderJourneyFooter(zone) {
    if (!jrnRefs) return;
    const sampleHour = state.routeHours.find((h) => h && isFiniteNum(h.fetchedUtc));
    const fetchedStr = sampleHour ? fmtDateTime(sampleHour.fetchedUtc, zone) : '—';
    const routeSnapStr = state.route && isFiniteNum(state.route.fetchedUtc)
      ? fmtDateTime(state.route.fetchedUtc, zone)
      : '—';
    const isValhalla = state.route?.source?.provider === 'valhalla';

    const routeSourceHtml = isValhalla
      ? `Rute dinamis (dihitung ${escapeHtml(routeSnapStr)}) oleh <a href="https://valhalla.github.io/valhalla/" target="_blank" rel="noopener noreferrer">Valhalla</a> melalui server <a href="https://valhalla.openstreetmap.de/" target="_blank" rel="noopener noreferrer">FOSSGIS e.V.</a> berbasis peta <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors (ODbL)</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">Perbaiki peta OpenStreetMap</a>.`
      : `Contoh statis lokal (<code>data/route.json</code>, diambil ${escapeHtml(routeSnapStr)}) hasil <a href="https://project-osrm.org/" target="_blank" rel="noopener noreferrer">Project OSRM</a> berbasis peta <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors (ODbL)</a> · <a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener noreferrer">Perbaiki peta OpenStreetMap</a>. Rute dinamis memakai <a href="https://valhalla.openstreetmap.de/" target="_blank" rel="noopener noreferrer">Valhalla FOSSGIS</a>.`;

    jrnRefs.footerEl.innerHTML = `
      <p><strong>Batasan:</strong> ${escapeHtml(JOURNEY_LIMITATIONS)} Penyeberangan feri hanya diperkirakan dari jaringan peta tanpa jadwal kapal, antrean pelabuhan, atau kondisi laut; prakiraan hujan berasal dari sel grid model pada titik sampel.</p>
      <p><strong>Sumber rute &amp; atribusi:</strong> ${routeSourceHtml}</p>
      <p><strong>Sumber prakiraan:</strong> <a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener noreferrer">Open-Meteo Weather Forecast API</a> · Diambil: ${escapeHtml(fetchedStr)}.</p>
    `;
  }

  mountActivity();
  mountJourney();
  setupVisibilityListeners();

  // Defer route + tile loading until #perjalanan is actually visible
  if (journeyRoot && state.journeyVisible) {
    void handleExampleRoute(false);
  } else {
    renderJourney();
  }

  return function update({ hours, places, view } = {}) {
    if (Array.isArray(hours)) state.hours = hours;
    if (Array.isArray(places)) state.places = places;
    if (view && typeof view === 'object') state.view = { ...state.view, ...view };

    renderActivity(false);
    const visNow = isElementVisible(journeyRoot);
    if (visNow !== state.journeyVisible) {
      handleJourneyVisibility(visNow);
    } else {
      renderJourney();
    }
  };
}
