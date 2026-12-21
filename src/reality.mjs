// F5 Weather Reality Check (UI). Membaca berkas lokal data/verification.json hasil
// scripts/prepare-verification.mjs; browser pengguna tidak pernah menghubungi server observasi.
import {
  REASONS, MIN_PAIRS, MIN_UTC_DATES, TOLERANCE_C,
  unpack, metrics, isSufficient, inPeriod, hourMatrix, coverage, compareStations,
} from './verification.mjs';

const H = 3600e3;
const DAY = 24 * H;
const MIN_CELL = 5; // sel matriks dengan sampel lebih sedikit diberi warna abu-abu
const NAVY = '#0f1c2a';
const TEAL = '#007c72';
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

// Warna sel bias: biru = prakiraan terlalu dingin, merah = terlalu panas. Nada dibatasi agar teks navy tetap terbaca.
function biasColor(b) {
  const a = Math.min(Math.abs(b) / 3, 1) * 0.55;
  return b < 0 ? `rgba(47, 109, 181, ${a})` : `rgba(192, 57, 43, ${a})`;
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
  root.innerHTML = '<div class="panel"><p class="rc-note">Memuat evaluasi prakiraan…</p></div>';

  let data;
  try {
    const res = await fetch(new URL('../data/verification.json', import.meta.url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (err) {
    root.innerHTML = `<div class="panel"><h2>Seberapa akurat prakiraan suhu 24 jam?</h2>
      <p class="rc-warn">Berkas evaluasi tidak dapat dimuat (${esc(err.message)}). Klaim akurasi tidak ditampilkan.</p></div>`;
    return;
  }

  const { pairs: allPairs, rejected: allRejected } = unpack(data);
  const stations = data.stations;
  const usable = stations.filter((s) => s.hourly);
  const missing = stations.filter((s) => !s.hourly);
  const fileDays = Math.round((data.period.toUtc - data.period.fromUtc) / DAY);
  const periods = [...new Set([7, fileDays])].filter((d) => d <= fileDays);
  const fc = data.sources.find((s) => s.id === data.provider) ?? data.sources[0];
  const ob = data.sources.find((s) => s.id !== data.provider) ?? data.sources[1];
  const state = { stationId: usable[0]?.id, days: periods[0] };
  const dists = usable.map((s) => s.gridDistKm);
  const distRange = `${fmt(Math.min(...dists))}–${fmt(Math.max(...dists))}`;
  const hasChart = typeof window.Chart === 'function';
  let chart = null;

  if (!usable.length) {
    root.innerHTML = '<div class="panel"><h2>Seberapa akurat prakiraan suhu 24 jam?</h2><p class="rc-warn">Tidak ada stasiun dengan pasangan sah. Klaim akurasi tidak ditampilkan.</p></div>';
    return;
  }

  root.innerHTML = `
  <div class="panel rc-panel">
    <header class="rc-head">
      <h2>Seberapa akurat prakiraan suhu 24 jam?</h2>
      <p>Suhu yang diprakirakan <strong>24 jam sebelumnya</strong> dibandingkan dengan suhu yang benar-benar tercatat di stasiun bandara pada jam UTC yang sama persis.
      Data historis, diolah lokal pada ${esc(fmtTime(data.fetchedUtc, 'Asia/Jakarta', { year: 'numeric' }))} WIB.</p>
    </header>
    <div class="rc-controls">
      <label>Stasiun
        <select data-rc="station">
          ${usable.map((s) => `<option value="${esc(s.id)}">${esc(s.city)} · ${esc(s.id)}</option>`).join('')}
          ${missing.map((s) => `<option disabled>${esc(s.city)} · ${esc(s.id)} (tanpa laporan)</option>`).join('')}
        </select>
      </label>
      <div class="rc-seg" role="group" aria-label="Periode">
        ${periods.map((d) => `<button type="button" data-rc-days="${d}">${d} hari arsip</button>`).join('')}
      </div>
    </div>
    <p class="rc-period" data-rc="period"></p>
    <div data-rc="limited"></div>
    <div class="rc-cards" data-rc="cards"></div>
    <figure class="rc-figure" data-rc="figure">
      <figcaption>Prakiraan dan pengamatan per jam · klik titik untuk melihat jejak sumbernya</figcaption>
      <div class="rc-chart">${hasChart ? '<canvas data-rc="canvas"></canvas>' : '<p class="rc-warn">Chart.js tidak termuat; angka tetap tersedia di tabel.</p>'}</div>
      <div class="rc-trace" data-rc="trace" aria-live="polite"><p class="rc-note">Pilih satu titik pada grafik.</p></div>
      <details data-rc="tablebox"><summary>Tabel pasangan</summary><div class="rc-scroll" data-rc="table"></div></details>
    </figure>
    <section class="rc-sub">
      <h3>Galat rata-rata menurut jam lokal</h3>
      <p class="rc-note">Bias prakiraan − pengamatan (°C) per jam setempat tiap stasiun. Biru: prakiraan terlalu dingin, merah: terlalu panas. Abu-abu: kurang dari ${MIN_CELL} pasangan. Arahkan atau sentuh sel untuk jumlah sampel.</p>
      <div class="rc-scroll" data-rc="matrix"></div>
    </section>
    <section class="rc-sub">
      <h3>Di mana selisih suhu paling kecil?</h3>
      <p class="rc-note" data-rc="common"></p>
      <div class="rc-comparison">
        <div data-rc="map" role="region" aria-label="Peta galat suhu di stasiun bandara"></div>
        <div data-rc="ranking"></div>
      </div>
    </section>
    <section class="rc-sub">
      <h3>Cakupan per stasiun</h3>
      <p class="rc-note">Tabel ini memakai semua jam valid di tiap stasiun. Jumlah sampel dan MAE bisa berbeda dari perbandingan pada jam bersama.</p>
      <div class="rc-scroll" data-rc="stations"></div>
    </section>
    <section class="rc-sub rc-method">
      <h3>Sumber &amp; metode</h3>
      <ul>
        <li><strong>Prakiraan:</strong> <a href="${esc(fc.url)}" target="_blank" rel="noopener">${esc(fc.name)}</a>. Arsip prakiraan model, nilai yang diprakirakan 24 jam sebelum waktu berlaku menurut definisi produk; jam inisialisasi model persisnya tidak tersedia. Diambil di koordinat stasiun, nilai dari sel grid model yang dipilih API (jarak ${distRange} km dari stasiun). Lisensi ${esc(fc.licence)}.</li>
        <li><strong>Pengamatan:</strong> <a href="${esc(ob.url)}" target="_blank" rel="noopener">${esc(ob.name)}</a>. Suhu METAR dilaporkan dalam bilangan bulat °C, sehingga ada ketidakpastian pembulatan ±0,5 °C. ${esc(ob.licence)}.</li>
        <li><strong>Pencocokan:</strong> stasiun dan jam UTC harus sama persis (hanya laporan pukul HH.00), tanpa interpolasi. Nilai kosong, horizon lain, edisi yang tidak terbukti terbit sebelum target dan laporan ganda bersuhu berbeda dibuang beserta alasannya.</li>
        <li><strong>Ukuran:</strong> MAE = rata-rata besar selisih suhu. Bias = rata-rata selisih bertanda; positif berarti prakiraan cenderung terlalu panas, negatif terlalu dingin. RMSE memberi bobot lebih pada selisih besar. Toleransi ±${fmt(TOLERANCE_C, 0)} °C.</li>
        <li><strong>Batas klaim:</strong> ringkasan hanya tampil bila ada minimal ${MIN_PAIRS} pasangan dari ${MIN_UTC_DATES} tanggal UTC. Ambang ini untuk demo, bukan klaim keterwakilan statistik. Evaluasi berlaku untuk titik bandara, tidak otomatis untuk kampus, kota atau rute. ${missing.map((s) => `${esc(s.city)} (${esc(s.id)}) tidak mengirim laporan pada periode ini dan tidak diganti stasiun lain.`).join(' ')}</li>
      </ul>
    </section>
  </div>`;

  const $ = (k) => root.querySelector(`[data-rc="${k}"]`);
  const stationById = (id) => stations.find((s) => s.id === id);
  const period = () => ({ fromUtc: data.period.toUtc - state.days * DAY, toUtc: data.period.toUtc });
  const zoneLabel = (zone) => ZONE_ABBR[zone] ?? zone;

  function renderTrace(st, p) {
    if (!p) { $('trace').innerHTML = '<p class="rc-note">Tidak ada pasangan sah pada jam ini.</p>'; return; }
    const z = st.zone;
    const req = st.metarRequests.find((u) => {
      const m = /date=(\d{8})_(\d{4})&hours=(\d+)/.exec(u);
      if (!m) return false;
      const end = Date.parse(`${m[1].slice(0, 4)}-${m[1].slice(4, 6)}-${m[1].slice(6)}T${m[2].slice(0, 2)}:${m[2].slice(2)}:00Z`);
      return p.obsUtc <= end && p.obsUtc >= end - Number(m[3]) * H;
    });
    $('trace').innerHTML = `
      <p><strong>${esc(fmtTime(p.validUtc, z, { weekday: 'short' }))} ${esc(zoneLabel(z))}</strong> · ${esc(new Date(p.validUtc).toISOString().slice(0, 16).replace('T', ' '))} UTC · selisih <strong>${signed(p.forecastC - p.observedC)} °C</strong></p>
      <dl>
        <dt>Prakiraan ${fmt(p.forecastC)} °C</dt>
        <dd>Open-Meteo Previous Runs, horizon 24 jam menurut definisi produk, model best_match. Sel grid ${fmt(st.gridLat, 4)}, ${fmt(st.gridLon, 4)} (${fmt(st.gridDistKm)} km dari stasiun).</dd>
        <dt>Pengamatan ${fmt(p.observedC, 0)} °C</dt>
        <dd>METAR ${esc(st.id)} ${esc(st.name)}, waktu observasi ${esc(new Date(p.obsUtc).toISOString().slice(11, 16))} UTC. ${req ? `Kueri asal (diambil saat pengolahan): <code>${esc(req)}</code>` : ''}</dd>
      </dl>`;
  }

  function renderChart(st, rows) {
    if (!hasChart) return;
    const z = st.zone;
    const labels = rows.map((r) => fmtTime(r.validUtc, z));
    const datasets = [
      { label: 'Prakiraan 24 jam sebelumnya', data: rows.map((r) => r.p?.forecastC ?? null), borderColor: TEAL, backgroundColor: TEAL, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, spanGaps: false, tension: 0.2 },
      { label: `Pengamatan METAR ${st.id}`, data: rows.map((r) => r.p?.observedC ?? null), borderColor: NAVY, backgroundColor: NAVY, borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0, pointHoverRadius: 4, spanGaps: false },
    ];
    if (chart) {
      chart.data.labels = labels;
      chart.data.datasets = datasets;
      chart.update();
      return;
    }
    chart = new window.Chart($('canvas'), {
      type: 'line',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: matchMedia('(prefers-reduced-motion: reduce)').matches ? false : { duration: 400 },
        interaction: { mode: 'index', intersect: false },
        scales: {
          x: {
            ticks: {
              maxTicksLimit: 7, maxRotation: 0, autoSkipPadding: 16, color: NAVY,
              callback(v) { return this.getLabelForValue(v).split(',')[0]; }, // sumbu: tanggal saja, jam di tooltip
            },
            grid: { display: false },
          },
          y: { title: { display: true, text: '°C', color: NAVY }, ticks: { color: NAVY }, grid: { color: '#dce4e8' } },
        },
        plugins: {
          legend: { labels: { color: NAVY, boxWidth: 14 } },
          tooltip: {
            callbacks: {
              title: (items) => `${items[0].label} ${zoneLabel(stationById(state.stationId).zone)}`,
              label: (c) => `${c.dataset.label}: ${c.parsed.y == null ? 'tidak ada' : `${fmt(c.parsed.y, c.datasetIndex ? 0 : 1)} °C`}`,
              footer: (items) => {
                const r = chart.$rcRows[items[0].dataIndex];
                if (!r.p) return `Tidak dipasangkan: ${REASONS[r.reason] ?? 'di luar data'}`;
                return `Selisih ${signed(r.p.forecastC - r.p.observedC)} °C · klik untuk jejak sumber`;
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
        <thead><tr><th scope="col">Waktu ${esc(zoneLabel(st.zone))}</th><th scope="col">Prakiraan °C</th><th scope="col">METAR °C</th><th scope="col">Selisih °C</th></tr></thead>
        <tbody>${pairs.map((p) => `<tr><td>${esc(fmtTime(p.validUtc, st.zone))}</td><td>${fmt(p.forecastC)}</td><td>${fmt(p.observedC, 0)}</td><td>${signed(p.forecastC - p.observedC)}</td></tr>`).join('')}</tbody></table>`;
    };
    $('table').innerHTML = '';
    box.ontoggle = () => { if (box.open) draw(); };
    if (box.open) draw();
  }

  function renderMatrix(per) {
    const head = Array.from({ length: 24 }, (_, h) => `<th scope="col">${String(h).padStart(2, '0')}</th>`).join('');
    const rowsHtml = usable.map((s) => {
      const m = hourMatrix(inPeriod(allPairs.filter((p) => p.stationId === s.id), per), s.zone);
      const cells = m.map((c) => (c.n < MIN_CELL
        ? `<td class="rc-na" title="${c.n} pasangan, kurang data">${c.n ? '·' : ''}</td>`
        : `<td style="background:${biasColor(c.bias)}" title="${String(c.hour).padStart(2, '0')}.00 ${zoneLabel(s.zone)}: bias ${signed(c.bias)} °C, MAE ${fmt(c.mae)} °C, ${c.n} pasangan">${signed(c.bias)}</td>`)).join('');
      return `<tr><th scope="row">${esc(s.id)} <span>${esc(zoneLabel(s.zone))}</span></th>${cells}</tr>`;
    }).join('');
    $('matrix').innerHTML = `<table class="rc-matrix"><caption class="rc-sr">Bias per jam lokal</caption><thead><tr><th scope="col">Stasiun</th>${head}</tr></thead><tbody>${rowsHtml}</tbody></table>`;
  }

  const L = window.L;
  const mapped = stations.filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lon));
  let stationMap;
  const pins = new Map();
  function selectStation(id) {
    $('station').value = id;
    state.stationId = id;
    render();
    $('station').focus({ preventScroll: true });
    $('station').scrollIntoView({ block: 'center' });
  }
  function mountMap() {
    if (!L || !mapped.length) { $('map').hidden = true; return; }
    stationMap = L.map($('map'), { scrollWheelZoom: false, zoomSnap: .1, zoomAnimation: false });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(stationMap);
    const fit = () => stationMap.invalidateSize().fitBounds(mapped.map(s => [s.lat, s.lon]),
      { padding: [38, 42], maxZoom: 9, animate: false });
    fit();
    new ResizeObserver(fit).observe($('map'));
    for (const s of mapped) {
      const pin = L.marker([s.lat, s.lon], { title: s.city, icon: L.divIcon({ className: 'rc-pin' }) })
        .addTo(stationMap).on('click', () => { if (s.hourly) selectStation(s.id); });
      pins.set(s.id, pin);
    }
  }
  function renderComparison(per) {
    const rows = compareStations(inPeriod(allPairs, per), usable.map(s => s.id));
    $('common').textContent = rows.length
      ? `MAE pada ${rows[0].n} jam UTC yang sama di ${rows.length} stasiun. Angka pada peta menunjukkan urutan dari galat terkecil. Pilih stasiun untuk melihat seluruh jamnya.`
      : 'Jam bersama belum cukup untuk membandingkan stasiun.';
    $('ranking').replaceChildren(...rows.map(row => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-pressed', String(row.id === state.stationId));
      b.innerHTML = `<b>${row.rank}</b><span>${esc(stationById(row.id).city.split(' (')[0])} · ${esc(row.id)}</span><strong>${fmt(row.mae, 2)} °C</strong>`;
      b.onclick = () => selectStation(row.id);
      return b;
    }));
    for (const [id, pin] of pins) {
      const row = rows.find(r => r.id === id);
      const el = pin.getElement();
      el.classList.toggle('rc-active', state.stationId === id);
      el.classList.toggle('rc-missing', !row);
      el.textContent = row?.rank ?? '–';
      el.setAttribute('aria-label', stationById(id).city + (row ? ' MAE ' + fmt(row.mae, 2) + ' °C' : ' data terbatas'));
    }
  }
  mountMap();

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

  function render() {
    const st = stationById(state.stationId);
    const per = period();
    const pairs = inPeriod(allPairs.filter((p) => p.stationId === st.id), per);
    const cov = coverage(st.id, allPairs, allRejected, per);
    const ok = isSufficient(pairs);
    const m = ok ? metrics(pairs) : null;

    root.querySelectorAll('[data-rc-days]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.rcDays) === state.days)));
    $('period').textContent = `Periode historis ${fmtDate(per.fromUtc)} – ${fmtDate(per.toUtc - DAY)} (hari UTC penuh) · ${st.name} · ${cov.pairs} pasangan dari ${cov.targets} jam target · ${utcDates(pairs)} tanggal UTC.`;
    $('limited').innerHTML = ok ? '' : `<p class="rc-warn">Data terbatas: ${pairs.length} pasangan dari ${utcDates(pairs)} tanggal UTC. Ringkasan akurasi butuh minimal ${MIN_PAIRS} pasangan dari ${MIN_UTC_DATES} tanggal, jadi hanya cakupan yang ditampilkan.</p>`;
    $('cards').innerHTML = ok ? `
      <div class="rc-card"><span>MAE</span><strong>${fmt(m.mae, 2)} °C</strong><small>rata-rata besar selisih</small></div>
      <div class="rc-card"><span>Bias</span><strong>${signed(m.bias, 2)} °C</strong><small>${m.bias < 0 ? 'prakiraan cenderung terlalu dingin' : m.bias > 0 ? 'prakiraan cenderung terlalu panas' : 'tanpa kecenderungan'}</small></div>
      <div class="rc-card"><span>RMSE</span><strong>${fmt(m.rmse, 2)} °C</strong><small>menekankan selisih besar</small></div>
      <div class="rc-card"><span>Dalam ±${fmt(TOLERANCE_C, 0)} °C</span><strong>${fmt(m.withinPct, 0)}%</strong><small>dari ${m.n} pasangan</small></div>` : '';
    $('figure').hidden = !ok;

    if (ok) {
      const byTime = new Map(pairs.map((p) => [p.validUtc, p]));
      const rej = new Map(allRejected.filter((r) => r.stationId === st.id).map((r) => [r.validUtc, r.reason]));
      const rows = [];
      for (let t = per.fromUtc; t < per.toUtc; t += H) rows.push({ validUtc: t, p: byTime.get(t), reason: rej.get(t) });
      renderChart(st, rows);
      if (chart) {
        chart.$rcRows = rows;
        chart.canvas.setAttribute('role', 'img');
        chart.canvas.setAttribute('aria-label', `Grafik garis suhu prakiraan dan pengamatan ${st.id}, ${pairs.length} pasangan, MAE ${fmt(m.mae, 2)} °C, bias ${signed(m.bias, 2)} °C.`);
      }
      renderTrace(st, pairs.at(-1));
      renderTable(st, pairs);
    }
    renderMatrix(per);
    renderComparison(per);
    renderStations(per);
  }

  $('station').addEventListener('change', (e) => { state.stationId = e.target.value; render(); });
  root.querySelectorAll('[data-rc-days]').forEach((b) => b.addEventListener('click', () => { state.days = Number(b.dataset.rcDays); render(); }));
  render();
}
