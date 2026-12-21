import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseMetar, parsePreviousRuns, matchPairs, matchReport, metrics,
  isSufficient, hourMatrix, coverage, inPeriod, packStation, unpack,
} from '../src/verification.mjs';

const H = 3600e3;
const T0 = Date.UTC(2026, 11, 14, 0); // 14 Des 2026 00.00 UTC

const fc = (validUtc, forecastC, extra = {}) => ({
  stationId: 'WAHS', validUtc, forecastC, provider: 'open-meteo-previous-runs',
  leadHours: 24, leadBasis: 'product-definition', issuedUtc: null, ...extra,
});
const ob = (obsUtc, observedC, extra = {}) => ({
  stationId: 'WAHS', obsUtc, observedC, obsType: 'METAR', raw: 'METAR WAHS', ...extra,
});

test('metrics: galat +2 dan -1 memberi MAE 1,5, RMSE √2,5, bias +0,5, 50% dalam ±1 °C', () => {
  const m = metrics([{ forecastC: 27, observedC: 25 }, { forecastC: 24, observedC: 25 }]);
  assert.equal(m.n, 2);
  assert.equal(m.mae, 1.5);
  assert.ok(Math.abs(m.rmse - Math.sqrt(2.5)) < 1e-12);
  assert.equal(m.bias, 0.5);
  assert.equal(m.withinPct, 50);
});

test('metrics: sampel kosong tidak menghasilkan skor', () => {
  assert.equal(metrics([]), null);
});

test('matchPairs: cocok hanya pada stasiun dan jam UTC yang sama persis', () => {
  const pairs = matchPairs(
    [fc(T0, 27.1), fc(T0 + H, 26.4), fc(T0 + 2 * H, 25.9)],
    [ob(T0, 27), ob(T0 + H + 30 * 60e3, 26), ob(T0 + 2 * H, 26, { stationId: 'WARR' })],
    24,
  );
  assert.equal(pairs.length, 1);
  assert.deepEqual(
    { s: pairs[0].stationId, v: pairs[0].validUtc, o: pairs[0].obsUtc, f: pairs[0].forecastC, x: pairs[0].observedC, l: pairs[0].leadHours },
    { s: 'WAHS', v: T0, o: T0, f: 27.1, x: 27, l: 24 },
  );
});

test('matchReport: buang nilai kosong, horizon beda, edisi tak terbukti dan observasi ganda bertentangan', () => {
  const r = matchReport(
    [
      fc(T0, 27),                                                    // ok
      fc(T0 + H, null),                                              // prakiraan kosong
      fc(T0 + 2 * H, 26, { leadHours: 48 }),                         // horizon beda
      fc(T0 + 3 * H, 26, { leadBasis: 'unknown' }),                  // edisi tidak terbukti
      fc(T0 + 4 * H, 26, { leadBasis: 'issued-time', issuedUtc: T0 + 4 * H - 24 * H }), // terbukti via waktu terbit
      fc(T0 + 5 * H, 26, { leadBasis: 'issued-time', issuedUtc: T0 + 6 * H }),          // terbit sesudah target
      fc(T0 + 10 * H, 26, { leadBasis: 'issued-time', issuedUtc: T0 + 8 * H }),         // terbit 2 jam sebelum, bukan 24
      fc(T0 + 6 * H, 26),                                            // observasi ganda berbeda
      fc(T0 + 7 * H, 26),                                            // observasi ganda identik -> digabung
      fc(T0 + 8 * H, 26),                                            // observasi tanpa suhu
      fc(T0 + 9 * H, 26),                                            // tanpa observasi
      fc(T0, 30),                                                    // prakiraan duplikat untuk target yang sama
    ],
    [
      ob(T0, 27), ob(T0 + 4 * H, 25),
      ob(T0 + 6 * H, 25), ob(T0 + 6 * H, 26, { obsType: 'SPECI' }),
      ob(T0 + 7 * H, 25), ob(T0 + 7 * H, 25, { obsType: 'SPECI' }),
      ob(T0 + 8 * H, null),
    ],
    24,
  );
  assert.deepEqual(r.pairs.map((p) => p.validUtc), [T0 + 4 * H, T0 + 7 * H]);
  const reasons = Object.fromEntries(r.rejected.map((x) => [(x.validUtc - T0) / H, x.reason]));
  assert.deepEqual(reasons, {
    0: 'forecast-duplicate',
    1: 'forecast-missing',
    2: 'lead-mismatch',
    3: 'forecast-unproven',
    5: 'forecast-unproven',
    6: 'observation-conflict',
    8: 'observation-no-temp',
    9: 'observation-missing',
    10: 'lead-mismatch',
  });
  assert.equal(r.duplicatesMerged, 1);
});

