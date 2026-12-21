import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVITY_PRESETS,
  evaluateActivity,
  recommend
} from '../src/activity.mjs';

const HOUR_MS = 3_600_000;
// 2026-12-22T00:00:00Z = 07:00 WIB (Asia/Jakarta, UTC+7)
const BASE_UTC = Date.parse('2026-12-22T00:00:00.000Z');

function makeHour(offsetHours, overrides = {}) {
  return {
    placeId: 'bandung',
    validUtc: BASE_UTC + offsetHours * HOUR_MS,
    source: 'open-meteo',
    kind: 'forecast',
    gridLat: -6.994727,
    gridLon: 107.62025,
    fetchedUtc: BASE_UTC - HOUR_MS,
    tempC: 24,
    feelsC: 25,
    rhPct: 70,
    rainPct: 10,
    rainMm: 0,
    windKmh: 10,
    windDeg: 90,
    pm25: 18,
    code: 1,
    ...overrides
  };
}

describe('T6 activity.mjs — recommend & evaluateActivity', () => {
  it('menyediakan enam preset aktivitas sesuai rencana', () => {
    const ids = ACTIVITY_PRESETS.map((p) => p.id);
    assert.deepEqual(ids, [
      'joging',
      'bersepeda',
      'naik-motor',
      'menjemur',
      'fotografi',
      'sepak-bola'
    ]);
    for (const preset of ACTIVITY_PRESETS) {
      assert.ok(preset.label.length > 0);
      assert.ok(preset.durationHours >= 1);
      assert.ok(preset.preferences && typeof preset.preferences === 'object');
    }
  });

  it('tidak membentuk jendela palsu saat ada jam terputus (gap)', () => {
    // 07:00, 08:00, (09:00 hilang), 10:00, 11:00, 12:00 WIB
    const hours = [
      makeHour(0),
      makeHour(1),
      makeHour(3),
      makeHour(4),
      makeHour(5)
    ];

    const windows = recommend(
      hours,
      { placeId: 'bandung', zone: 'Asia/Jakarta', maxRainPct: 30, minFeelsC: 20, maxFeelsC: 30 },
      2
    );

    const starts = windows.map((w) => w.startUtc).sort((a, b) => a - b);
    assert.deepEqual(starts, [
      BASE_UTC + 0 * HOUR_MS,
      BASE_UTC + 3 * HOUR_MS,
      BASE_UTC + 4 * HOUR_MS
    ]);

    for (const w of windows) {
      assert.equal(w.hours.length, 2);
      assert.equal(w.hours[1].validUtc - w.hours[0].validUtc, HOUR_MS);
    }
  });

  it('mengecualikan jam yang sudah lewat berdasarkan nowUtc', () => {
    const hours = [
      makeHour(0, { rainPct: 0, feelsC: 24 }),
      makeHour(1, { rainPct: 0, feelsC: 24 }),
      makeHour(2, { rainPct: 20, feelsC: 26 }),
      makeHour(3, { rainPct: 20, feelsC: 26 })
    ];

    const nowUtc = BASE_UTC + 2 * HOUR_MS;
    const windows = recommend(
      hours,
      { placeId: 'bandung', zone: 'Asia/Jakarta', nowUtc, maxRainPct: 30, minFeelsC: 20, maxFeelsC: 30 },
      2
    );

    assert.equal(windows.length, 1);
    assert.equal(windows[0].startUtc, BASE_UTC + 2 * HOUR_MS);
  });

  it('mengurutkan hasil seri menurut peluang hujan maksimum terendah lalu jam paling awal', () => {
    const hours = [
      // Window 0 (07:00): score 100, maxRainPct 25
      makeHour(0, { rainPct: 25, feelsC: 25, windKmh: 10 }),
      // Window 1 (08:00): score 100, maxRainPct 10 (lebih awal dari 10:00)
      makeHour(1, { rainPct: 10, feelsC: 25, windKmh: 10 }),
      // Window 2 (09:00): score 100, maxRainPct 20
      makeHour(2, { rainPct: 20, feelsC: 25, windKmh: 10 }),
      // Window 3 (10:00): score 100, maxRainPct 10 (seri dengan 08:00, tapi lebih akhir)
      makeHour(3, { rainPct: 10, feelsC: 25, windKmh: 10 })
    ];

    const windows = recommend(
      hours,
      {
        placeId: 'bandung',
        zone: 'Asia/Jakarta',
        maxRainPct: 30,
        minFeelsC: 20,
        maxFeelsC: 30,
        maxWindKmh: 20
      },
      1
    );

    assert.deepEqual(
      windows.map((w) => w.startUtc),
      [
        BASE_UTC + 1 * HOUR_MS, // rain 10, 08:00
        BASE_UTC + 3 * HOUR_MS, // rain 10, 10:00
        BASE_UTC + 2 * HOUR_MS, // rain 20, 09:00
        BASE_UTC + 0 * HOUR_MS  // rain 25, 07:00
      ]
    );
  });

  it('mengembalikan array kosong dan alasan jelas bila seluruh pilihan gagal memenuhi batas wajib', () => {
    const hours = [
      makeHour(0, { rainPct: 75 }),
      makeHour(1, { rainPct: 80 }),
      makeHour(2, { rainPct: 65 })
    ];

    const prefs = {
      placeId: 'bandung',
      zone: 'Asia/Jakarta',
      maxRainPct: 30,
      minFeelsC: 20,
      maxFeelsC: 30
    };

    const windows = recommend(hours, prefs, 2);
    assert.deepEqual(windows, []);

    const report = evaluateActivity(hours, prefs, 2);
    assert.equal(report.windows.length, 0);
    assert.equal(report.topWindows.length, 0);
    assert.equal(report.rejectedWindows.length, 2);
    assert.match(report.reasonIfEmpty, /batas wajib|peluang hujan/i);
    assert.match(report.disclaimer, /preferensi/i);
    assert.match(report.disclaimer, /bukan jaminan/i);
  });

  it('menghitung skor 0-100 yang bisa dihitung ulang persis dari rincian bobot', () => {
    // 2 jam, 4 kriteria aktif dengan bobot awal sama (1, 1, 1, 1):
    // - rainPct <= 30: 10, 20 -> 2/2 (100% * 25 = 25)
    // - feelsC 20..30: 26, 32 -> 1/2 (50% * 25 = 12.5)
    // - windKmh <= 20: 12, 15 -> 2/2 (100% * 25 = 25)
    // - rhPct <= 75: 80, 85 -> 0/2 (0% * 25 = 0)
    // Total = 62.5
    const hours = [
      makeHour(0, { rainPct: 10, feelsC: 26, windKmh: 12, rhPct: 80 }),
      makeHour(1, { rainPct: 20, feelsC: 32, windKmh: 15, rhPct: 85 })
    ];

    const windows = recommend(
      hours,
      {
        placeId: 'bandung',
        zone: 'Asia/Jakarta',
        maxRainPct: 30,
        minFeelsC: 20,
        maxFeelsC: 30,
        maxWindKmh: 20,
        maxRhPct: 75
      },
      2
    );

    assert.equal(windows.length, 1);
    const win = windows[0];
    assert.equal(win.score, 62.5);
    assert.equal(win.totalWeight, 4);
    assert.equal(win.earnedWeight, 2.5);
    assert.equal(win.breakdown.length, 4);

    const recomputed = win.breakdown.reduce((sum, item) => sum + item.contributionPct, 0);
    assert.ok(Math.abs(recomputed - win.score) < 1e-6);
  });

  it('hanya mengaktifkan kriteria dengan data tersedia dan tidak menganggap null sebagai nol', () => {
    // pm25 dan windKmh seluruhnya null -> harus nonaktif (tidak masuk penyebut)
    // jam ke-2 punya rainPct null -> tidak boleh dianggap 0 (harus gagal batas wajib rainPct <= 30)
    const hours = [
      makeHour(0, { rainPct: 0, feelsC: 24, windKmh: null, pm25: null }),
      makeHour(1, { rainPct: null, feelsC: 24, windKmh: null, pm25: null }),
      makeHour(2, { rainPct: 0, feelsC: 24, windKmh: null, pm25: null })
    ];

    const prefs = {
      placeId: 'bandung',
      zone: 'Asia/Jakarta',
      maxRainPct: 30,
      minFeelsC: 20,
      maxFeelsC: 30,
      maxWindKmh: 20,
      maxPm25: 25
    };

    const report = evaluateActivity(hours, prefs, 1);
    assert.deepEqual(
      report.activeCriteria.map((c) => c.key),
      ['rainPct', 'feelsC']
    );
    assert.deepEqual(
      report.disabledCriteria.map((c) => c.key),
      ['windKmh', 'pm25']
    );

    // Jam 0 dan 2 lolos dengan rainPct === 0 yang sah; jam 1 ditolak karena rainPct null
    assert.deepEqual(
      report.windows.map((w) => w.startUtc),
      [BASE_UTC + 0 * HOUR_MS, BASE_UTC + 2 * HOUR_MS]
    );
    assert.equal(report.windows[0].score, 100);
    assert.equal(report.rejectedWindows.length, 1);
    assert.equal(report.rejectedWindows[0].startUtc, BASE_UTC + 1 * HOUR_MS);
  });

  it('menghormati zona waktu IANA untuk kriteria cahaya siang', () => {
    // 22:00 UTC = 05:00 WIB (Asia/Jakarta, masih gelap) tetapi 07:00 WIT (Asia/Jayapura, sudah terang)
    const utc22 = Date.parse('2026-12-22T22:00:00.000Z');
    const hourJakarta = makeHour(0, { placeId: 'jakarta', validUtc: utc22, rainPct: 10 });
    const hourJayapura = makeHour(0, { placeId: 'jayapura', validUtc: utc22, rainPct: 10 });

    const prefsBase = {
      maxRainPct: 30,
      daylightRange: [6, 17],
      mandatory: ['rainPct', 'daylight']
    };

    const resJakarta = recommend([hourJakarta], { ...prefsBase, placeId: 'jakarta', zone: 'Asia/Jakarta' }, 1);
    const resJayapura = recommend([hourJayapura], { ...prefsBase, placeId: 'jayapura', zone: 'Asia/Jayapura' }, 1);

    assert.equal(resJakarta.length, 0);
    assert.equal(resJayapura.length, 1);
    assert.equal(resJayapura[0].score, 100);
  });

  it('menyediakan 3 hasil teratas dan jam pembanding', () => {
    const hours = [
      makeHour(0, { rainPct: 5, feelsC: 25, windKmh: 8, rhPct: 70 }),
      makeHour(1, { rainPct: 10, feelsC: 26, windKmh: 10, rhPct: 72 }),
      makeHour(2, { rainPct: 15, feelsC: 28, windKmh: 12, rhPct: 75 }),
      makeHour(3, { rainPct: 25, feelsC: 33, windKmh: 26, rhPct: 88 }),
      makeHour(4, { rainPct: 60, feelsC: 34, windKmh: 30, rhPct: 90 })
    ];

    const report = evaluateActivity(
      hours,
      {
        placeId: 'bandung',
        zone: 'Asia/Jakarta',
        maxRainPct: 30,
        minFeelsC: 20,
        maxFeelsC: 30,
        maxWindKmh: 20,
        maxRhPct: 80
      },
      1
    );

    assert.equal(report.topWindows.length, 3);
    assert.ok(report.comparisonWindow !== null);
    assert.ok(report.comparisonWindow.startUtc === BASE_UTC + 3 * HOUR_MS || report.comparisonWindow.startUtc === BASE_UTC + 4 * HOUR_MS);
  });

  it('mendukung batas wajib terpisah dari preferensi serta bobot kustom', () => {
    const hours = [
      // rainPct 35 lolos batas wajib <= 50, tetapi gagal preferensi <= 20
      makeHour(0, { rainPct: 35, feelsC: 25, windKmh: 0 }),
      // rainPct 60 gagal batas wajib <= 50
      makeHour(1, { rainPct: 60, feelsC: 25, windKmh: 0 })
    ];

    const windows = recommend(
      hours,
      {
        placeId: 'bandung',
        zone: 'Asia/Jakarta',
        maxRainPct: 20,
        minFeelsC: 20,
        maxFeelsC: 30,
        maxWindKmh: 15,
        mandatory: { maxRainPct: 50 },
        weights: { rainPct: 2, feelsC: 1, windKmh: 1 }
      },
      1
    );

    assert.equal(windows.length, 1);
    assert.equal(windows[0].startUtc, BASE_UTC);
    // rainPct 0/2, feelsC 1/1, windKmh 1/1 => earned 2 / total 4 = 50%
    assert.equal(windows[0].score, 50);
  });
});
