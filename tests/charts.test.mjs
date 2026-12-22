import test from 'node:test';
import assert from 'node:assert/strict';
import { chartSeries, pm25Bins, axisMax } from '../src/charts.mjs';
import { compare } from '../src/compare.mjs';

const T = iso => Date.parse(iso);
const places = [
  { id: 'bdg', name: 'Bandung', lat: -6.9, lon: 107.6, zone: 'Asia/Jakarta' },
  { id: 'sby', name: 'Surabaya', lat: -7.2, lon: 112.7, zone: 'Asia/Jakarta' },
];

// 20 Des 23.00 WIB sampai 22 Des 00.00 WIB, per jam
function day(placeId, value, skip = -1) {
  const out = [];
  for (let i = 0; i < 26; i++) {
    const validUtc = T('2026-12-20T16:00Z') + i * 3600e3;
    out.push({ placeId, validUtc, tempC: i === skip ? null : value + i / 10, pm25: null });
  }
  return out;
}

test('chartSeries mengambil 24 jam tanggal lokal aktif, jam kosong jadi celah', () => {
  const hours = [...day('bdg', 20, 10), ...day('sby', 20)];
  const view = { placeId: 'bdg', atUtc: T('2026-12-21T07:00Z'), selectedIds: ['bdg', 'sby'] };
  const s = chartSeries(hours, places, view, 'tempC');
  assert.equal(s.dateKey, '2026-12-21');
  assert.equal(s.times.length, 24);
  assert.equal(s.labels[0], '00.00');
  assert.equal(s.labels[23], '23.00');
  assert.equal(s.markerIndex, 14);
  assert.equal(s.datasets[0].values[9], null, 'jam kosong tetap null, bukan nol');
  assert.equal(s.datasets.length, 2);
  // dua kota bernilai sama tetap dua garis dengan nilai identik
  assert.deepEqual(s.datasets[0].values.filter((_, i) => i !== 9), s.datasets[1].values.filter((_, i) => i !== 9));
});

test('nilai grafik pada penanda cocok dengan tabel perbandingan', () => {
  const hours = [...day('bdg', 20), ...day('sby', 25)];
  const view = { placeId: 'bdg', atUtc: T('2026-12-21T07:00Z'), selectedIds: ['sby', 'bdg'] };
  const s = chartSeries(hours, places, view, 'tempC');
  const c = compare(hours, view, 'tempC');
  assert.deepEqual(s.datasets.map(d => d.values[s.markerIndex]), c.rows.map(r => r.value));
});

test('pm25Bins: batas kiri inklusif, persentase dari jam valid, nilai hilang dihitung terpisah', () => {
  const b = pm25Bins([0, 9.99, 10, 19.9, 20, 39.99, 40, 120, null, undefined, NaN, -1]);
  assert.deepEqual(b.bins.map(x => x.count), [2, 2, 1, 1, 2]);
  assert.equal(b.valid, 8);
  assert.equal(b.missing, 4);
  assert.equal(b.bins[0].pct, 25);
  assert.equal(b.bins[4].label, '≥40');
  const empty = pm25Bins([null, null]);
  assert.equal(empty.valid, 0);
  assert.equal(empty.bins[0].pct, null, 'tanpa jam valid tidak ada persentase');
});

test('axisMax memakai nilai terbesar seluruh lokasi pada tanggal lokal agar sumbu stabil saat diputar', () => {
  const hours = [...day('bdg', 20), ...day('sby', 25)];
  const s = chartSeries(hours, places, { placeId: 'bdg', atUtc: T('2026-12-21T07:00Z'), selectedIds: ['bdg'] }, 'tempC');
  assert.equal(axisMax(hours, places, s.times, 'tempC'), 25 + 24 / 10);
  assert.equal(axisMax([], places, s.times, 'tempC'), null);
});

import { seriesStats, layoutLabels, centerText, emphasize } from '../src/charts.mjs';

test('seriesStats: min, maks dan rata-rata hanya dari jam valid; seri memakai kemunculan pertama', () => {
  const s = seriesStats([24, null, 22, 27, 27, undefined, 22]);
  assert.deepEqual({ min: s.min, minIndex: s.minIndex, max: s.max, maxIndex: s.maxIndex, n: s.n },
    { min: 22, minIndex: 2, max: 27, maxIndex: 3, n: 5 });
  assert.equal(s.mean, (24 + 22 + 27 + 27 + 22) / 5);
  const e = seriesStats([null, null]);
  assert.equal(e.n, 0);
  assert.equal(e.mean, null);
  assert.equal(e.maxIndex, -1);
});

