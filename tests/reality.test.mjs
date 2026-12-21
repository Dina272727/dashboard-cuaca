import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overview, summaryText, heroTitle, PRECISION_NOTE } from '../src/reality.mjs';

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 14, 0); // 07.00 WIB, 08.00 WITA

// Dua stasiun, lima hari: WAHS selalu −2 pada 07.00 WIB (00 UTC) dan 0 pada 08.00 WIB; WAAA selalu −1.
function sample() {
  const pairs = [];
  for (let d = 0; d < 5; d++) {
    for (let h = 0; h < 8; h++) {
      const t = T0 + d * 24 * H + h * H;
      pairs.push({ stationId: 'WAHS', validUtc: t, forecastC: h === 0 ? 25 : 27, observedC: 27 });
      pairs.push({ stationId: 'WAAA', validUtc: t, forecastC: 26, observedC: 27 });
    }
  }
  return pairs;
}
const stations = [{ id: 'WAHS', zone: 'Asia/Jakarta' }, { id: 'WAAA', zone: 'Asia/Makassar' }];

test('overview: metrik gabungan, ranking jam bersama dan jam lokal paling meleset', () => {
  const o = overview(sample(), stations);
  assert.equal(o.all.n, 80);
  assert.equal(o.stations, 2);
  // WAHS: 5 jam galat −2 dari 40 → MAE 0,25; WAAA: MAE 1.
  assert.deepEqual(o.ranking.map((r) => [r.id, r.rank, r.mae]), [['WAHS', 1, 0.25], ['WAAA', 2, 1]]);
  // 07.00 lokal: WAHS −2 (5 pasangan, WIB) + tidak ada WAAA pada 07.00 WITA → MAE 2.
  assert.equal(o.worstHour.hour, 7);
  assert.equal(o.worstHour.mae, 2);
  assert.equal(o.worstHour.n, 5);
});

test('overview: tanpa pasangan tidak menghasilkan klaim', () => {
  const o = overview([], stations);
  assert.equal(o.all, null);
  assert.equal(o.worstHour, null);
  assert.deepEqual(o.ranking, []);
});

test('summaryText: kalimat memuat angka, arah bias dan stasiun terbaik/terjauh', () => {
  const s = summaryText(overview(sample(), stations), { city: (id) => ({ WAHS: 'Semarang', WAAA: 'Makassar' }[id]) });
  assert.match(s, /meleset 0,6 °C/);
  assert.match(s, /terlalu dingin/);
  assert.match(s, /07\.00 waktu setempat/);
  assert.match(s, /Semarang.*Makassar/);
});

test('summaryText: arah bias jam terburuk disebut terpisah dari bias seluruh periode (E2)', () => {
  const o = { all: { mae: 1, bias: -1, n: 50 }, stations: 2, ranking: [], worstHour: { hour: 13, mae: 2, bias: 1.5, n: 10 } };
  const s = summaryText(o);
  assert.match(s, /Secara keseluruhan prakiraan cenderung terlalu dingin \(rata-rata 1,0 °C\)\./);
  assert.match(s, /Selisih terbesar sekitar pukul 13\.00 waktu setempat \(rata-rata 2,0 °C\); pada jam itu prakiraan rata-rata 1,5 °C terlalu panas\./);
});

test('heroTitle dan catatan presisi METAR (E1, E3)', () => {
  assert.equal(heroTitle(6), 'Seberapa akurat prakiraan suhu di enam bandara?');
  assert.equal(heroTitle(), 'Seberapa akurat prakiraan suhu di bandara?');
  assert.equal(heroTitle(12), 'Seberapa akurat prakiraan suhu di 12 bandara?');
  assert.match(PRECISION_NOTE, /bilangan bulat/);
  assert.match(PRECISION_NOTE, /±0,5 °C/);
});
