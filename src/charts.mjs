// T1 tiga grafik, T4 kontrol perbandingan, T5 panel ekstrem dan narasi.
// Chart.js v4 dari global window.Chart. Waktu epoch ms UTC, label menurut zona lokasi aktif.
import {
  METRICS, MAX_SELECTED, allTimes, valueAt, hourOf, localParts, longDate,
  formatNumber, formatValue, toggleSelection, compare,
} from './compare.mjs';
import { EXTREMES, rank, describe } from './insights.mjs';

export const COMPARE_COLORS = ['#007c72', '#c2410c', '#6d4bc4', '#a16207'];
const POINTS = ['circle', 'rect', 'triangle', 'rectRot'];
const DASHES = [[], [6, 4], [2, 3], [10, 3, 2, 3]];
const OTHER = '#7b8a94';
const BIN_COLORS = ['#a8ddd6', '#4fb3a8', '#007c72', '#0b5563', '#152743'];
const BIN_EDGES = [0, 10, 20, 30, 40];
const STORY_METRICS = ['tempC', 'rainPct', 'pm25'];
const NAVY = '#0f1c2a';

const placeZone = (places, id) => places.find(p => p.id === id)?.zone ?? places[0]?.zone ?? 'Asia/Jakarta';

// ---------- fungsi murni (diuji) ----------

export function chartSeries(hours, places, view, metric) {
  const zone = placeZone(places, view.placeId);
  const { dateKey, zoneName } = localParts(view.atUtc, zone);
  const times = allTimes(hours).filter(t => localParts(t, zone).dateKey === dateKey);
  const ids = [...new Set(view.selectedIds ?? [])].slice(0, MAX_SELECTED);
  return {
    zone,
    zoneName,
    dateKey,
    times,
    labels: times.map(t => localParts(t, zone).time),
    datasets: ids.map(id => ({
      placeId: id,
      name: places.find(p => p.id === id)?.name ?? id,
      values: times.map(t => valueAt(hours, id, t, metric)),
    })),
    markerIndex: times.indexOf(hourOf(view.atUtc)),
  };
}

export function pm25Bins(values) {
  const valid = values.filter(v => Number.isFinite(v) && v >= 0);
  const bins = BIN_EDGES.map((min, i) => {
    const max = BIN_EDGES[i + 1] ?? Infinity;
    const count = valid.filter(v => v >= min && v < max).length;
    return {
      label: max === Infinity ? `≥${min}` : `${min}–<${max}`,
      count,
      pct: valid.length ? (count / valid.length) * 100 : null,
    };
  });
  return { bins, valid: valid.length, missing: values.length - valid.length };
}

// Batas sumbu batang tetap untuk satu tanggal lokal agar panjang batang sebanding selama playback.
export function axisMax(hours, places, times, metric) {
  let max = null;
  for (const p of places) for (const t of times) {
    const v = valueAt(hours, p.id, t, metric);
    if (v != null && (max == null || v > max)) max = v;
  }
  return max;
}

// ---------- UI ----------

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const signed = d => (d == null ? '—' : `${d > 0 ? '+' : ''}${formatNumber(d)}`);

const figure = (key, extra = '') => `
  <figure class="panel cx-fig" data-fig="${key}" tabindex="-1">
    <figcaption><h3 class="cx-h3"></h3><p class="cx-summary"></p></figcaption>
    <div class="cx-canvas cx-canvas-${key}"><canvas role="img"></canvas></div>
    <p class="cx-empty" hidden></p>
    ${extra}
    <details class="cx-details"><summary>Tabel data</summary><div class="cx-scroll"><table class="cx-table"></table></div></details>
  </figure>`;

