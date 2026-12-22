// Halaman Bandingkan: tiga grafik (T1), kontrol perbandingan (T4), ekstrem dan narasi (T5).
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
const BIN_COLORS = ['#a8ddd6', '#4fb3a8', '#007c72', '#0b5563', '#0f1c2a'];
const BIN_EDGES = [0, 10, 20, 30, 40];
const STORY_METRICS = ['tempC', 'rainPct', 'pm25'];
const INK = '#0f1c2a';
const SUB = '#4e5e6d';
const LINE = '#d4dce2';
const SUN = '#f2b33d';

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

// Minimum, maksimum dan rata-rata dari jam valid saja. Seri memakai kemunculan pertama.
export function seriesStats(values) {
  let min = null; let max = null; let minIndex = -1; let maxIndex = -1; let sum = 0; let n = 0;
  values.forEach((v, i) => {
    if (!Number.isFinite(v)) return;
    n += 1;
    sum += v;
    if (min == null || v < min) { min = v; minIndex = i; }
    if (max == null || v > max) { max = v; maxIndex = i; }
  });
  return { min, minIndex, max, maxIndex, mean: n ? sum / n : null, n };
}

// Letakkan label {x, y, w, h, side} di dalam area tanpa menimpa label lain atau rintangan.
// Urutan coba: sisi pilihan, sisi lawan, lalu bergeser ke kanan/kiri titik.
export function layoutLabels(items, area, obstacles = [], gap = 6) {
  const boxes = [...obstacles];
  const hits = b => boxes.some(o => b.left < o.right && o.left < b.right && b.top < o.bottom && o.top < b.bottom);
  const inside = b => b.top >= area.top && b.bottom <= area.bottom;
  return items.map(it => {
    const at = (side, dx = 0) => {
      const left = Math.min(Math.max(it.x - it.w / 2 + dx, area.left), area.right - it.w);
      const top = side === 'above' ? it.y - gap - it.h : it.y + gap;
      return { left, top, right: left + it.w, bottom: top + it.h, side };
    };
    const other = it.side === 'above' ? 'below' : 'above';
    const shift = it.w / 2 + gap;
    const tries = [at(it.side), at(other), at(it.side, shift), at(it.side, -shift), at(other, shift), at(other, -shift)];
    const best = tries.find(b => inside(b) && !hits(b)) ?? tries.find(inside) ?? tries[0];
    boxes.push(best);
    return { id: it.id, left: best.left, top: best.top, side: best.side };
  });
}

// Pilihan perbandingan: lokasi aktif selalu acuan nomor 1, lokasi tak dikenal dibuang,
// minimal dua kota (dilengkapi lokasi pertama), maksimal MAX_SELECTED.
export function nextSelection(selectedIds, placeId, placeIds) {
  const known = new Set(placeIds);
  let ids = [...new Set(selectedIds)].filter(id => known.has(id));
  if (known.has(placeId)) ids = [placeId, ...ids.filter(id => id !== placeId)];
  if (ids.length < 2) ids = [...new Set([...ids, ...placeIds])].slice(0, 3);
  return ids.slice(0, MAX_SELECTED);
}

// Angka tengah donat: irisan yang disorot, atau rentang dengan jam terbanyak.
export function centerText(bins, valid, active = -1) {
  if (!valid) return { value: '—', unit: 'tanpa data', caption: 'PM2.5' };
  const b = active >= 0 ? bins[active] : bins.reduce((x, y) => (y.count > x.count ? y : x));
  return { value: String(b.count), unit: `dari ${valid} jam`, caption: `${b.label} µg/m³` };
}

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const UNIT_RE = /(-?\d+(?:,\d+)?) (°C|µg\/m³|poin persen|km\/jam|mm|%)/g;
export const emphasize = text => esc(text).replace(UNIT_RE, '<strong>$1 $2</strong>');