test('layoutLabels menjaga label di dalam area, membalik sisi dan menghindari tabrakan', () => {
  const area = { left: 0, top: 0, right: 200, bottom: 100 };
  const [top] = layoutLabels([{ id: 'max', x: 100, y: 5, w: 40, h: 14, side: 'above' }], area);
  assert.ok(top.top >= area.top, 'label di tepi atas dibalik ke bawah titik');
  assert.ok(top.top > 5);
  const [edge] = layoutLabels([{ id: 'max', x: 198, y: 50, w: 40, h: 14, side: 'above' }], area);
  assert.ok(edge.left + 40 <= area.right && edge.left >= area.left, 'tidak keluar tepi kanan');
  const placed = layoutLabels([
    { id: 'a', x: 100, y: 50, w: 60, h: 14, side: 'above' },
    { id: 'b', x: 105, y: 50, w: 60, h: 14, side: 'above' },
  ], area, [{ left: 0, top: 0, right: 30, bottom: 14 }]);
  const [a, b] = placed;
  const hit = (p, q) => p.left < q.left + 60 && q.left < p.left + 60 && p.top < q.top + 14 && q.top < p.top + 14;
  assert.ok(!hit(a, b), 'dua label tidak bertumpuk');
});

test('centerText donat menyebut rentang terbanyak atau irisan yang disorot dari jam valid', () => {
  const bins = [
    { label: '0–<10', count: 2, pct: 25 }, { label: '10–<20', count: 6, pct: 75 },
    { label: '20–<30', count: 0, pct: 0 }, { label: '30–<40', count: 0, pct: 0 }, { label: '≥40', count: 0, pct: 0 },
  ];
  assert.deepEqual(centerText(bins, 8), { value: '6', unit: 'dari 8 jam', caption: '10–<20 µg/m³' });
  assert.deepEqual(centerText(bins, 8, 0), { value: '2', unit: 'dari 8 jam', caption: '0–<10 µg/m³' });
  assert.deepEqual(centerText(bins, 0), { value: '—', unit: 'tanpa data', caption: 'PM2.5' });
});

test('emphasize meloloskan HTML lalu menebalkan angka bersatuan', () => {
  assert.equal(emphasize('Pada 14.00 WIB, <b>A</b> 3,5 °C lebih hangat.'),
    'Pada 14.00 WIB, &#60;b&#62;A&#60;/b&#62; <strong>3,5 °C</strong> lebih hangat.');
  assert.equal(emphasize('27,0 poin persen dan 79,0 µg/m³'),
    '<strong>27,0 poin persen</strong> dan <strong>79,0 µg/m³</strong>');
});

import { headline } from '../src/charts.mjs';

test('headline membuang awalan jam dan mengawali dengan huruf kapital', () => {
  assert.equal(headline('Pada 14.00 WIB, peluang hujan di Jakarta 27,0 poin persen lebih tinggi.'),
    'Peluang hujan di Jakarta 27,0 poin persen lebih tinggi.');
  assert.equal(headline('Jakarta lebih hangat.'), 'Jakarta lebih hangat.');
});

import { nextSelection } from '../src/charts.mjs';

test('nextSelection: lokasi aktif selalu acuan nomor 1, juga bila sudah terpilih', () => {
  const ids = ['bdg', 'jkt', 'sby', 'ygy', 'smg'];
  assert.deepEqual(nextSelection(['sby', 'bdg', 'jkt'], 'bdg', ids), ['bdg', 'sby', 'jkt'], 'sudah terpilih dipindah ke depan');
  assert.deepEqual(nextSelection(['sby', 'jkt'], 'bdg', ids), ['bdg', 'sby', 'jkt'], 'belum terpilih ditambahkan di depan');
  assert.deepEqual(nextSelection(['sby', 'jkt', 'ygy', 'smg'], 'bdg', ids), ['bdg', 'sby', 'jkt', 'ygy'], 'tetap maksimal empat');
  assert.deepEqual(nextSelection([], 'sby', ids), ['sby', 'bdg', 'jkt'], 'awal: aktif ditambah dua lokasi pertama');
  assert.deepEqual(nextSelection(['bdg', 'hilang'], 'bdg', ids), ['bdg', 'jkt', 'sby'], 'lokasi tak dikenal dibuang lalu dilengkapi');
  assert.deepEqual(nextSelection(['bdg', 'jkt'], 'tidak-ada', ids), ['bdg', 'jkt'], 'lokasi aktif tak dikenal tidak mengubah pilihan');
});
