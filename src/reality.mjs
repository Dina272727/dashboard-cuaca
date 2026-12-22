// F5 Weather Reality Check (UI). Membaca berkas lokal data/verification.json hasil
// scripts/prepare-verification.mjs; browser pengguna tidak pernah menghubungi server observasi.
import {
  REASONS, MIN_PAIRS, MIN_UTC_DATES, TOLERANCE_C,
  unpack, metrics, isSufficient, inPeriod, hourMatrix, coverage, compareStations,
} from './verification.mjs';

const H = 3600e3;
const DAY = 24 * H;
const MIN_CELL = 5; // sel matriks dengan sampel lebih sedikit diberi warna abu-abu
const INK = '#0f1c2a';
const FORECAST = '#a86a00'; // kuning matahari yang digelapkan agar garis tetap kontras di atas putih
const LINE = '#d4dce2';
const ZONE_ABBR = { 'Asia/Jakarta': 'WIB', 'Asia/Makassar': 'WITA', 'Asia/Jayapura': 'WIT' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v, d = 1) => (v == null ? '–' : new Intl.NumberFormat('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d }).format(v));
const signed = (v, d = 1) => {
  if (v == null) return '–';
  const r = Math.round(v * 10 ** d) / 10 ** d; // tanda mengikuti angka yang ditampilkan, tanpa "−0,0"
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${fmt(Math.abs(r), d)}`;
};
const fmtTime = (ms, zone, opts = {}) => new Intl.DateTimeFormat('id-ID', {
  timeZone: zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...opts,
}).format(ms);
const fmtDate = (ms, zone = 'UTC') => new Intl.DateTimeFormat('id-ID', { timeZone: zone, day: 'numeric', month: 'short', year: 'numeric' }).format(ms);
const utcDates = (pairs) => new Set(pairs.map((p) => new Date(p.validUtc).toISOString().slice(0, 10))).size;
const hh = (h) => `${String(h).padStart(2, '0')}.00`;
const lean = (bias, d = 1) => (Math.abs(bias) < 0.05 ? 'tidak condong ke arah mana pun'
  : `${fmt(Math.abs(bias), d)} °C terlalu ${bias < 0 ? 'dingin' : 'panas'}`);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// Warna sel bias: biru = prakiraan terlalu dingin, merah = terlalu panas. Nada dibatasi agar teks tinta tetap terbaca.
function biasColor(b) {
  const a = Math.min(Math.abs(b) / 3, 1) * 0.55;
  return b < 0 ? `rgba(47, 109, 181, ${a})` : `rgba(192, 57, 43, ${a})`;
}

/**
 * Ringkasan gabungan untuk pasangan dalam satu periode: metrik semua pasangan, peringkat stasiun pada jam UTC
 * yang sama (compareStations) dan jam lokal dengan MAE terbesar. Jam lokal memakai zona tiap stasiun;
 * sel dengan kurang dari MIN_CELL pasangan tidak diikutkan.
 */
export function overview(pairs, stations) {
  const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, n: 0, absSum: 0, sum: 0 }));
  for (const s of stations) {
    hourMatrix(pairs.filter((p) => p.stationId === s.id), s.zone).forEach((c) => {
      if (!c.n) return;
      hours[c.hour].n += c.n;
      hours[c.hour].absSum += c.mae * c.n;
      hours[c.hour].sum += c.bias * c.n;
    });
  }
  const profile = hours.filter((h) => h.n >= MIN_CELL).map((h) => ({ hour: h.hour, n: h.n, mae: h.absSum / h.n, bias: h.sum / h.n }));
  return {
    all: metrics(pairs),
    stations: new Set(pairs.map((p) => p.stationId)).size,
    ranking: compareStations(pairs, stations.map((s) => s.id)),
    profile,
    worstHour: profile.reduce((w, h) => (!w || h.mae > w.mae ? h : w), null),
    bestHour: profile.reduce((b, h) => (!b || h.mae < b.mae ? h : b), null),
  };
}

const NUM_WORDS = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh'];
/** Judul halaman sesuai cakupan nyata: hanya suhu, hanya di bandara dengan pasangan sah. */
export const heroTitle = (n) => `Seberapa akurat prakiraan suhu di ${n ? `${NUM_WORDS[n] ?? n} ` : ''}bandara?`;
export const PRECISION_NOTE = 'Suhu METAR dicatat dalam bilangan bulat. Pembulatan ke derajat terdekat dapat menggeser angka hingga ±0,5 °C.';

/** Kalimat ringkasan untuk pengguna awam. */
export function summaryText(o, { city = (id) => id, days } = {}) {
  if (!o.all) return 'Belum ada pasangan prakiraan dan pengamatan yang sah untuk periode ini.';
  const parts = [
    `${days ? `Dalam ${days} hari arsip, p` : 'P'}rakiraan suhu yang dibuat sehari sebelumnya rata-rata meleset ${fmt(o.all.mae, 1)} °C dari suhu yang tercatat di ${o.stations} bandara.`,
    Math.abs(o.all.bias) < 0.05
      ? 'Secara keseluruhan prakiraan tidak condong terlalu panas atau terlalu dingin.'
      : `Secara keseluruhan prakiraan cenderung terlalu ${o.all.bias < 0 ? 'dingin' : 'panas'} (rata-rata ${fmt(Math.abs(o.all.bias))} °C).`,
  ];
  // Jam terburuk dipilih menurut MAE; arahnya dibaca dari bias jam itu sendiri, bukan bias seluruh periode.
  if (o.worstHour) {
    parts.push(`Selisih terbesar sekitar pukul ${hh(o.worstHour.hour)} waktu setempat (rata-rata ${fmt(o.worstHour.mae)} °C); pada jam itu prakiraan rata-rata ${lean(o.worstHour.bias)}.`);
  }
  const r = o.ranking;
  if (r.length >= 2) {
    parts.push(`Pada ${r[0].n} jam yang sama, ${city(r[0].id)} paling dekat dengan kenyataan (${fmt(r[0].mae, 2)} °C), sedangkan ${city(r.at(-1).id)} paling jauh (${fmt(r.at(-1).mae, 2)} °C).`);
  }
  return parts.join(' ');
}

export async function initReality(root) {
  root.classList.add('rc');
  if (!document.querySelector('link[data-rc-css]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL('./verif.css', import.meta.url).href;
    link.dataset.rcCss = '';
    document.head.append(link);
  }
  const h1 = (n) => `<h1 class="rc-h1">${esc(heroTitle(n))}</h1>`;
  const title = h1();
  root.innerHTML = `<header class="rc-hero">${title}<p class="rc-lede">Memuat evaluasi prakiraan…</p></header>`;

  let data;
  try {
    const res = await fetch(new URL('../data/verification.json', import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    root.innerHTML = `<header class="rc-hero">${title}<p class="rc-warn">Berkas evaluasi tidak dapat dimuat (${esc(err.message)}). Klaim akurasi tidak ditampilkan.</p></header>`;
    return;
  }

  const { pairs: allPairs, rejected: allRejected } = unpack(data);
  const stations = data.stations;
  const usable = stations.filter((s) => s.hourly);
  const missing = stations.filter((s) => !s.hourly);
  if (!usable.length) {
    root.innerHTML = `<header class="rc-hero">${title}<p class="rc-warn">Tidak ada stasiun dengan pasangan sah. Klaim akurasi tidak ditampilkan.</p></header>`;
    return;
  }
  const fileDays = Math.round((data.period.toUtc - data.period.fromUtc) / DAY);
  const periods = [...new Set([7, fileDays])].filter((d) => d <= fileDays);
  const fc = data.sources.find((s) => s.id === data.provider) ?? data.sources[0];
  const ob = data.sources.find((s) => s.id !== data.provider) ?? data.sources[1];
  const state = { stationId: usable[0].id, days: periods[0] };
  const dists = usable.map((s) => s.gridDistKm);
  const distRange = `${fmt(Math.min(...dists))}–${fmt(Math.max(...dists))}`;
  const hasChart = typeof window.Chart === 'function';
  const stationById = (id) => stations.find((s) => s.id === id);
  const cityOf = (id) => stationById(id).city.split(' (')[0];
  const zoneLabel = (zone) => ZONE_ABBR[zone] ?? zone;
  let chart = null;

  root.innerHTML = `
  <header class="rc-hero">
    <div class="rc-hero-text">
      <p class="rc-eyebrow">Evaluasi prakiraan · arsip historis</p>
      ${h1(usable.length)}
      <p class="rc-lede" data-rc="summary"></p>
      <div class="rc-hero-actions">
        <div class="rc-seg" role="group" aria-label="Periode evaluasi">
          ${periods.map((d) => `<button type="button" data-rc-days="${d}">${d} hari</button>`).join('')}
        </div>
        <button type="button" class="rc-cta" data-rc-go="compare">Bandingkan bandara <span aria-hidden="true">↓</span></button>
        <button type="button" class="rc-link" data-rc-go="method">Cara kami menghitung</button>
      </div>
    </div>
    <div class="rc-score" data-rc="score"></div>
  </header>

  <section class="panel rc-block" data-rc="compare" aria-labelledby="rc-compare-h">
    <div class="rc-block-head">
      <h2 id="rc-compare-h">Bandara mana yang prakiraannya paling tepat?</h2>
      <p class="rc-note" data-rc="common"></p>
    </div>
    <div class="rc-comparison">
      <div data-rc="map" role="region" aria-label="Peta galat suhu di stasiun bandara"></div>
      <ol class="rc-ranking" data-rc="ranking" aria-label="Peringkat bandara menurut MAE pada jam bersama"></ol>
    </div>
  </section>

  <section class="panel rc-block" data-rc="detail" aria-labelledby="rc-detail-h">
    <div class="rc-block-head rc-detail-head">
      <div>
        <h2 id="rc-detail-h" data-rc="detail-title"></h2>
        <p class="rc-note" data-rc="period"></p>
      </div>
      <label class="rc-station">Bandara
        <select data-rc="station">
          ${usable.map((s) => `<option value="${esc(s.id)}">${esc(s.city)} · ${esc(s.id)}</option>`).join('')}
          ${missing.map((s) => `<option disabled>${esc(s.city)} · ${esc(s.id)} (tanpa laporan)</option>`).join('')}
        </select>
      </label>
    </div>
    <div data-rc="limited"></div>
    <div class="rc-cards" data-rc="cards"></div>
    <figure class="rc-figure" data-rc="figure">
      <figcaption>Garis kuning: prakiraan yang dibuat 24 jam sebelumnya. Garis tinta: suhu yang tercatat. Celah berarti jam itu tidak bisa dipasangkan. Sentuh atau klik grafik untuk melihat sumber angkanya.</figcaption>
      <div class="rc-chart">${hasChart ? '<canvas data-rc="canvas"></canvas>' : '<p class="rc-warn">Chart.js tidak termuat; angka tetap tersedia di tabel.</p>'}</div>
      <div class="rc-trace" data-rc="trace" aria-live="polite"></div>
      <details class="rc-more" data-rc="tablebox"><summary>Tabel semua pasangan jam ini</summary><div class="rc-scroll" data-rc="table"></div></details>
    </figure>
  </section>

  <section class="panel rc-block" aria-labelledby="rc-hour-h">
    <div class="rc-block-head">
      <h2 id="rc-hour-h">Kapan prakiraan paling meleset?</h2>
      <p class="rc-note" data-rc="hour-note"></p>
    </div>
    <div class="rc-legend" aria-hidden="true"><span class="rc-cold">Terlalu dingin</span><span class="rc-ok">Tepat</span><span class="rc-warm">Terlalu panas</span><span class="rc-na-key">Kurang dari ${MIN_CELL} pasangan</span></div>
    <div class="rc-scroll" data-rc="matrix"></div>
  </section>

  <section class="rc-block rc-appendix" data-rc="method" aria-label="Rincian data dan metode">
    <details class="rc-more">
      <summary>Cakupan data per bandara</summary>
      <p class="rc-note">Tabel ini memakai semua jam valid di tiap bandara. Jumlah sampel dan MAE bisa berbeda dari perbandingan pada jam bersama di atas.</p>
      <div class="rc-scroll" data-rc="stations"></div>
    </details>
    <details class="rc-more" data-rc="method-box">
      <summary>Sumber &amp; metode</summary>
      <ul class="rc-method">
        <li><strong>Prakiraan:</strong> <a href="${esc(fc.url)}" target="_blank" rel="noopener">${esc(fc.name)}</a>. Arsip prakiraan model, nilai yang diprakirakan 24 jam sebelum waktu berlaku menurut definisi produk; jam inisialisasi model persisnya tidak tersedia. Diambil di koordinat stasiun, nilai dari sel grid model yang dipilih API (jarak ${distRange} km dari stasiun). Lisensi ${esc(fc.licence)}.</li>
        <li><strong>Pengamatan:</strong> <a href="${esc(ob.url)}" target="_blank" rel="noopener">${esc(ob.name)}</a>. Suhu METAR dilaporkan dalam bilangan bulat °C, sehingga ada ketidakpastian pembulatan ±0,5 °C. ${esc(ob.licence)}.</li>
        <li><strong>Pencocokan:</strong> stasiun dan jam UTC harus sama persis (hanya laporan pukul HH.00), tanpa interpolasi. Nilai kosong, horizon lain, edisi yang tidak terbukti terbit sebelum target dan laporan ganda bersuhu berbeda dibuang beserta alasannya.</li>
        <li><strong>Ukuran:</strong> MAE = rata-rata besar selisih suhu. Bias = rata-rata selisih bertanda; positif berarti prakiraan cenderung terlalu panas, negatif terlalu dingin. RMSE memberi bobot lebih pada selisih besar. Toleransi ±${fmt(TOLERANCE_C, 0)} °C. Angka utama di atas menggabungkan semua pasangan sah dari semua bandara dalam periode terpilih.</li>
        <li><strong>Perbandingan bandara:</strong> hanya memakai jam UTC yang dimiliki semua bandara, sehingga setiap bandara dinilai pada jam yang sama.</li>
        <li><strong>Batas klaim:</strong> ringkasan hanya tampil bila ada minimal ${MIN_PAIRS} pasangan dari ${MIN_UTC_DATES} tanggal UTC. Ambang ini untuk demo, bukan klaim keterwakilan statistik. Evaluasi berlaku untuk titik bandara, tidak otomatis untuk kampus, kota atau rute. ${missing.map((s) => `${esc(s.city)} (${esc(s.id)}) tidak mengirim laporan pada periode ini dan tidak diganti stasiun lain.`).join(' ')}</li>
      </ul>
    </details>
  </section>`;

  const $ = (k) => root.querySelector(`[data-rc="${k}"]`);
  const period = () => ({ fromUtc: data.period.toUtc - state.days * DAY, toUtc: data.period.toUtc });
  const goTo = (el) => el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });

  function renderTrace(st, p) {
    if (!p) { $('trace').innerHTML = '<p class="rc-note">Jam ini tidak punya pasangan sah, jadi tidak ada sumber untuk ditelusuri.</p>'; return; }
    const z = st.zone;
    const diff = p.forecastC - p.observedC;
    const req = st.metarRequests.find((u) => {
      const m = /date=(\d{8})_(\d{4})&hours=(\d+)/.exec(u);
      if (!m) return false;
      const end = Date.parse(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T${m[2].slice(0, 2)}:${m[2].slice(2)}:00Z`);
      return p.obsUtc <= end && p.obsUtc >= end - Number(m[3]) * H;
    });
    $('trace').innerHTML = `
      <p class="rc-trace-head"><span>Jejak titik</span> <strong>${esc(fmtTime(p.validUtc, z, { weekday: 'short' }))} ${esc(zoneLabel(z))}</strong> · ${esc(new Date(p.validUtc).toISOString().slice(0, 16).replace('T', ' '))} UTC · prakiraan ${esc(lean(diff))}</p>
      <dl>
        <div><dt>Prakiraan ${fmt(p.forecastC)} °C</dt>
        <dd>Open-Meteo Previous Runs, horizon 24 jam menurut definisi produk, model best_match. Sel grid ${fmt(st.gridLat, 4)}, ${fmt(st.gridLon, 4)} (${fmt(st.gridDistKm)} km dari stasiun).</dd></div>
        <div><dt>Tercatat ${fmt(p.observedC, 0)} °C</dt>
        <dd>METAR ${esc(st.id)} ${esc(st.name)}, waktu observasi ${esc(new Date(p.obsUtc).toISOString().slice(11, 16))} UTC. ${req ? `Kueri asal (diambil saat pengolahan): <code>${esc(req)}</code>` : ''}</dd></div>
      </dl>`;
  }

  function renderChart(st, rows) {
    if (!hasChart) return;
    const labels = rows.map((r) => fmtTime(r.validUtc, st.zone));
    const datasets = [
      { label: 'Prakiraan (24 jam sebelumnya)', data: rows.map((r) => r.p?.forecastC ?? null), borderColor: FORECAST, backgroundColor: FORECAST, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, spanGaps: false, tension: 0.2 },
      { label: `Tercatat di ${st.id}`, data: rows.map((r) => r.p?.observedC ?? null), borderColor: INK, backgroundColor: INK, borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 5, spanGaps: false },
    ];
    if (chart) {
      chart.data.labels = labels;
      chart.data.datasets = datasets;
      chart.$rcRows = rows;
      chart.update(reducedMotion() ? 'none' : undefined);
      return;
    }
    chart = new window.Chart($('canvas'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: reducedMotion() ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            ticks: {
              maxTicksLimit: 7, maxRotation: 0, autoSkipPadding: 16, color: INK,
              callback(v) { return this.getLabelForValue(v).split(',')[0]; }, // sumbu: tanggal saja, jam di tooltip
            },
            grid: { display: false },
          },
          y: { title: { display: true, text: 'Suhu °C', color: INK }, ticks: { color: INK }, grid: { color: LINE } },
        },
        plugins: {
          legend: { position: 'top', align: 'start', labels: { color: INK, boxWidth: 18, boxHeight: 2 } },
          tooltip: {
            backgroundColor: INK,
            padding: 10,
            callbacks: {
              title: (items) => `${items[0].label} ${zoneLabel(stationById(state.stationId).zone)}`,
              label: (c) => ` ${c.dataset.label}: ${c.parsed.y == null ? 'tidak ada' : `${fmt(c.parsed.y, c.datasetIndex ? 0 : 1)} °C`}`,
              footer: (items) => {
                const r = chart.$rcRows[items[0].dataIndex];
                if (!r.p) return `Tidak dipasangkan: ${REASONS[r.reason] ?? 'di luar data'}`;
                return [`Prakiraan ${lean(r.p.forecastC - r.p.observedC)}`, 'Klik untuk melihat sumbernya'];
              },
            },
          },
        },
        onClick: (evt) => {
          const el = chart.getElementsAtEventForMode(evt, 'index', { intersect: false }, true)[0];
          if (el) renderTrace(stationById(state.stationId), chart.$rcRows[el.index].p);
        },
      },
    });
    chart.$rcRows = rows;
  }

  function renderTable(st, pairs) {
    const box = $('tablebox');
    const draw = () => {
      $('table').innerHTML = `<table><caption class="rc-sr">Pasangan ${esc(st.id)}</caption>
        <thead><tr><th scope="col">Waktu ${esc(zoneLabel(st.zone))}</th><th scope="col">Prakiraan °C</th><th scope="col">Tercatat °C</th><th scope="col">Selisih °C</th></tr></thead>
        <tbody>${pairs.map((p) => `<tr><td>${esc(fmtTime(p.validUtc, st.zone))}</td><td>${fmt(p.forecastC)}</td><td>${fmt(p.observedC, 0)}</td><td>${signed(p.forecastC - p.observedC)}</td></tr>`).join('')}</tbody></table>`;
    };
    $('table').innerHTML = '';
    box.ontoggle = () => { if (box.open) draw(); };
    if (box.open) draw();
  }

  function renderMatrix(per, o) {
    const head = Array.from({ length: 24 }, (_, h) => `<th scope="col">${String(h).padStart(2, '0')}</th>`).join('');
    const rowsHtml = usable.map((s) => {
      const m = hourMatrix(inPeriod(allPairs.filter((p) => p.stationId === s.id), per), s.zone);
      const cells = m.map((c) => (c.n < MIN_CELL
        ? `<td class="rc-na" title="${hh(c.hour)} ${zoneLabel(s.zone)} · ${c.n} pasangan, terlalu sedikit untuk dirata-rata">${c.n ? '·' : ''}</td>`
        : `<td style="background:${biasColor(c.bias)}" title="${esc(cityOf(s.id))} ${hh(c.hour)} ${zoneLabel(s.zone)} · prakiraan rata-rata ${lean(c.bias)} · MAE ${fmt(c.mae)} °C · ${c.n} pasangan">${signed(c.bias)}</td>`)).join('');
      return `<tr${s.id === state.stationId ? ' aria-current="true"' : ''}><th scope="row">${esc(cityOf(s.id))} <span>${esc(s.id)} · ${esc(zoneLabel(s.zone))}</span></th>${cells}</tr>`;
    }).join('');
    $('matrix').innerHTML = `<table class="rc-matrix"><caption class="rc-sr">Rata-rata selisih prakiraan − pengamatan (°C) per jam lokal</caption><thead><tr><th scope="col">Jam lokal</th>${head}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
    $('hour-note').innerHTML = o.worstHour
      ? `Gabungan semua bandara: selisih terbesar sekitar pukul <strong>${hh(o.worstHour.hour)}</strong> waktu setempat (rata-rata ${fmt(o.worstHour.mae)} °C), terkecil sekitar <strong>${hh(o.bestHour.hour)}</strong> (${fmt(o.bestHour.mae)} °C). Tiap sel menunjukkan rata-rata selisih bertanda; arahkan atau sentuh sel untuk jumlah pasangannya.`
      : 'Belum cukup pasangan untuk membandingkan jam.';
  }

  // Peta stasiun. Leaflet perlu diukur ulang saat halaman Evaluasi kembali terlihat.
  const L = window.L;
  const mapped = stations.filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  let stationMap;
  let mapSize = '';
  const pins = new Map();
  function fitMap() {
    const el = $('map');
    if (!stationMap) return;
    if (!el.clientWidth || !el.clientHeight) { mapSize = ''; return; } // tersembunyi: ukur ulang saat terlihat lagi
    const size = `${el.clientWidth}x${el.clientHeight}`;
    if (size === mapSize) return; // ukuran sama: jangan ubah tampilan, cegah loop ResizeObserver
    mapSize = size;
    stationMap.invalidateSize({ pan: false });
    stationMap.fitBounds(mapped.map((s) => [s.lat, s.lon]), { padding: [38, 42], maxZoom: 9, animate: false });
  }
  function selectStation(id) {
    $('station').value = id;
    state.stationId = id;
    render();
    goTo($('detail'));
  }
  function mountMap() {
    if (!L || !mapped.length) { $('map').hidden = true; return; }
    stationMap = L.map($('map'), { scrollWheelZoom: false, zoomSnap: 0.1, zoomAnimation: !reducedMotion() });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(stationMap);
    stationMap.fitBounds(mapped.map((s) => [s.lat, s.lon]), { padding: [38, 42], maxZoom: 9, animate: false });
    new ResizeObserver(fitMap).observe($('map'));
    for (const s of mapped) {
      const pin = L.marker([s.lat, s.lon], { title: s.city, keyboard: !!s.hourly, icon: L.divIcon({ className: 'rc-pin', iconSize: [28, 28] }) })
        .addTo(stationMap)
        .bindTooltip('', { direction: 'top', offset: [0, -16], className: 'rc-tip' })
        .on('click', () => { if (s.hourly) selectStation(s.id); });
      pins.set(s.id, pin);
    }
  }

  function renderComparison(rows) {
    const common = rows[0]?.n;
    $('common').textContent = rows.length
      ? `Setiap bandara dinilai pada ${common} jam UTC yang sama, jadi perbandingannya setara. Angka pada peta adalah peringkat; 1 berarti selisih rata-rata terkecil. Pilih bandara untuk melihat grafiknya.`
      : 'Jam bersama belum cukup untuk membandingkan bandara secara setara.';
    const max = Math.max(...rows.map((r) => r.mae), 0.01);
    $('ranking').replaceChildren(...rows.map((row) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(row.id === state.stationId));
      b.setAttribute('aria-label', `Peringkat ${row.rank}, ${cityOf(row.id)} ${row.id}, rata-rata selisih ${fmt(row.mae, 2)} °C, prakiraan ${lean(row.bias)}. Lihat grafik.`);
      b.innerHTML = `<b>${row.rank}</b><span class="rc-rank-name">${esc(cityOf(row.id))} <small>${esc(row.id)} · ${esc(lean(row.bias))}</small></span><strong>${fmt(row.mae, 2)} °C</strong><i class="rc-bar" style="--w:${(row.mae / max) * 100}%" aria-hidden="true"></i>`;
      b.onclick = () => selectStation(row.id);
      li.append(b);
      return li;
    }));
    for (const [id, pin] of pins) {
      const row = rows.find((r) => r.id === id);
      const el = pin.getElement();
      el.classList.toggle('rc-active', state.stationId === id);
      el.classList.toggle('rc-missing', !row);
      el.textContent = row?.rank ?? '–';
      el.setAttribute('aria-label', `${stationById(id).city}${row ? `, peringkat ${row.rank}, MAE ${fmt(row.mae, 2)} °C` : ', data terbatas'}`);
      pin.setTooltipContent(row
        ? `<strong>${esc(cityOf(id))} · ${esc(id)}</strong><br>Peringkat ${row.rank} · rata-rata selisih ${fmt(row.mae, 2)} °C<br>Prakiraan ${esc(lean(row.bias))} · ${row.n} jam bersama`
        : `<strong>${esc(cityOf(id))} · ${esc(id)}</strong><br>${stationById(id).hourly ? 'Data terbatas untuk perbandingan setara' : 'Tidak ada laporan METAR'}`);
    }
  }

  function renderStations(per) {
    const rows = [...usable].sort((a, b) => a.lon - b.lon).map((s) => {
      const ps = inPeriod(allPairs.filter((p) => p.stationId === s.id), per);
      const cov = coverage(s.id, allPairs, allRejected, per);
      const ok = isSufficient(ps);
      const m = ok ? metrics(ps) : null;
      const lost = Object.entries(cov.lost).map(([k, n]) => `${n} ${REASONS[k] ?? k}`).join('; ') || '–';
      const cur = s.id === state.stationId ? ' aria-current="true"' : '';
      return `<tr${cur}><th scope="row">${esc(s.city)}<span>${esc(s.id)} · grid ${fmt(s.gridDistKm)} km</span></th>
        <td>${cov.targets}</td><td>${cov.pairs}</td><td class="rc-lost">${esc(lost)}${cov.unaccounted ? `; ${cov.unaccounted} tanpa data` : ''}</td>
        <td>${ok ? fmt(m.mae, 2) : 'data terbatas'}</td><td>${ok ? signed(m.bias, 2) : '–'}</td></tr>`;
    }).join('');
    const none = missing.map((s) => `<tr><th scope="row">${esc(s.city)}<span>${esc(s.id)}</span></th><td colspan="5">Tidak ada laporan METAR pada periode ini; tidak diganti stasiun lain.</td></tr>`).join('');
    $('stations').innerHTML = `<table><caption class="rc-sr">Cakupan per stasiun</caption>
      <thead><tr><th scope="col">Stasiun</th><th scope="col">Target jam</th><th scope="col">Pasangan unik</th><th scope="col">Alasan kehilangan</th><th scope="col">MAE °C</th><th scope="col">Bias °C</th></tr></thead>
      <tbody>${rows}${none}</tbody></table>`;
  }

  function renderHero(per, o) {
    const span = `${fmtDate(per.fromUtc)} – ${fmtDate(per.toUtc - DAY)}`;
    $('summary').textContent = summaryText(o, { city: cityOf, days: state.days });
    $('score').innerHTML = o.all ? `
      <p class="rc-score-label">Rata-rata prakiraan meleset</p>
      <p class="rc-big"><span>${fmt(o.all.mae, 1)}</span><small>°C</small></p>
      <p class="rc-score-sub">dari suhu yang tercatat · ${esc(span)}</p>
      ${o.worstHour ? `<figure class="rc-profile">
        <figcaption>Rata-rata selisih menurut jam setempat</figcaption>
        <div class="rc-bars" role="img" aria-label="Selisih terbesar sekitar pukul ${hh(o.worstHour.hour)}, terkecil sekitar pukul ${hh(o.bestHour.hour)} waktu setempat.">
          ${Array.from({ length: 24 }, (_, h) => {
            const c = o.profile.find((x) => x.hour === h);
            return c ? `<i style="--h:${(c.mae / o.worstHour.mae) * 100}%"${h === o.worstHour.hour ? ' class="rc-peak"' : ''} title="${hh(h)} · rata-rata selisih ${fmt(c.mae)} °C · ${c.n} pasangan"></i>` : '<i class="rc-gap"></i>';
          }).join('')}
        </div>
        <div class="rc-bars-axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
      </figure>` : ''}
      <dl class="rc-facts">
        <div><dt>${fmt(o.all.withinPct, 0)}%</dt><dd>jam tepat dalam ±${fmt(TOLERANCE_C, 0)} °C<sup aria-hidden="true">*</sup></dd></div>
        <div><dt>${signed(o.all.bias)} °C</dt><dd>${o.all.bias < 0 ? 'cenderung terlalu dingin' : o.all.bias > 0 ? 'cenderung terlalu panas' : 'tidak condong'}</dd></div>
        <div><dt>${new Intl.NumberFormat('id-ID').format(o.all.n)}</dt><dd>jam dicocokkan di ${o.stations} bandara</dd></div>
      </dl>
      <p class="rc-score-note"><span aria-hidden="true">* </span>${PRECISION_NOTE} Pengamatan di sekitar batas ±${fmt(TOLERANCE_C, 0)} °C bisa jatuh ke dalam atau ke luar toleransi karena pembulatan.</p>
      <p class="rc-score-foot">Data historis, diolah ${esc(fmtTime(data.fetchedUtc, 'Asia/Jakarta', { year: 'numeric' }))} WIB.</p>`
      : '<p class="rc-warn">Belum ada pasangan sah pada periode ini.</p>';
  }

  function render() {
    const st = stationById(state.stationId);
    const per = period();
    const periodPairs = inPeriod(allPairs, per);
    const o = overview(periodPairs, usable);
    const pairs = periodPairs.filter((p) => p.stationId === st.id);
    const cov = coverage(st.id, allPairs, allRejected, per);
    const ok = isSufficient(pairs);
    const m = ok ? metrics(pairs) : null;

    root.querySelectorAll('[data-rc-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rcDays) === state.days)));
    renderHero(per, o);
    $('detail-title').textContent = `Prakiraan vs suhu tercatat di ${cityOf(st.id)}`;
    $('period').textContent = `${st.name} · ${fmtDate(per.fromUtc)} – ${fmtDate(per.toUtc - DAY)} (hari UTC penuh) · ${cov.pairs} dari ${cov.targets} jam bisa dipasangkan · ${utcDates(pairs)} tanggal UTC.`;
    $('limited').innerHTML = ok ? '' : `<p class="rc-warn">Data terbatas: ${pairs.length} pasangan dari ${utcDates(pairs)} tanggal UTC. Ringkasan akurasi butuh minimal ${MIN_PAIRS} pasangan dari ${MIN_UTC_DATES} tanggal, jadi hanya cakupan yang ditampilkan.</p>`;
    $('cards').innerHTML = ok ? `
      <div class="rc-card"><span>Rata-rata selisih (MAE)</span><strong>${fmt(m.mae, 2)} °C</strong><small>besar selisih tanpa melihat arah</small></div>
      <div class="rc-card"><span>Kecenderungan (bias)</span><strong>${signed(m.bias, 2)} °C</strong><small>${m.bias < 0 ? 'prakiraan cenderung terlalu dingin' : m.bias > 0 ? 'prakiraan cenderung terlalu panas' : 'tanpa kecenderungan'}</small></div>
      <div class="rc-card"><span>RMSE</span><strong>${fmt(m.rmse, 2)} °C</strong><small>lebih peka pada selisih besar</small></div>
      <div class="rc-card"><span>Tepat dalam ±${fmt(TOLERANCE_C, 0)} °C</span><strong>${fmt(m.withinPct, 0)}%</strong><small>dari ${m.n} pasangan · METAR dibulatkan hingga ±0,5 °C</small></div>` : '';
    $('figure').hidden = !ok;

    if (ok) {
      const byTime = new Map(pairs.map((p) => [p.validUtc, p]));
      const rej = new Map(allRejected.filter((r) => r.stationId === st.id).map((r) => [r.validUtc, r.reason]));
      const rows = [];
      for (let t = per.fromUtc; t < per.toUtc; t += H) rows.push({ validUtc: t, p: byTime.get(t), reason: rej.get(t) });
      renderChart(st, rows);
      if (chart) {
        chart.canvas.setAttribute('role', 'img');
        chart.canvas.setAttribute('aria-label', `Grafik garis suhu prakiraan dan suhu tercatat di ${cityOf(st.id)} (${st.id}), ${pairs.length} pasangan, rata-rata selisih ${fmt(m.mae, 2)} °C, bias ${signed(m.bias, 2)} °C.`);
      }
      renderTrace(st, pairs.at(-1));
      renderTable(st, pairs);
    }
    renderMatrix(per, o);
    renderComparison(o.ranking);
    renderStations(per);
  }

  // Navigasi halaman oleh lead. Event awal bisa terjadi sebelum modul dimuat, jadi ukuran juga dipantau ResizeObserver.
  const relayout = () => requestAnimationFrame(() => {
    fitMap();
    if (chart && chart.canvas.clientWidth) chart.resize();
  });
  window.addEventListener('langit:page', (e) => { if (e.detail?.page === 'evaluasi') relayout(); });

  $('station').addEventListener('change', (e) => { state.stationId = e.target.value; render(); });
  root.querySelectorAll('[data-rc-days]').forEach((b) => b.addEventListener('click', () => { state.days = Number(b.dataset.rcDays); render(); }));
  root.querySelector('[data-rc-go="compare"]').addEventListener('click', () => goTo($('compare')));
  root.querySelector('[data-rc-go="method"]').addEventListener('click', () => {
    $('method-box').open = true;
    goTo($('method-box'));
  });
  mountMap();
  render();
  relayout();
}
