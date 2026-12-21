import {
  ACTIVITY_DISCLAIMER,
  ACTIVITY_PRESETS,
  evaluateActivity,
  getPresetById
} from './activity.mjs';
import {
  DEFAULT_ROUTE_ENDPOINTS,
  JOURNEY_LIMITATIONS,
  JOURNEY_METHODOLOGY_NOTE,
  compareDepartures,
  fallbackOriginDestination,
  routeSamplePlaces
} from './journey.mjs';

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

function ensureStylesheet(targetRoot) {
  if (typeof document === 'undefined' || !targetRoot) return;
  if (document.querySelector('link[data-pln-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./journey.css', import.meta.url).href;
  link.setAttribute('data-pln-css', '1');
  targetRoot.appendChild(link);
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

function rainBandColor(rainPct, hasForecast) {
  if (!hasForecast || !isFiniteNum(rainPct)) return { fill: '#ffffff', stroke: '#6b7c93', text: '#425570', dashed: true };
  if (rainPct <= 20) return { fill: '#007c72', stroke: '#005c54', text: '#ffffff', dashed: false };
  if (rainPct <= 50) return { fill: '#c87400', stroke: '#8a4b00', text: '#ffffff', dashed: false };
  return { fill: '#b4232c', stroke: '#7f161d', text: '#ffffff', dashed: false };
}

function renderRouteSvg(route, segments) {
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

  const width = 320;
  const height = 270;
  const padX = 36;
  const padY = 30;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  // Keep geographic aspect ratio near Bandung latitude (~cos(-6.94 deg) ≈ 0.992)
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
      const style = rainBandColor(seg.rainPct, seg.hasForecast);
      const dash = style.dashed ? ' stroke-dasharray="3 2"' : '';
      const rainLabel = seg.hasForecast ? `${fmtNum(seg.rainPct, 0)}%` : 'kosong';
      const title = `Titik ${i + 1}: ${seg.name} (${rainLabel})`;
      return `
        <g>
          <title>${escapeHtml(title)}</title>
          <circle cx="${x}" cy="${y}" r="9" fill="${style.fill}" stroke="${style.stroke}" stroke-width="2"${dash} />
          <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${style.text}">${i + 1}</text>
        </g>`;
    })
    .join('');

  const startPt = project(segments[0].lat, segments[0].lon);
  const endPt = project(segments[segments.length - 1].lat, segments[segments.length - 1].lon);

  return `
    <svg class="pln-route-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Diagram jalur rute Telkom University menuju Jalan Braga beserta titik sampel prakiraan hujan">
      <rect x="0" y="0" width="${width}" height="${height}" fill="#fbfdfe" />
      <polyline points="${polylinePoints}" fill="none" stroke="#9eb4c4" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />
      ${markersHtml}
      <text x="${Math.max(10, startPt.x - 14)}" y="${Math.min(height - 8, startPt.y + 4)}" text-anchor="end" font-size="10.5" font-weight="700" fill="#0f1c2a">Mulai: Telkom</text>
      <text x="${Math.max(10, endPt.x + 14)}" y="${Math.max(16, endPt.y + 4)}" font-size="10.5" font-weight="700" fill="#0f1c2a">Tujuan: Braga</text>
    </svg>
  `;
}