const CHARTS_HTML = `
<div class="cx">
  <div class="panel cx-controls">
    <h2 class="cx-h2">Bandingkan kota</h2>
    <fieldset class="cx-places">
      <legend>Pilih 2–${MAX_SELECTED} kota. Kota bernomor 1 menjadi acuan selisih.</legend>
      <div class="cx-checks"></div>
    </fieldset>
    <label class="cx-metric">Variabel grafik garis dan batang
      <select>${Object.entries(METRICS).map(([k, m]) => `<option value="${k}">${m.label} (${m.unit})</option>`).join('')}</select>
    </label>
    <div class="cx-scroll"><table class="cx-table cx-compare"></table></div>
    <p class="cx-note cx-compare-note"></p>
  </div>
  ${figure('line')}
  <div class="cx-grid">
    ${figure('bar', '<p class="cx-note cx-bar-missing"></p>')}
    ${figure('pie', '<p class="cx-note">Interval deskriptif selebar 10 µg/m³ dengan batas kiri inklusif (10 masuk 10–&lt;20), lalu ≥40 digabung, supaya sebaran jam mudah dibaca. Ini bukan kategori kesehatan atau ISPU. Persentase dihitung dari jam yang punya data.</p>')}
  </div>
</div>`;

const INSIGHTS_HTML = `
<div class="cx-ins">
  <div class="panel">
    <h2 class="cx-h2">Ekstrem di antara lokasi terpantau</h2>
    <p class="cx-note cx-ext-when"></p>
    <ul class="cx-ext"></ul>
  </div>
  <div class="panel">
    <h2 class="cx-h2">Temuan otomatis</h2>
    <p class="cx-note">Klik kalimat untuk membuka grafik pendukung pada jam yang sama.</p>
    <ul class="cx-story" aria-live="polite"></ul>
  </div>
</div>`;

