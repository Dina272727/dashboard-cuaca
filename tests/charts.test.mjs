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