// Kalimat utama tanpa awalan "Pada 14.00 WIB, " karena jam sudah tampil di atasnya.
export function headline(text) {
  const rest = text.replace(/^Pada [^,]+, /, '');
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

// ---------- UI ----------

const signed = d => (d == null ? '—' : `${d > 0 ? '+' : ''}${formatNumber(d)}`);

const figure = (key, kicker, extra = '') => `
  <figure class="panel cx-fig cx-fig-${key}" data-fig="${key}" tabindex="-1">
    <figcaption>
      <p class="cx-kicker">${kicker}</p>
      <h2 class="cx-title"></h2>
      <p class="cx-summary"></p>
    </figcaption>
    <div class="cx-canvas cx-canvas-${key}"><canvas role="img"></canvas><div class="cx-tip" aria-hidden="true"></div></div>
    <p class="cx-empty" hidden></p>
    ${extra}
    <details class="cx-details"><summary>Tabel data</summary><div class="cx-scroll"><table class="cx-table"></table></div></details>
  </figure>`;

const CHARTS_HTML = `
<div class="cx">
  <div class="cx-toolbar">
    <fieldset class="cx-group cx-places">
      <legend class="cx-kicker">Kota dibandingkan · 2–${MAX_SELECTED} · lokasi aktif = acuan nomor 1</legend>
      <div class="cx-chips cx-checks"></div>
    </fieldset>
    <fieldset class="cx-group cx-metrics">
      <legend class="cx-kicker">Variabel garis dan batang</legend>
      <div class="cx-chips">${Object.entries(METRICS).map(([k, m]) => `
        <label class="cx-chip"><input type="radio" name="cx-metric" value="${k}"><span>${m.label}</span></label>`).join('')}</div>
    </fieldset>
  </div>
  <section class="cx-deltas-wrap" aria-labelledby="cx-deltas-h">
    <h2 class="cx-kicker" id="cx-deltas-h"></h2>
    <ul class="cx-deltas"></ul>
    <p class="cx-note cx-compare-note"></p>
  </section>
  ${figure('line', 'Grafik 1 · per jam')}
  <div class="cx-grid">
    ${figure('bar', 'Grafik 2 · jam terpilih', '<p class="cx-note cx-bar-missing"></p>')}
    ${figure('pie', 'Grafik 3 · sebaran harian', '<p class="cx-note">Interval deskriptif 10 µg/m³, batas kiri inklusif (10 masuk 10–&lt;20), ≥40 digabung. Bukan kategori kesehatan atau ISPU. Persentase dari jam yang punya data. Klik legenda untuk menyorot irisan.</p>')}
  </div>
</div>`;

const INSIGHTS_HTML = `
<div class="cx-ins">
  <article class="cx-lead" aria-live="polite">
    <p class="cx-kicker cx-lead-when"></p>
    <button type="button" class="cx-lead-btn"></button>
  </article>
  <div class="cx-ins-grid">
    <section class="panel cx-ins-block" aria-labelledby="cx-story-h">
      <h2 class="cx-h2" id="cx-story-h">Temuan lain</h2>
      <p class="cx-note">Klik kalimat untuk membuka grafik pendukung pada jam yang sama.</p>
      <ul class="cx-story"></ul>
    </section>
    <section class="panel cx-ins-block" aria-labelledby="cx-ext-h">
      <h2 class="cx-h2" id="cx-ext-h">Ekstrem di antara lokasi terpantau</h2>
      <p class="cx-note cx-ext-when"></p>
      <ul class="cx-ext"></ul>
    </section>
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

// Tooltip HTML bersama: isi dari build(tooltip), posisi dijepit di dalam kanvas.
function htmlTooltip(build) {
  return ({ chart, tooltip }) => {
    const el = chart.canvas.parentNode.querySelector('.cx-tip');
    if (!el) return;
    if (tooltip.opacity === 0 || !tooltip.dataPoints?.length) {
      el.classList.remove('on');
      return;
    }
    el.innerHTML = build(tooltip);
    el.classList.add('on');
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.min(Math.max(tooltip.caretX - w / 2, 0), chart.width - w);
    let top = tooltip.caretY - h - 14;
    if (top < 0) top = Math.min(tooltip.caretY + 14, chart.height - h);
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  };
}

function pill(ctx, box, text, { bg = '#fff', fg = INK, border = LINE } = {}) {
  ctx.fillStyle = bg;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.left, box.top, box.right - box.left, box.bottom - box.top, 3);
  ctx.fill();
  if (border) ctx.stroke();
  ctx.fillStyle = fg;
  ctx.fillText(text, box.left + 6, (box.top + box.bottom) / 2 + 0.5);
}

export function initCharts(chartsRoot, insightsRoot, selectPlace = () => {}) {
  ensureCss();
  chartsRoot.innerHTML = CHARTS_HTML;
  insightsRoot.innerHTML = INSIGHTS_HTML;
  const $ = (sel, root = chartsRoot) => root.querySelector(sel);
  const fig = key => $(`[data-fig="${key}"]`);
  const reduceMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--mono').trim() || 'ui-monospace, monospace';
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
  let pending = false;
  let pendingAnimate = false;
  const charts = {};

  const nameOf = id => places.find(p => p.id === id)?.name ?? id;
  const colorOf = id => {
    const i = selectedIds.indexOf(id);
    return i < 0 ? OTHER : COMPARE_COLORS[i];
  };
  // Halaman Bandingkan disembunyikan lead lewat [hidden]; grafik dirender saat tampil lagi.
  const visible = () => chartsRoot.getClientRects().length > 0;

  // ----- kontrol -----
  const checks = $('.cx-checks');
  const metricBox = $('.cx-metrics');
  const metricInputs = [...metricBox.querySelectorAll('input')];

  checks.addEventListener('change', e => {
    selectedIds = nextSelection(toggleSelection(selectedIds, e.target.value), view?.placeId, places.map(x => x.id));
    render();
  });
  metricBox.addEventListener('change', e => {
    metric = e.target.value;
    render();
  });
  const setMetric = mt => {
    metric = mt;
    for (const i of metricInputs) i.checked = i.value === mt;
  };
  setMetric(metric);

  function buildChecks() {
    checks.innerHTML = places.map(p => `
      <label class="cx-chip cx-check"><input type="checkbox" value="${esc(p.id)}">
        <span class="cx-swatch" aria-hidden="true"></span><span>${esc(p.name)}</span></label>`).join('');
  }

  // Variabel tanpa data sama sekali dinonaktifkan.
  function syncMetrics() {
    for (const i of metricInputs) i.disabled = !hours.some(h => Number.isFinite(h[i.value]));
    if (metricInputs.find(i => i.value === metric)?.disabled) {
      setMetric(metricInputs.find(i => !i.disabled)?.value ?? 'tempC');
    }
  }

  function syncChecks() {
    for (const input of checks.querySelectorAll('input')) {
      const i = selectedIds.indexOf(input.value);
      input.checked = i >= 0;
      // Acuan (lokasi aktif) diganti lewat pemilih lokasi bersama, jadi tidak bisa dilepas di sini.
      input.disabled = i < 0 ? selectedIds.length >= MAX_SELECTED : i === 0 || selectedIds.length <= 2;
      input.closest('label').title = i === 0 ? 'Acuan mengikuti lokasi aktif. Ganti lewat pemilih lokasi.' : '';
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

  // ----- plugin kanvas -----
  // Garis jam terpilih, rata-rata acuan, serta label min/maks acuan yang tidak saling menimpa.
  const lineAnnotations = {
    id: 'cxLine',
    afterDatasetsDraw(chart) {
      const a = chart.$ann;
      const area = chart.chartArea;
      if (!a || !area) return;
      const { ctx, scales: { x, y } } = chart;
      ctx.save();
      ctx.font = `500 11px ${mono()}`;
      ctx.textBaseline = 'middle';
      const box = (text, px, py, side, id) => ({ id, text, x: px, y: py, w: ctx.measureText(text).width + 12, h: 18, side });
      const obstacles = [];

      if (marker >= 0) {
        const mx = x.getPixelForValue(marker);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(mx, area.top + 18);
        ctx.lineTo(mx, area.bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        const t = chart.data.labels[marker];
        const w = ctx.measureText(t).width + 12;
        const left = Math.min(Math.max(mx - w / 2, area.left), area.right - w);
        const b = { left, top: area.top, right: left + w, bottom: area.top + 18 };
        pill(ctx, b, t, { bg: SUN, border: null });
        obstacles.push(b);
      }

      const labels = [];
      if (a.mean != null) {
        const my = y.getPixelForValue(a.mean);
        ctx.strokeStyle = a.color;
        ctx.globalAlpha = 0.8;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(area.left, my);
        ctx.lineTo(area.right, my);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        const t = area.right - area.left < 460 ? `rata-rata ${formatNumber(a.mean)}` : `rata-rata ${a.name} ${formatNumber(a.mean)} · ${a.n} jam`;
        const b = box(t, area.right, my, 'above', 'mean');
        b.x = area.right - b.w / 2;
        labels.push(b);
      }
      const meta = chart.getDatasetMeta(0);
      for (const [id, idx, side, word] of [['max', a.maxIndex, 'above', 'maks'], ['min', a.minIndex, 'below', 'min']]) {
        const pt = meta.data[idx];
        if (idx < 0 || !pt || a.max === a.min && id === 'min') continue;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = a.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        labels.push(box(`${word} ${formatNumber(a[id])} · ${chart.data.labels[idx]}`, pt.x, pt.y, side, id));
      }
      const placed = layoutLabels(labels, area, obstacles);
      placed.forEach((p, i) => {
        const l = labels[i];
        pill(ctx, { left: p.left, top: p.top, right: p.left + l.w, bottom: p.top + l.h }, l.text,
          p.id === 'mean' ? { bg: '#ffffffb3', fg: SUB, border: null } : { border: a.color });
      });
      ctx.restore();
    },
  };

  // Nilai di ujung batang dan rata-rata semua lokasi bernilai pada jam terpilih.
  const barAnnotations = {
    id: 'cxBar',
    afterDatasetsDraw(chart) {
      const a = chart.$ann;
      const area = chart.chartArea;
      if (!a || !area) return;
      const { ctx, scales: { x } } = chart;
      ctx.save();
      ctx.font = `500 11px ${mono()}`;
      ctx.textBaseline = 'middle';
      if (a.mean != null) {
        const mx = x.getPixelForValue(a.mean);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(mx, area.top);
        ctx.lineTo(mx, area.bottom);
        ctx.stroke();
      }
      chart.getDatasetMeta(0).data.forEach((bar, i) => {
        const t = formatNumber(chart.data.datasets[0].data[i]);
        const w = ctx.measureText(t).width;
        const fits = bar.x + 6 + w <= area.right;
        const tx = fits ? bar.x + 6 : bar.x - w - 6;
        if (fits) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(tx - 2, bar.y - 8, w + 4, 16);
        }
        ctx.fillStyle = fits ? INK : '#fff';
        ctx.fillText(t, tx, bar.y);
      });
      ctx.restore();
    },
  };

  const pieCenter = {
    id: 'cxCenter',
    afterDatasetsDraw(chart) {
      const arc = chart.getDatasetMeta(0).data[0];
      if (!arc || !chart.$bins) return;
      const r = arc.innerRadius;
      const c = centerText(chart.$bins, chart.$valid, chart.getActiveElements()[0]?.index ?? -1);
      const { ctx } = chart;
      const big = Math.max(18, Math.min(44, r * 0.52));
      const small = Math.max(10, Math.min(13, r * 0.16));
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = INK;
      ctx.font = `600 ${big}px ${mono()}`;
      ctx.fillText(c.value, arc.x, arc.y - small * 0.9);
      ctx.fillStyle = SUB;
      ctx.font = `500 ${small}px ${mono()}`;
      ctx.fillText(c.unit, arc.x, arc.y + big * 0.42);
      ctx.fillText(c.caption, arc.x, arc.y + big * 0.42 + small * 1.35);
      ctx.restore();
    },
  };

  const base = () => ({
    responsive: true,
    maintainAspectRatio: false,
    ...(reduceMotion ? { animation: false } : {}),
  });

  const row = (color, name, value, extra = '') => `<div class="cx-tip-row"><i style="background:${color}"></i><span>${esc(name)}</span><b>${value}</b>${extra ? `<em>${extra}</em>` : ''}</div>`;

  function makeCharts() {
    if (!ChartJS || charts.line) return;
    ChartJS.defaults.font.family = getComputedStyle(chartsRoot).fontFamily;
    ChartJS.defaults.color = SUB;
    ChartJS.defaults.borderColor = LINE;
    const tick = { font: { family: mono(), size: 11 } };
    const grid = { color: '#e9eef1' };

    charts.line = new ChartJS($('canvas', fig('line')), {
      type: 'line',
      data: { labels: [], datasets: [] },
      options: {
        ...base(),
        layout: { padding: { top: 4, right: 4 } },
        interaction: { mode: 'index', intersect: false },
        spanGaps: false,
        scales: {
          x: { grid: { display: false }, ticks: { ...tick, maxRotation: 0, autoSkipPadding: 12 }, border: { color: LINE } },
          y: { grid, grace: '12%', ticks: tick, border: { display: false }, title: { display: true, font: { size: 12 } } },
        },
        plugins: {
          legend: { align: 'start', labels: { usePointStyle: true, boxHeight: 8, padding: 14, color: INK } },
          tooltip: {
            enabled: false,
            external: htmlTooltip(t => {
              const ref = t.dataPoints.find(p => p.datasetIndex === 0)?.parsed.y;
              return `<p class="cx-tip-title">${esc(t.dataPoints[0].label)} ${esc(charts.line.$zoneName ?? '')}</p>${t.dataPoints.map(p => row(
                p.dataset.borderColor, p.dataset.label, esc(formatValue(p.parsed.y, metric)),
                p.datasetIndex > 0 && ref != null ? `${signed(p.parsed.y - ref)} vs acuan` : p.datasetIndex === 0 ? 'acuan' : '',
              )).join('')}`;
            }),
          },
        },
      },
      plugins: [lineAnnotations],
    });

    charts.bar = new ChartJS($('canvas', fig('bar')), {
      type: 'bar',
      data: { labels: [], datasets: [{ data: [], borderRadius: 3, barPercentage: 0.72, categoryPercentage: 0.9 }] },
      options: {
        ...base(),
        indexAxis: 'y',
        layout: { padding: { right: 8 } },
        scales: {
          x: { beginAtZero: true, grid, ticks: tick, border: { display: false }, title: { display: true, font: { size: 12 } } },
          y: { grid: { display: false }, border: { color: LINE }, ticks: { color: INK, font: { size: 13 } } },
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: false,
            external: htmlTooltip(t => {
              const p = t.dataPoints[0];
              const a = charts.bar.$ann;
              const id = barIds[p.dataIndex];
              const ref = a.refValue;
              const extra = id === a.refId ? 'acuan' : ref != null ? `${signed(p.parsed.x - ref)} vs ${esc(nameOf(a.refId))}` : '';
              return `<p class="cx-tip-title">Peringkat ${p.dataIndex + 1} dari ${barIds.length}</p>${row(
                p.dataset.backgroundColor[p.dataIndex], p.label, esc(formatValue(p.parsed.x, metric)), extra)}`;
            }),
          },
        },
        onClick: (e, els) => els[0] && selectPlace(barIds[els[0].index]),
        onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : ''; },
      },
      plugins: [barAnnotations],
    });

    charts.pie = new ChartJS($('canvas', fig('pie')), {
      type: 'doughnut',
      data: { labels: [], datasets: [{ data: [], backgroundColor: BIN_COLORS, borderColor: '#fff', borderWidth: 2, hoverOffset: 6 }] },
      options: {
        ...base(),
        cutout: '64%',
        layout: { padding: 6 },
        plugins: {
          legend: {
            position: 'bottom',
            labels: { usePointStyle: true, pointStyle: 'rectRounded', boxHeight: 10, padding: 12, color: INK, font: { family: mono(), size: 11 } },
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
            enabled: false,
            external: htmlTooltip(t => {
              const p = t.dataPoints[0];
              const bin = charts.pie.$bins[p.dataIndex];
              return `<p class="cx-tip-title">PM2.5 ${esc(bin.label)} µg/m³</p>${row(
                BIN_COLORS[p.dataIndex], `${bin.count} jam`, `${formatNumber(bin.pct)}%`, `dari ${charts.pie.$valid} jam valid`)}`;
            }),
          },
        },
      },
      plugins: [pieCenter],
    });

    // Gambar ulang setelah fon web siap agar label kanvas memakai IBM Plex Mono.
    document.fonts?.ready.then(() => Object.values(charts).forEach(c => c.update('none')));
  }

  function showEmpty(key, message) {
    const f = fig(key);
    $('.cx-canvas', f).hidden = Boolean(message);
    const p = $('.cx-empty', f);
    p.hidden = !message;
    p.textContent = message ?? '';
  }

  // Gradasi lembut di bawah garis acuan; dibuat ulang bila ukuran area berubah.
  const gradients = new WeakMap();
  const areaFill = color => ({ chart }) => {
    const area = chart.chartArea;
    if (!area) return 'transparent';
    const key = `${color}|${area.top}|${area.bottom}`;
    const cache = gradients.get(chart);
    if (cache?.key === key) return cache.g;
    const g = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, `${color}38`);
    g.addColorStop(1, `${color}00`);
    gradients.set(chart, { key, g });
    return g;
  };

  // ----- render -----
  function render(forceAnimate = false) {
    if (!view) return;
    syncChecks(); // event cx:selection tetap dikirim walau halaman tersembunyi
    if (!visible()) {
      pending = true;
      pendingAnimate ||= forceAnimate;
      return;
    }
    forceAnimate ||= pendingAnimate;
    pending = false;
    pendingAnimate = false;
    ChartJS ??= globalThis.Chart;
    makeCharts();
    const v = { ...view, selectedIds };
    const m = METRICS[metric];
    const lower = m.label === 'PM2.5' ? m.label : m.label.toLowerCase();
    const s = chartSeries(hours, places, v, metric);
    const at = localParts(view.atUtc, s.zone);
    const dateLabel = longDate(view.atUtc, s.zone);
    const whenLabel = `${at.time} ${at.zoneName}, ${dateLabel}`;
    const key = [s.dateKey, metric, selectedIds.join(), view.placeId, hours.length].join('|');
    const mode = !view.playing && (forceAnimate || key !== lastKey) ? undefined : 'none';
    lastKey = key;
    const noChart = ChartJS ? null : 'Pustaka grafik gagal dimuat. Angka tetap tersedia di tabel data.';

    // Kartu selisih terhadap acuan
    const c = compare(hours, v, metric);
    $('#cx-deltas-h').textContent = `${m.label} pukul ${at.time} ${at.zoneName} · selisih terhadap ${nameOf(c.refId ?? '')}`;
    $('.cx-deltas').innerHTML = c.rows.map((r, i) => `
      <li class="cx-delta" style="--c:${COMPARE_COLORS[i]}">
        <span class="cx-delta-name"><span class="cx-swatch" style="background:${COMPARE_COLORS[i]}">${i + 1}</span>${esc(nameOf(r.placeId))}</span>
        <span class="cx-delta-val">${formatNumber(r.value)}<small> ${esc(m.unit)}</small></span>
        <span class="cx-delta-diff">${i === 0 ? 'acuan' : r.diff == null ? 'tanpa selisih' : `${signed(r.diff)} ${esc(m.unit)}`}</span>
      </li>`).join('');
    $('.cx-compare-note').textContent = c.canCompare
      ? `Selisih = nilai kota dikurangi nilai ${nameOf(c.refId)} pada waktu absolut yang sama. — berarti tidak ada data.`
      : 'Pilih minimal dua kota yang punya data pada jam ini untuk membandingkan. — berarti tidak ada data.';

    // Grafik garis
    const lf = fig('line');
    $('.cx-title', lf).textContent = `Kapan ${lower} paling tinggi? ${dateLabel}`;
    const refStats = seriesStats(s.datasets[0]?.values ?? []);
    const peaks = s.datasets.map(d => {
      const st = seriesStats(d.values);
      const gaps = d.values.length - st.n;
      return st.n
        ? `${d.name} ${formatValue(st.max, metric)} pukul ${s.labels[st.maxIndex]}${gaps ? ` (${gaps} jam kosong)` : ''}`
        : `${d.name} tidak ada data`;
    });
    const lineSummary = s.datasets.length
      ? `Nilai tertinggi ${lower} menurut jam ${s.zoneName}: ${peaks.join('; ')}.${refStats.n ? ` Garis titik-titik mendatar = rata-rata ${s.datasets[0].name} (acuan) ${formatValue(refStats.mean, metric)} dari ${refStats.n} jam valid tanggal ini.` : ''} Area berwarna menandai acuan, label kuning jam terpilih, celah garis jam tanpa data.`
      : 'Pilih minimal dua kota.';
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
      ch.$ann = { ...refStats, color: COMPARE_COLORS[0], name: s.datasets[0]?.name ?? '' };
      ch.data.labels = s.labels;
      ch.data.datasets = s.datasets.map((d, i) => ({
        label: d.name,
        data: d.values,
        borderColor: COMPARE_COLORS[i],
        backgroundColor: i === 0 ? areaFill(COMPARE_COLORS[0]) : COMPARE_COLORS[i],
        fill: i === 0 ? 'start' : false,
        pointStyle: POINTS[i],
        pointBackgroundColor: COMPARE_COLORS[i],
        borderDash: DASHES[i],
        borderWidth: i === 0 ? 2.5 : 1.75,
        tension: 0.3,
        pointRadius: ctx => (ctx.dataIndex === marker ? 4.5 : 0),
        pointHoverRadius: 5,
      }));
      ch.options.scales.y.title.text = `${m.label} (${m.unit})`;
      ch.update(mode);
    }

    // Grafik batang: semua lokasi terpantau, kota terpilih berwarna
    const r = rank(hours, places, v, metric, 'desc');
    barIds = r.entries.map(e => e.placeId);
    const barMean = seriesStats(r.entries.map(e => e.value));
    const bf = fig('bar');
    $('.cx-title', bf).textContent = `Di mana ${lower} lebih tinggi pukul ${at.time}?`;
    const barSummary = r.valid
      ? `${whenLabel}: tertinggi ${r.leaders.map(nameOf).join(', ')} (${formatValue(r.entries[0].value, metric)}), terendah ${r.trailers.map(nameOf).join(', ')} (${formatValue(r.entries.at(-1).value, metric)}), ${r.valid} dari ${r.total} lokasi terpantau. Garis titik-titik tegak = rata-rata ${r.valid} lokasi bernilai, ${formatValue(barMean.mean, metric)}. Klik batang untuk membuka lokasi di peta.`
      : `Tidak ada data ${m.label} pada ${whenLabel}.`;
    $('.cx-summary', bf).textContent = barSummary;
    $('canvas', bf).setAttribute('aria-label', barSummary);
    $('.cx-bar-missing').textContent = r.missing.length ? `Tanpa data pada jam ini, tidak diperingkat: ${r.missing.map(nameOf).join(', ')}.` : '';
    showEmpty('bar', noChart ?? (r.valid ? null : barSummary));
    $('.cx-canvas', bf).style.height = `${Math.max(170, 34 * r.valid + 64)}px`;
    $('table', bf).innerHTML = `
      <caption>${esc(m.label)} (${esc(m.unit)}) pada ${esc(whenLabel)}</caption>
      <thead><tr><th scope="col">Urutan</th><th scope="col">Lokasi</th><th scope="col">${esc(m.label)}</th></tr></thead>
      <tbody>${r.entries.map((e, i) => `<tr><td>${i + 1}</td><th scope="row">${esc(nameOf(e.placeId))}</th><td>${formatNumber(e.value)}</td></tr>`).join('')}
      ${r.missing.map(id => `<tr><td>—</td><th scope="row">${esc(nameOf(id))}</th><td>tidak ada data</td></tr>`).join('')}</tbody>`;
    if (charts.bar) {
      const ch = charts.bar;
      ch.$ann = { mean: barMean.mean, refId: c.refId, refValue: c.rows[0]?.value ?? null };
      ch.data.labels = barIds.map(nameOf);
      Object.assign(ch.data.datasets[0], {
        label: m.label,
        data: r.entries.map(e => e.value),
        backgroundColor: barIds.map(colorOf),
      });
      const max = axisMax(hours, places, s.times, metric);
      ch.options.scales.x.suggestedMax = max == null ? undefined : max * 1.12;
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
    $('.cx-title', pf).textContent = `Berapa jam PM2.5 di tiap rentang di ${activeName}?`;
    $('.cx-kicker', pf).textContent = `Grafik 3 · sebaran harian · ${activeName}, lokasi aktif dan acuan`;
    const ct = centerText(b.bins, b.valid);
    const pieSummary = b.valid
      ? `${dateLabel}: ${b.valid} jam punya data PM2.5, ${b.missing} jam tanpa data. Angka tengah: rentang terbanyak ${ct.caption}, ${ct.value} ${ct.unit}.`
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
      ch.$bins = b.bins;
      ch.$valid = b.valid;
      ch.data.labels = b.bins.map(x => `${x.label} µg/m³`);
      ch.data.datasets[0].data = b.bins.map(x => x.count);
      ch.update(mode);
    }

    renderInsights(v, s.zone, at);
  }

  // ----- insights -----
  const lead = $('.cx-lead', insightsRoot);
  const leadBtn = $('.cx-lead-btn', insightsRoot);
  const extList = $('.cx-ext', insightsRoot);
  const storyList = $('.cx-story', insightsRoot);

  extList.addEventListener('click', e => {
    const btn = e.target.closest('button[data-place]');
    if (btn) selectPlace(btn.dataset.place);
  });
  const onStory = e => {
    const btn = e.target.closest('button[data-metric]');
    if (btn) showSupport(btn.dataset.metric, btn.dataset.places.split(',').filter(Boolean));
  };
  storyList.addEventListener('click', onStory);
  leadBtn.addEventListener('click', onStory);

  function renderInsights(v, zone, at) {
    const when = `${at.time} ${at.zoneName}`;
    $('.cx-ext-when', insightsRoot).textContent = `Pukul ${when}. Klik nama lokasi untuk membukanya di peta.`;
    extList.innerHTML = EXTREMES.map(x => {
      const r = rank(hours, places, v, x.metric, x.order);
      const unit = METRICS[x.metric].unit;
      return `<li class="cx-tile">
        <span class="cx-kicker">${x.title}</span>
        ${r.valid
          ? `<span class="cx-tile-val">${formatNumber(r.entries[0].value)}<small> ${esc(unit)}</small></span>
             <span class="cx-tile-where">${r.leaders.map(id => `<button type="button" class="cx-link" data-place="${esc(id)}">${esc(nameOf(id))}</button>`).join('')}
             <span class="cx-note">${r.valid}/${r.total} lokasi${r.leaders.length > 1 ? ' · seri' : ''}</span></span>`
          : `<span class="cx-tile-val">—</span><span class="cx-note">tidak ada data dari ${r.total} lokasi</span>`}
      </li>`;
    }).join('');

    // Temuan utama: kalimat selisih pertama yang sah; sisanya ke daftar.
    const stories = STORY_METRICS.map(mt => {
      const ins = describe(rank(hours, places, v, mt, 'desc'), places, zone);
      return { mt, gap: ins.length > 1, i: ins.at(-1) };
    });
    const main = stories.find(x => x.gap) ?? stories[0];
    lead.setAttribute('aria-live', view.playing ? 'off' : 'polite');
    $('.cx-lead-when', insightsRoot).textContent = `Temuan utama · pukul ${when} · di antara lokasi terpantau`;
    leadBtn.dataset.metric = main.mt;
    leadBtn.dataset.places = main.i.placeIds.join(',');
    leadBtn.innerHTML = `<span class="cx-lead-text">${emphasize(headline(main.i.text))}</span><span class="cx-lead-cta">Lihat grafik pendukung</span>`;
    storyList.innerHTML = stories.filter(x => x !== main).map(x => `
      <li><button type="button" class="cx-story-btn" data-metric="${x.mt}" data-places="${esc(x.i.placeIds.join(','))}">${emphasize(x.i.text)}</button></li>`).join('');
  }

  function showSupport(mt, ids) {
    if (metric !== mt) {
      setMetric(mt);
      render(true);
    }
    const ch = charts.bar;
    if (!visible() || !ch) return; // halaman tersembunyi: cukup simpan variabel, sorotan tidak berarti
    const f = fig('bar');
    f.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    f.focus({ preventScroll: true });
    const els = ids.map(id => ({ datasetIndex: 0, index: barIds.indexOf(id) })).filter(x => x.index >= 0);
    ch.setActiveElements(els);
    ch.tooltip.setActiveElements(els.slice(0, 1), { x: 0, y: 0 });
    ch.update();
  }

  // Saat halaman tampil lagi: render yang tertunda, lalu gambar ulang pada frame berikutnya
  // karena kanvas yang baru keluar dari display:none bisa belum ditampilkan browser.
  const reveal = () => {
    if (!visible()) return;
    if (pending) render();
    requestAnimationFrame(() => Object.values(charts).forEach(c => c.render()));
  };
  new ResizeObserver(reveal).observe(chartsRoot);
  globalThis.addEventListener('langit:page', e => {
    if (e.detail?.page === 'bandingkan') requestAnimationFrame(reveal);
  });

  return function update({ hours: h = [], places: p = [], view: nextView }) {
    const placesChanged = p !== places;
    const hoursChanged = h !== hours;
    hours = h;
    places = p;
    view = nextView;
    if (placesChanged) buildChecks();
    if (hoursChanged) syncMetrics();
    selectedIds = nextSelection(selectedIds, view.placeId, places.map(x => x.id));
    render(hoursChanged);
  };
}