function ensureCss() {
  if (document.querySelector('link[data-cx-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./charts.css', import.meta.url).href;
  link.dataset.cxCss = '';
  document.head.append(link);
}

export function initCharts(chartsRoot, insightsRoot, selectPlace = () => {}) {
  ensureCss();
  chartsRoot.innerHTML = CHARTS_HTML;
  insightsRoot.innerHTML = INSIGHTS_HTML;
  const $ = (sel, root = chartsRoot) => root.querySelector(sel);
  const fig = key => $(`[data-fig="${key}"]`);
  const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let ChartJS = null; // dibaca saat render, aman bila skrip Chart.js (defer) selesai belakangan

  let hours = [];
  let places = [];
  let view = null;
  let selectedIds = [];
  let metric = 'tempC';
  let lastKey = '';
  let lastSent = '';
  let marker = -1;
  let barIds = [];
  const charts = {};

  const nameOf = id => places.find(p => p.id === id)?.name ?? id;
  const colorOf = id => {
    const i = selectedIds.indexOf(id);
    return i < 0 ? OTHER : COMPARE_COLORS[i];
  };

  // ----- kontrol -----
  const checks = $('.cx-checks');
  const metricSelect = $('.cx-metric select');

  checks.addEventListener('change', e => {
    selectedIds = toggleSelection(selectedIds, e.target.value);
    render();
  });
  metricSelect.addEventListener('change', () => {
    metric = metricSelect.value;
    render();
  });

  function buildChecks() {
    checks.innerHTML = places.map(p => `
      <label class="cx-check"><input type="checkbox" value="${esc(p.id)}">
        <span class="cx-swatch" aria-hidden="true"></span><span>${esc(p.name)}</span></label>`).join('');
  }

  // Variabel tanpa data sama sekali dinonaktifkan.
  function syncMetrics() {
    for (const opt of metricSelect.options) {
      opt.disabled = !hours.some(h => Number.isFinite(h[opt.value]));
    }
    if (metricSelect.selectedOptions[0]?.disabled) {
      metric = [...metricSelect.options].find(o => !o.disabled)?.value ?? 'tempC';
      metricSelect.value = metric;
    }
  }

  function syncChecks() {
    for (const input of checks.querySelectorAll('input')) {
      const i = selectedIds.indexOf(input.value);
      input.checked = i >= 0;
      input.disabled = i < 0 ? selectedIds.length >= MAX_SELECTED : selectedIds.length <= 2;
      const sw = input.nextElementSibling;
      sw.textContent = i >= 0 ? i + 1 : '';
      sw.style.background = i >= 0 ? COMPARE_COLORS[i] : 'transparent';
    }
    const key = selectedIds.join('|');
    if (key !== lastSent) {
      lastSent = key;
      chartsRoot.dispatchEvent(new CustomEvent('cx:selection', {
        bubbles: true,
        detail: { selectedIds: [...selectedIds], colors: selectedIds.map((_, i) => COMPARE_COLORS[i]) },
      }));
    }
  }

  // ----- Chart.js -----
  const markerPlugin = {
    id: 'cxMarker',
    afterDatasetsDraw(chart) {
      if (marker < 0) return;
      const x = chart.scales.x.getPixelForValue(marker);
      const { top, bottom } = chart.chartArea;
      const { ctx } = chart;
      ctx.save();
      ctx.strokeStyle = NAVY;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      ctx.restore();
    },
  };

  const base = () => ({
    responsive: true,
    maintainAspectRatio: false,
    ...(reduceMotion ? { animation: false } : {}),
  });

  function makeCharts() {
    if (!ChartJS || charts.line) return;
    ChartJS.defaults.font.family = getComputedStyle(chartsRoot).fontFamily;
    ChartJS.defaults.color = NAVY;
    const grid = { color: '#e8eef1' };

    charts.line = new ChartJS($('canvas', fig('line')), {
      type: 'line',
      data: { labels: [], datasets: [] },
      options: {
        ...base(),
        interaction: { mode: 'index', intersect: false },
        spanGaps: false,
        scales: {
          x: { grid, ticks: { maxRotation: 0, autoSkipPadding: 8 }, title: { display: true } },
          y: { grid, title: { display: true } },
        },
        plugins: {
          legend: { labels: { usePointStyle: true } },
          tooltip: {
            callbacks: {
              title: items => `${items[0].label} ${charts.line.$zoneName ?? ''}`,
              label: c => `${c.dataset.label}: ${formatValue(c.parsed.y, metric)}`,
            },
          },
        },
      },
      plugins: [markerPlugin],
    });

    charts.bar = new ChartJS($('canvas', fig('bar')), {
      type: 'bar',
      data: { labels: [], datasets: [{ data: [], borderRadius: 4 }] },
      options: {
        ...base(),
        indexAxis: 'y',
        scales: { x: { beginAtZero: true, grid, title: { display: true } }, y: { grid: { display: false } } },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: c => formatValue(c.parsed.x, metric) } },
        },
        onClick: (e, els) => els[0] && selectPlace(barIds[els[0].index]),
        onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : ''; },
      },
    });

    charts.pie = new ChartJS($('canvas', fig('pie')), {
      type: 'doughnut',
      data: { labels: [], datasets: [{ data: [], backgroundColor: BIN_COLORS, borderColor: '#fff', borderWidth: 2 }] },
      options: {
        ...base(),
        plugins: {
          legend: {
            position: 'bottom',
            // Legenda menyorot irisan, tidak menyembunyikannya, supaya penyebut tetap.
            onClick(e, item, legend) {
              const c = legend.chart;
              const els = [{ datasetIndex: 0, index: item.index }];
              c.setActiveElements(els);
              c.tooltip.setActiveElements(els, { x: c.width / 2, y: c.height / 2 });
              c.update();
            },
          },
          tooltip: {
            callbacks: {
              label: c => {
                const { pct, valid } = charts.pie.$bins[c.dataIndex];
                return `${c.parsed} jam, ${formatNumber(pct)}% dari ${valid} jam valid`;
              },
            },
          },
        },
      },
    });
  }

  function showEmpty(key, message) {
    const f = fig(key);
    $('.cx-canvas', f).hidden = Boolean(message);
    const p = $('.cx-empty', f);
    p.hidden = !message;
    p.textContent = message ?? '';
  }

  // ----- render -----
  function render(forceAnimate = false) {
    if (!view) return;
    syncChecks();
    ChartJS ??= globalThis.Chart;
    makeCharts();
    const v = { ...view, selectedIds };
    const m = METRICS[metric];
    const s = chartSeries(hours, places, v, metric);
    const at = localParts(view.atUtc, s.zone);
    const dateLabel = longDate(view.atUtc, s.zone);
    const whenLabel = `${at.time} ${at.zoneName}, ${dateLabel}`;
    const key = [s.dateKey, metric, selectedIds.join(), view.placeId, hours.length].join('|');
    const mode = !view.playing && (forceAnimate || key !== lastKey) ? undefined : 'none';
    lastKey = key;
    const noChart = ChartJS ? null : 'Pustaka grafik gagal dimuat. Angka tetap tersedia di tabel data.';

    // Tabel perbandingan
    const c = compare(hours, v, metric);
    $('.cx-compare').innerHTML = `
      <caption>${esc(m.label)} pada ${esc(whenLabel)}</caption>
      <thead><tr><th scope="col">Kota</th><th scope="col">${esc(m.label)} (${esc(m.unit)})</th><th scope="col">Selisih terhadap ${esc(nameOf(c.refId ?? ''))}</th></tr></thead>
      <tbody>${c.rows.map((r, i) => `<tr><th scope="row"><span class="cx-dot" style="background:${COMPARE_COLORS[i]}"></span>${esc(nameOf(r.placeId))}</th>
        <td>${formatNumber(r.value)}</td><td>${i === 0 ? 'acuan' : signed(r.diff)}</td></tr>`).join('')}</tbody>`;
    $('.cx-compare-note').textContent = c.canCompare
      ? `Selisih = nilai kota dikurangi nilai ${nameOf(c.refId)} pada waktu absolut yang sama. — berarti tidak ada data.`
      : 'Pilih minimal dua kota yang punya data pada jam ini untuk membandingkan. — berarti tidak ada data.';

    // Grafik garis
    const lf = fig('line');
    $('.cx-h3', lf).textContent = `Kapan ${m.label.toLowerCase()} paling tinggi? ${dateLabel}`;
    const peaks = s.datasets.map(d => {
      let best = -1;
      d.values.forEach((val, i) => { if (val != null && (best < 0 || val > d.values[best])) best = i; });
      const gaps = d.values.filter(val => val == null).length;
      return best < 0
        ? `${d.name} tidak ada data`
        : `${d.name} ${formatValue(d.values[best], metric)} pukul ${s.labels[best]}${gaps ? ` (${gaps} jam kosong)` : ''}`;
    });
    const lineSummary = s.datasets.length
      ? `Nilai tertinggi ${m.label === "PM2.5" ? m.label : m.label.toLowerCase()} menurut jam ${s.zoneName}: ${peaks.join('; ')}. Garis terputus menandai jam tanpa data, garis putus-putus vertikal menandai jam terpilih.`
      : 'Pilih minimal satu kota.';
    $('.cx-summary', lf).textContent = lineSummary;
    $('canvas', lf).setAttribute('aria-label', lineSummary);
    const lineEmpty = noChart ?? (s.datasets.some(d => d.values.some(val => val != null)) ? null : `Tidak ada data ${m.label} untuk kota terpilih pada tanggal ini.`);
    showEmpty('line', lineEmpty);
    $('table', lf).innerHTML = `
      <caption>${esc(m.label)} (${esc(m.unit)}) per jam, ${esc(dateLabel)}. — berarti tidak ada data.</caption>
      <thead><tr><th scope="col">Jam ${esc(s.zoneName)}</th>${s.datasets.map(d => `<th scope="col">${esc(d.name)}</th>`).join('')}</tr></thead>
      <tbody>${s.times.map((t, i) => `<tr${i === s.markerIndex ? ' class="cx-now" aria-current="time"' : ''}><th scope="row">${s.labels[i]}</th>${s.datasets.map(d => `<td>${formatNumber(d.values[i])}</td>`).join('')}</tr>`).join('')}</tbody>`;
    marker = s.markerIndex;
    if (charts.line) {
      const ch = charts.line;
      ch.$zoneName = s.zoneName;
      ch.data.labels = s.labels;
      ch.data.datasets = s.datasets.map((d, i) => ({
        label: d.name,
        data: d.values,
        borderColor: COMPARE_COLORS[i],
        backgroundColor: COMPARE_COLORS[i],
        pointStyle: POINTS[i],
        borderDash: DASHES[i],
        borderWidth: 2,
        tension: 0.25,
        pointRadius: ctx => (ctx.dataIndex === marker ? 5 : 2),
      }));
      ch.options.scales.x.title.text = `Jam lokal ${s.zoneName}`;
      ch.options.scales.y.title.text = `${m.label} (${m.unit})`;
      ch.update(mode);
    }

    // Grafik batang: semua lokasi terpantau, kota terpilih berwarna
    const r = rank(hours, places, v, metric, 'desc');
    barIds = r.entries.map(e => e.placeId);
    const bf = fig('bar');
    $('.cx-h3', bf).textContent = `Di mana ${m.label.toLowerCase()} lebih tinggi pada jam yang sama?`;
    const barSummary = r.valid
      ? `Pukul ${whenLabel}: tertinggi ${r.leaders.map(nameOf).join(', ')} (${formatValue(r.entries[0].value, metric)}), terendah ${r.trailers.map(nameOf).join(', ')} (${formatValue(r.entries.at(-1).value, metric)}), dari ${r.valid} dari ${r.total} lokasi terpantau. Klik batang untuk memilih lokasi.`
      : `Tidak ada data ${m.label} pada ${whenLabel}.`;
    $('.cx-summary', bf).textContent = barSummary;
    $('canvas', bf).setAttribute('aria-label', barSummary);
    $('.cx-bar-missing').textContent = r.missing.length ? `Tanpa data pada jam ini, tidak diperingkat: ${r.missing.map(nameOf).join(', ')}.` : '';
    showEmpty('bar', noChart ?? (r.valid ? null : barSummary));
    $('.cx-canvas', bf).style.height = `${Math.max(160, 40 * r.valid + 70)}px`;
    $('table', bf).innerHTML = `
      <caption>${esc(m.label)} (${esc(m.unit)}) pada ${esc(whenLabel)}</caption>
      <thead><tr><th scope="col">Urutan</th><th scope="col">Lokasi</th><th scope="col">${esc(m.label)}</th></tr></thead>
      <tbody>${r.entries.map((e, i) => `<tr><td>${i + 1}</td><th scope="row">${esc(nameOf(e.placeId))}</th><td>${formatNumber(e.value)}</td></tr>`).join('')}
      ${r.missing.map(id => `<tr><td>—</td><th scope="row">${esc(nameOf(id))}</th><td>tidak ada data</td></tr>`).join('')}</tbody>`;
    if (charts.bar) {
      const ch = charts.bar;
      ch.data.labels = barIds.map(nameOf);
      Object.assign(ch.data.datasets[0], {
        label: m.label,
        data: r.entries.map(e => e.value),
        backgroundColor: barIds.map(colorOf),
      });
      ch.options.scales.x.suggestedMax = axisMax(hours, places, s.times, metric) ?? undefined;
      ch.options.scales.x.title.text = `${m.label} (${m.unit})`;
      // Sorotan dari kalimat narasi hanya berlaku untuk jam dan variabel saat diklik.
      if (ch.getActiveElements().length) {
        ch.setActiveElements([]);
        ch.tooltip.setActiveElements([], { x: 0, y: 0 });
      }
      ch.update(mode);
    }

    // Donat PM2.5 lokasi aktif sepanjang tanggal lokal
    const pf = fig('pie');
    const activeName = nameOf(view.placeId);
    const pmValues = s.times.map(t => valueAt(hours, view.placeId, t, 'pm25'));
    const b = pm25Bins(pmValues);
    $('.cx-h3', pf).textContent = `Berapa jam PM2.5 berada di tiap rentang? ${activeName}`;
    const most = b.bins.reduce((x, y) => (y.count > x.count ? y : x), b.bins[0]);
    const pieSummary = b.valid
      ? `${dateLabel}: ${b.valid} jam punya data PM2.5, ${b.missing} jam tanpa data. Rentang terbanyak ${most.label} µg/m³ selama ${most.count} jam.`
      : `Tidak ada data PM2.5 untuk ${activeName} pada ${dateLabel}${b.missing ? ` (${b.missing} jam tanpa data)` : ''}.`;
    $('.cx-summary', pf).textContent = pieSummary;
    $('canvas', pf).setAttribute('aria-label', pieSummary);
    showEmpty('pie', noChart ?? (b.valid ? null : pieSummary));
    $('table', pf).innerHTML = `
      <caption>Jumlah jam PM2.5 per rentang, ${esc(activeName)}, ${esc(dateLabel)}</caption>
      <thead><tr><th scope="col">Rentang (µg/m³)</th><th scope="col">Jam</th><th scope="col">Persen jam valid</th></tr></thead>
      <tbody>${b.bins.map(x => `<tr><th scope="row">${x.label}</th><td>${x.count}</td><td>${x.pct == null ? '—' : `${formatNumber(x.pct)}%`}</td></tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Jam valid</th><td colspan="2">${b.valid}</td></tr><tr><th scope="row">Jam tanpa data</th><td colspan="2">${b.missing}</td></tr></tfoot>`;
    if (charts.pie) {
      const ch = charts.pie;
      ch.$bins = b.bins.map(x => ({ ...x, valid: b.valid }));
      ch.data.labels = b.bins.map(x => `${x.label} µg/m³`);
      ch.data.datasets[0].data = b.bins.map(x => x.count);
      ch.update(mode);
    }

    renderInsights(v, s.zone, whenLabel);
  }

  // ----- insights -----
  const extList = $('.cx-ext', insightsRoot);
  const storyList = $('.cx-story', insightsRoot);

  extList.addEventListener('click', e => {
    const btn = e.target.closest('button[data-place]');
    if (btn) selectPlace(btn.dataset.place);
  });
  storyList.addEventListener('click', e => {
    const btn = e.target.closest('button[data-metric]');
    if (btn) showSupport(btn.dataset.metric, btn.dataset.places.split(','));
  });

  function renderInsights(v, zone, whenLabel) {
    $('.cx-ext-when', insightsRoot).textContent = `Pada ${whenLabel}. Klik nama lokasi untuk menyorotnya di peta.`;
    extList.innerHTML = EXTREMES.map(x => {
      const r = rank(hours, places, v, x.metric, x.order);
      const body = r.valid
        ? `<span class="cx-ext-val">${esc(formatValue(r.entries[0].value, x.metric))}</span>
           ${r.leaders.map(id => `<button type="button" class="cx-link" data-place="${esc(id)}">${esc(nameOf(id))}</button>`).join(' ')}
           <span class="cx-note">${r.valid} dari ${r.total} lokasi${r.leaders.length > 1 ? ', seri' : ''}</span>`
        : `<span class="cx-note">tidak ada data dari ${r.total} lokasi</span>`;
      return `<li><span class="cx-ext-title">${x.title}</span> ${body}</li>`;
    }).join('');

    storyList.setAttribute('aria-live', view.playing ? 'off' : 'polite');
    storyList.innerHTML = STORY_METRICS.map(mt => {
      const ins = describe(rank(hours, places, v, mt, 'desc'), places, zone);
      const i = ins.at(-1);
      return `<li><button type="button" class="cx-story-btn" data-metric="${mt}" data-places="${esc(i.placeIds.join(','))}">${esc(i.text)}</button></li>`;
    }).join('');
  }

  function showSupport(mt, ids) {
    if (metric !== mt) {
      metric = mt;
      metricSelect.value = mt;
      render(true);
    }
    const f = fig('bar');
    f.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    f.focus({ preventScroll: true });
    const ch = charts.bar;
    if (!ch) return;
    const els = ids.map(id => ({ datasetIndex: 0, index: barIds.indexOf(id) })).filter(x => x.index >= 0);
    ch.setActiveElements(els);
    ch.tooltip.setActiveElements(els.slice(0, 1), { x: 0, y: 0 });
    ch.update();
  }

  return function update({ hours: h = [], places: p = [], view: nextView }) {
    const placesChanged = p !== places;
    const prevPlaceId = view?.placeId;
    const hoursChanged = h !== hours;
    hours = h;
    places = p;
    view = nextView;
    if (placesChanged) buildChecks();
    if (hoursChanged) syncMetrics();
    const known = new Set(places.map(x => x.id));
    selectedIds = selectedIds.filter(id => known.has(id));
    if (selectedIds.length < 2) {
      selectedIds = [...new Set([view.placeId, ...places.map(x => x.id)].filter(id => known.has(id)))].slice(0, 3);
    } else if (view.placeId !== prevPlaceId && known.has(view.placeId) && !selectedIds.includes(view.placeId)) {
      // Lokasi aktif baru masuk perbandingan sebagai acuan; pilihan lain dipertahankan.
      selectedIds = [view.placeId, ...selectedIds].slice(0, MAX_SELECTED);
    }
    render(hoursChanged);
  };
}