export function initPlanner(activityRoot, journeyRoot, loadHours, options = {}) {
  const cssHost = activityRoot || journeyRoot;
  ensureStylesheet(cssHost);

  const state = {
    hours: [],
    places: [],
    view: { placeId: null, atUtc: null, layer: 'temp', playing: false, speed: 1 },
    // Activity UI state
    act: presetToEditableState(ACTIVITY_PRESETS[0]),
    actRev: 0,
    lastActKey: null,
    lastActHoursRef: null,
    // Journey UI state
    route: options.routeData || null,
    routeLoading: false,
    routeError: null,
    routeFallbackMode: false,
    routeHours: [],
    routeHoursLoading: false,
    routeHoursError: null,
    routeHoursLoaded: false,
    routeReqSeq: 0,
    followDashboardTime: true,
    customBaseHourUtc: null,
    minuteOffset: 0,
    selectedOptionIdx: 0
  };

  let actRefs = null;
  let jrnRefs = null;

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
          <h2 class="pln-title">Jam Terbaik untuk Beraktivitas</h2>
          <p class="pln-subtitle" data-act-subtitle>Memilih jendela jam berurutan berdasarkan preferensi cuaca yang dapat dihitung ulang.</p>
        </div>
        <div class="pln-meta-pills" data-act-pills></div>
      </div>

      <div class="pln-presets" role="group" aria-label="Preset aktivitas" data-act-presets></div>
      <p class="pln-preset-desc" data-act-preset-desc></p>

      <div class="pln-controls" data-act-controls>
        <div class="pln-field">
          <div class="pln-field-top">
            <label class="pln-label" for="pln-act-duration">Durasi aktivitas</label>
          </div>
          <select id="pln-act-duration" class="pln-select" data-act-input="durationHours">
            <option value="1">1 jam</option>
            <option value="2">2 jam</option>
            <option value="3">3 jam</option>
            <option value="4">4 jam</option>
          </select>
        </div>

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

      <div data-act-results aria-live="polite"></div>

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

    // Detect data availability per field in candidate hours (>= nowUtc)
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
      <span class="pln-pill">Acuan: ${escapeHtml(nowUtc ? fmtDateTime(nowUtc, zone) : 'Semua jam')}</span>
      <span class="pln-pill">${report.windows.length} jendela cocok</span>
    `;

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
      const cardsHtml = report.topWindows
        .map((win, idx) => {
          const rankText = idx === 0 ? '#1 Terbaik' : `#${idx + 1}`;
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

          return `
            <article class="pln-window-card${idx === 0 ? ' pln-window-top' : ''}">
              <div class="pln-window-head">
                <span class="pln-rank-badge">${rankText}</span>
                <div class="pln-score-num">${fmtNum(win.score, 1)} <span>/ 100</span></div>
              </div>
              <h3 class="pln-window-time">${escapeHtml(fmtWindowRange(win.startUtc, win.endUtc, zone))}</h3>
              <div class="pln-score-bar" role="progressbar" aria-valuenow="${Math.round(win.score)}" aria-valuemin="0" aria-valuemax="100" aria-label="Skor kecocokan ${fmtNum(win.score, 1)} dari 100">
                <div class="pln-score-fill" style="width:${Math.max(0, Math.min(100, win.score))}%"></div>
              </div>
              <div class="pln-metrics-row">
                ${chips.map((c) => `<span class="pln-metric-chip">${escapeHtml(c)}</span>`).join('')}
              </div>
              <ul class="pln-reasons-list">
                ${win.reasons.slice(0, 3).map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
              </ul>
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
        })
        .join('');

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
        <div class="pln-windows-grid">${cardsHtml}</div>
        ${comparisonHtml}
      `;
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
  // JOURNEY PANEL (T9)
  // =========================================================================

  function mountJourney() {
    if (!journeyRoot || typeof document === 'undefined') return;
    const needsPanelClass = !journeyRoot.classList.contains('panel');
    const wrap = document.createElement('div');
    wrap.className = `pln-scope${needsPanelClass ? ' panel pln-card-fallback' : ''}`;
    wrap.innerHTML = `
      <div class="pln-header">
        <div class="pln-header-main">
          <h2 class="pln-title">Prakiraan Hujan Sepanjang Rute</h2>
          <p class="pln-subtitle" data-jrn-subtitle>Telkom University (Sukapura) → Jalan Braga · memuat informasi rute statis...</p>
        </div>
        <div class="pln-meta-pills" data-jrn-pills></div>
      </div>

      <div class="pln-journey-controls">
        <div class="pln-field">
          <label class="pln-label" for="pln-jrn-hour">Jam berangkat</label>
          <select id="pln-jrn-hour" class="pln-select" data-jrn-hour></select>
        </div>
        <div class="pln-field" style="flex: 0 1 150px;">
          <label class="pln-label" for="pln-jrn-min">Menit berangkat</label>
          <select id="pln-jrn-min" class="pln-select" data-jrn-min>
            <option value="0">:00 (tepat jam)</option>
            <option value="15">:15</option>
            <option value="30">:30</option>
            <option value="45">:45</option>
            <option value="50">:50 (lintas jam)</option>
          </select>
        </div>
        <button type="button" class="pln-btn-secondary" data-jrn-sync>Ikuti waktu aktif</button>
        <button type="button" class="pln-btn-secondary" data-jrn-reload>Muat ulang rute</button>
      </div>

      <div data-jrn-status aria-live="polite"></div>
      <div data-jrn-compare></div>
      <div data-jrn-detail></div>
      <div class="pln-footer" data-jrn-footer></div>
    `;

    journeyRoot.appendChild(wrap);

    const hourSelect = wrap.querySelector('[data-jrn-hour]');
    const minSelect = wrap.querySelector('[data-jrn-min]');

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
      void ensureRouteAndForecast(true);
    });

    jrnRefs = {
      wrap,
      subtitle: wrap.querySelector('[data-jrn-subtitle]'),
      pills: wrap.querySelector('[data-jrn-pills]'),
      hourSelect,
      minSelect,
      statusEl: wrap.querySelector('[data-jrn-status]'),
      compareEl: wrap.querySelector('[data-jrn-compare]'),
      detailEl: wrap.querySelector('[data-jrn-detail]'),
      footerEl: wrap.querySelector('[data-jrn-footer]')
    };
  }

  async function fetchStaticRoute() {
    if (options.routeData) return options.routeData;
    if (typeof options.fetchRoute === 'function') return options.fetchRoute();
    const url = new URL('../data/route.json', import.meta.url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status} saat memuat data/route.json`);
    return res.json();
  }

  async function ensureRouteAndForecast(force = false) {
    if (!journeyRoot) return;
    if (!force && (state.routeLoading || state.routeHoursLoading || state.routeHoursLoaded)) {
      return;
    }

    const reqSeq = ++state.routeReqSeq;
    state.routeError = null;
    state.routeHoursError = null;

    if (!state.route || force) {
      state.routeLoading = true;
      state.routeFallbackMode = false;
      renderJourney();
      try {
        const loadedRoute = await fetchStaticRoute();
        if (reqSeq !== state.routeReqSeq) return;
        state.route = loadedRoute;
        state.routeFallbackMode = false;
      } catch (err) {
        if (reqSeq !== state.routeReqSeq) return;
        state.route = null;
        state.routeFallbackMode = true;
        state.routeError = err?.message || 'Gagal memuat data/route.json';
      } finally {
        if (reqSeq === state.routeReqSeq) {
          state.routeLoading = false;
        }
      }
    }

    const targetPlaces = state.route
      ? routeSamplePlaces(state.route, 8)
      : [DEFAULT_ROUTE_ENDPOINTS.origin, DEFAULT_ROUTE_ENDPOINTS.destination];

    if (typeof loadHours !== 'function') {
      state.routeHours = state.hours;
      state.routeHoursLoaded = true;
      renderJourney();
      return;
    }

    state.routeHoursLoading = true;
    renderJourney();
    try {
      const fetched = await loadHours(targetPlaces);
      if (reqSeq !== state.routeReqSeq) return;
      state.routeHours = Array.isArray(fetched) ? fetched : [];
      state.routeHoursLoaded = true;
      state.routeHoursError = null;
    } catch (err) {
      if (reqSeq !== state.routeReqSeq) return;
      state.routeHoursError = err?.message || 'Gagal memuat prakiraan untuk titik rute';
    } finally {
      if (reqSeq === state.routeReqSeq) {
        state.routeHoursLoading = false;
        renderJourney();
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

    // Populate hour selector options without disrupting focus if unchanged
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

  function renderJourney() {
    if (!jrnRefs) return;
    const zone = state.route?.zone || 'Asia/Jakarta';
    const departureUtc = resolveDepartureUtc(zone);

    if (state.route) {
      const km = fmtNum(state.route.distanceM / 1000, 1);
      const mins = Math.round(state.route.durationS / 60);
      jrnRefs.subtitle.textContent = `${state.route.name} · ${km} km · ±${mins} menit via ${state.route.summary || 'jalur utama'} (profil mobil, tanpa lalu lintas langsung).`;
      jrnRefs.pills.innerHTML = `
        <span class="pln-pill pln-pill-accent">${escapeHtml(km)} km · ±${mins} mnt</span>
        <span class="pln-pill">Profil mobil (statis)</span>
      `;
    } else if (state.routeFallbackMode) {
      jrnRefs.subtitle.textContent = 'Telkom University (Sukapura) & Jalan Braga · mode cadangan asal dan tujuan.';
      jrnRefs.pills.innerHTML = '<span class="pln-pill pln-pill-warn">Fallback asal &amp; tujuan</span>';
    } else {
      jrnRefs.pills.innerHTML = '<span class="pln-pill">Memuat rute...</span>';
    }

    // Status banners
    const statusParts = [];
    if (state.routeLoading || state.routeHoursLoading) {
      statusParts.push(`
        <div class="pln-callout">
          <p class="pln-callout-title">Memuat prakiraan titik rute...</p>
          <p>Mengambil prakiraan per jam untuk titik sampel rute dari Open-Meteo.</p>
        </div>
      `);
    }
    if (state.routeHoursError) {
      statusParts.push(`
        <div class="pln-callout pln-callout-danger">
          <p class="pln-callout-title">Gagal memuat prakiraan rute</p>
          <p>${escapeHtml(state.routeHoursError)}. Klik “Muat ulang rute” untuk mencoba lagi.</p>
        </div>
      `);
    }
    jrnRefs.statusEl.innerHTML = statusParts.join('');
    if (state.routeLoading || state.routeHoursLoading || state.routeHoursError) {
      // Do not recommend a departure using empty or stale route samples.
      jrnRefs.compareEl.replaceChildren();
      jrnRefs.detailEl.replaceChildren();
      return;
    }

    // Fallback mode when route.json failed
    if (state.routeFallbackMode) {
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
      jrnRefs.detailEl.innerHTML = renderSegmentsTable(fb.segments, zone, true);
      renderJourneyFooter(zone);
      return;
    }

    if (!state.route) {
      jrnRefs.compareEl.innerHTML = '';
      jrnRefs.detailEl.innerHTML = '';
      renderJourneyFooter(zone);
      return;
    }

    const comparison = compareDepartures(state.route, departureUtc, state.routeHours, [0, 1, 2], { maxSamples: 8 });
    if (state.selectedOptionIdx >= comparison.options.length) {
      state.selectedOptionIdx = 0;
    }

    // Comparison cards (+0h, +1h, +2h)
    const cardsHtml = comparison.options
      .map((opt, idx) => {
        const isSelected = idx === state.selectedOptionIdx;
        const badge = opt.isBest
          ? '<span class="pln-pill pln-pill-accent">Pilihan terbaik</span>'
          : !opt.complete
            ? '<span class="pln-pill pln-pill-danger">Tidak lengkap</span>'
            : '<span class="pln-pill">Lengkap</span>';
        const peakText = isFiniteNum(opt.peakRainPct) ? `${fmtNum(opt.peakRainPct, 0)}%` : 'Tidak tersedia';
        const mmText = isFiniteNum(opt.peakRainMm) ? `${fmtNum(opt.peakRainMm, 1)} mm` : '—';
        const shiftText = opt.crossesHourBoundary ? ' · Melintasi pergantian jam' : '';
        return `
          <button type="button" class="pln-option-card" data-jrn-opt="${idx}" aria-pressed="${isSelected ? 'true' : 'false'}">
            <div class="pln-option-top">
              <span class="pln-option-label">${escapeHtml(opt.label)}</span>
              ${badge}
            </div>
            <div class="pln-option-time">${escapeHtml(fmtHourMin(opt.departureUtc, zone))} → ${escapeHtml(fmtHourMin(opt.arrivalEndUtc, zone))} ${zoneShortLabel(zone)}</div>
            <div class="pln-option-peak">Peluang tertinggi: ${escapeHtml(peakText)}</div>
            <div class="pln-option-meta">Curah maks: ${escapeHtml(mmText)} · Cakupan: ${opt.validSamples}/${opt.totalSamples} titik${escapeHtml(shiftText)}</div>
          </button>
        `;
      })
      .join('');

    jrnRefs.compareEl.innerHTML = `
      <div class="pln-compare-grid" role="group" aria-label="Perbandingan waktu keberangkatan">${cardsHtml}</div>
      <div class="pln-callout${comparison.bestOption ? '' : ' pln-callout-warn'}">
        <p class="pln-callout-title">${escapeHtml(comparison.summaryNote)}</p>
        <p>${escapeHtml(JOURNEY_METHODOLOGY_NOTE)}</p>
      </div>
    `;

    jrnRefs.compareEl.querySelectorAll('button[data-jrn-opt]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedOptionIdx = Number(btn.dataset.jrnOpt) || 0;
        renderJourney();
      });
    });

    const activeOpt = comparison.options[state.selectedOptionIdx] || comparison.options[0];
    const gridNotice =
      activeOpt.uniqueGridCells > 0
        ? `Seluruh ${activeOpt.totalSamples} titik sampel dipetakan ke ${activeOpt.uniqueGridCells} sel grid prakiraan Open-Meteo.`
        : 'Koordinat sel grid prakiraan belum tersedia pada sampel ini.';

    jrnRefs.detailEl.innerHTML = `
      <div class="pln-route-layout">
        <div class="pln-svg-card">
          <p class="pln-svg-title">Jalur sampel · ${escapeHtml(activeOpt.label)}</p>
          ${renderRouteSvg(state.route, activeOpt.segments)}
          <div class="pln-legend" aria-label="Legenda peluang hujan per titik sampel">
            <span class="pln-legend-item"><span class="pln-dot pln-dot-low"></span>0–20%</span>
            <span class="pln-legend-item"><span class="pln-dot pln-dot-mid"></span>21–50%</span>
            <span class="pln-legend-item"><span class="pln-dot pln-dot-high"></span>&gt;50%</span>
            <span class="pln-legend-item"><span class="pln-dot pln-dot-missing"></span>Data kosong</span>
          </div>
        </div>
        <div>
          ${renderSegmentsTable(activeOpt.segments, zone, false)}
          <p class="pln-field-note" style="margin-top:8px;">${escapeHtml(gridNotice)}</p>
        </div>
      </div>
    `;

    renderJourneyFooter(zone);
  }

  function renderSegmentsTable(segments, zone, isFallback) {
    let prevInterval = null;
    const rowsHtml = segments
      .map((seg, idx) => {
        const shifted = !isFallback && prevInterval !== null && seg.intervalStartUtc !== prevInterval;
        prevInterval = seg.intervalStartUtc;

        const rowClass = !seg.hasForecast
          ? 'pln-row-missing'
          : shifted
            ? 'pln-row-shift'
            : '';
        const durationText = isFallback ? '—' : `+${fmtNum(seg.cumDurationS / 60, 1)} mnt`;
        const arrivalText = isFallback
          ? fmtHourMin(seg.arrivalUtc, zone)
          : `${fmtHourMin(seg.arrivalUtc, zone)} ${zoneShortLabel(zone)}`;
        const intervalText = `${fmtHourMin(seg.intervalStartUtc, zone)}–${fmtHourMin(seg.intervalEndUtc, zone)}`;
        const rainPctText = seg.rainPct !== null ? `${fmtNum(seg.rainPct, 0)}%` : 'Tidak tersedia';
        const rainMmText = seg.rainMm !== null ? `${fmtNum(seg.rainMm, 1)} mm` : '—';
        const tempText = seg.tempC !== null ? `${fmtNum(seg.tempC, 1)} °C` : '—';

        let statusHtml;
        if (!seg.hasForecast) {
          statusHtml = `<span class="pln-status-tag pln-tag-missing">Kosong</span>`;
        } else if (shifted) {
          statusHtml = `<span class="pln-status-tag pln-tag-warn">Pindah interval</span>`;
        } else {
          statusHtml = `<span class="pln-status-tag pln-tag-ok">Tersedia</span>`;
        }

        return `
          <tr class="${rowClass}">
            <td>${idx + 1}</td>
            <td>${escapeHtml(seg.name)}</td>
            <td>${escapeHtml(durationText)}</td>
            <td>${escapeHtml(arrivalText)}</td>
            <td>${escapeHtml(intervalText)}</td>
            <td><strong>${escapeHtml(rainPctText)}</strong></td>
            <td>${escapeHtml(rainMmText)}</td>
            <td>${escapeHtml(tempText)}</td>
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

    jrnRefs.footerEl.innerHTML = `
      <p><strong>Batasan:</strong> ${escapeHtml(JOURNEY_LIMITATIONS)}</p>
      <p><strong>Sumber rute &amp; atribusi:</strong> Rute statis lokal (<code>data/route.json</code>, diambil ${escapeHtml(routeSnapStr)}) hasil <a href="https://project-osrm.org/" target="_blank" rel="noopener noreferrer">Project OSRM</a> berbasis peta <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors (ODbL)</a>. Rute disimpan statis agar halaman tidak mengirim trafik publik ke <a href="https://github.com/Project-OSRM/osrm-backend/wiki/Api-usage-policy" target="_blank" rel="noopener noreferrer">server demo OSRM</a>.</p>
      <p><strong>Sumber prakiraan:</strong> <a href="https://open-meteo.com/en/docs" target="_blank" rel="noopener noreferrer">Open-Meteo Weather Forecast API</a> · Diambil: ${escapeHtml(fetchedStr)}.</p>
    `;
  }

  mountActivity();
  mountJourney();

  // Kick off static route + route hours load once asynchronously (non-blocking)
  if (journeyRoot) {
    void ensureRouteAndForecast(false);
  }

  return function update({ hours, places, view } = {}) {
    if (Array.isArray(hours)) state.hours = hours;
    if (Array.isArray(places)) state.places = places;
    if (view && typeof view === 'object') state.view = { ...state.view, ...view };

    renderActivity(false);
    renderJourney();
  };
}