test('parseMetar: epoch detik jadi milidetik, suhu non-numerik jadi null', () => {
  const obs = parseMetar([
    { icaoId: 'WAHS', obsTime: T0 / 1000, temp: 27, metarType: 'METAR', rawOb: 'METAR WAHS 140000Z' },
    { icaoId: 'WAHS', obsTime: T0 / 1000 + 1800, temp: null, metarType: 'METAR', rawOb: 'x' },
  ]);
  assert.equal(obs[0].obsUtc, T0);
  assert.equal(obs[0].observedC, 27);
  assert.equal(obs[0].stationId, 'WAHS');
  assert.equal(obs[1].observedC, null);
});

test('parsePreviousRuns: unixtime ke milidetik, horizon 24 jam menurut definisi produk', () => {
  const f = parsePreviousRuns(
    { latitude: -6.99, longitude: 110.35, hourly: { time: [T0 / 1000, T0 / 1000 + 3600], temperature_2m_previous_day1: [27.4, null] } },
    'WAHS',
  );
  assert.equal(f.length, 2);
  assert.deepEqual(
    { v: f[0].validUtc, c: f[0].forecastC, l: f[0].leadHours, b: f[0].leadBasis, i: f[0].issuedUtc },
    { v: T0, c: 27.4, l: 24, b: 'product-definition', i: null },
  );
  assert.equal(f[1].forecastC, null);
});

test('isSufficient: minimal 24 pasangan dari sedikitnya 3 tanggal UTC', () => {
  const mk = (n, days) => Array.from({ length: n }, (_, i) => ({ validUtc: T0 + (i % days) * 24 * H + Math.floor(i / days) * H }));
  assert.equal(isSufficient(mk(24, 3)), true);
  assert.equal(isSufficient(mk(23, 3)), false);
  assert.equal(isSufficient(mk(30, 2)), false);
});

test('hourMatrix: dikelompokkan menurut jam lokal zona stasiun', () => {
  // 17.00 UTC = 00.00 WIB hari berikutnya
  const m = hourMatrix([
    { validUtc: T0 + 17 * H, forecastC: 26, observedC: 25 },
    { validUtc: T0 + 41 * H, forecastC: 24, observedC: 25 },
  ], 'Asia/Jakarta');
  assert.equal(m.length, 24);
  assert.deepEqual({ n: m[0].n, mae: m[0].mae, bias: m[0].bias }, { n: 2, mae: 1, bias: 0 });
  assert.equal(m[1].n, 0);
  assert.equal(m[1].mae, null);
});

test('packStation/unpack: format kolom per jam dikembalikan ke Pair dan alasan yang sama', () => {
  const period = { fromUtc: T0, toUtc: T0 + 3 * H };
  const { pairs, rejected } = matchReport([fc(T0, 27.4), fc(T0 + H, 26), fc(T0 + 2 * H, null)], [ob(T0, 27)], 24);
  const hourly = packStation('WAHS', pairs, rejected, period);
  assert.deepEqual(hourly, { forecastC: [27.4, null, null], observedC: [27, null, null], status: ['', 'observation-missing', 'forecast-missing'] });
  const back = unpack({ period, leadHours: 24, provider: 'open-meteo-previous-runs', stations: [{ id: 'WAHS', hourly }, { id: 'WICC', status: 'no-reports' }] });
  assert.deepEqual(back.rejected, rejected);
  assert.deepEqual(back.pairs.map(({ stationId, validUtc, obsUtc, provider, leadHours, forecastC, observedC }) => ({ stationId, validUtc, obsUtc, provider, leadHours, forecastC, observedC })),
    [{ stationId: 'WAHS', validUtc: T0, obsUtc: T0, provider: 'open-meteo-previous-runs', leadHours: 24, forecastC: 27.4, observedC: 27 }]);
});

test('coverage dan inPeriod: hitung target, pasangan unik dan alasan kehilangan dalam periode', () => {
  const period = { fromUtc: T0, toUtc: T0 + 4 * H };
  const pairs = [{ stationId: 'WAHS', validUtc: T0 }, { stationId: 'WAHS', validUtc: T0 + 5 * H }];
  const rejected = [
    { stationId: 'WAHS', validUtc: T0 + H, reason: 'observation-missing' },
    { stationId: 'WAHS', validUtc: T0 + 2 * H, reason: 'observation-missing' },
    { stationId: 'WARR', validUtc: T0 + 2 * H, reason: 'forecast-missing' },
  ];
  assert.equal(inPeriod(pairs, period).length, 1);
  assert.deepEqual(coverage('WAHS', pairs, rejected, period), {
    targets: 4, pairs: 1, lost: { 'observation-missing': 2 }, unaccounted: 1,
  });
});
