import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  JOURNEY_FERRY_NOTICE,
  JOURNEY_LIMITATIONS,
  compareDepartures,
  fallbackOriginDestination,
  journey,
  resolveOriginZone,
  routeSamplePlaces,
  sampleRoutePoints
} from '../src/journey.mjs';
import {
  dispatchShowWeather,
  initPlanner,
  prioritizeWindowReasons
} from '../src/planner.mjs';
import { evaluateActivity } from '../src/activity.mjs';

const HOUR_MS = 3_600_000;
const MIN_MS = 60_000;
// 2026-12-22T06:00:00Z = 13:00 WIB
const H13_UTC = Date.parse('2026-12-22T06:00:00.000Z');
const H14_UTC = H13_UTC + HOUR_MS;
const H15_UTC = H13_UTC + 2 * HOUR_MS;
const H16_UTC = H13_UTC + 3 * HOUR_MS;

function makeHour(placeId, validUtc, overrides = {}) {
  return {
    placeId,
    validUtc,
    source: 'open-meteo',
    kind: 'forecast',
    gridLat: -6.95,
    gridLon: 107.62,
    fetchedUtc: H13_UTC - HOUR_MS,
    tempC: 25,
    feelsC: 26,
    rhPct: 75,
    rainPct: 20,
    rainMm: 0.2,
    windKmh: 10,
    windDeg: 180,
    pm25: 22,
    code: 3,
    ...overrides
  };
}

describe('T9 journey.mjs — sampleRoutePoints, journey, compareDepartures', () => {
  it('memvalidasi berkas statis data/route.json beserta atribusi ODbL dan OSRM', () => {
    const raw = fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8');
    const route = JSON.parse(raw);

    assert.equal(route.id, 'telkom-braga');
    assert.equal(route.profile, 'driving');
    assert.ok(route.distanceM > 9000 && route.distanceM < 10000);
    assert.ok(route.durationS > 600 && route.durationS < 1800);
    assert.ok(Array.isArray(route.points) && route.points.length >= 10);
    assert.equal(route.points[0].cumDurationS, 0);
    assert.equal(route.points[route.points.length - 1].cumDurationS, route.durationS);
    assert.match(route.source.attribution, /OpenStreetMap/i);
    assert.match(route.source.attribution, /ODbL/i);
    assert.match(route.source.url, /project-osrm\.org/i);

    for (let i = 1; i < route.points.length; i++) {
      assert.ok(route.points[i].cumDurationS >= route.points[i - 1].cumDurationS);
    }

    const samples = sampleRoutePoints(route, 8);
    assert.equal(samples.length, 8);
    assert.equal(samples[0].cumDurationS, 0);
    assert.equal(samples[samples.length - 1].cumDurationS, route.durationS);
  });

  it('mengambil sampel berdasarkan waktu tempuh kumulatif, bukan jarak indeks geometri seragam', () => {
    // Segmen 0->1 memakan 700 detik dari total 1000 detik; sisanya 3 segmen hanya 300 detik
    const unevenRoute = {
      id: 'uneven',
      name: 'Uji Tidak Seragam',
      zone: 'Asia/Jakarta',
      durationS: 1000,
      distanceM: 5000,
      points: [
        { lat: -6.97, lon: 107.63, cumDurationS: 0, cumDistanceM: 0, roadName: 'Ruas Lambat' },
        { lat: -6.96, lon: 107.62, cumDurationS: 700, cumDistanceM: 1000, roadName: 'Ruas Lambat' },
        { lat: -6.94, lon: 107.61, cumDurationS: 800, cumDistanceM: 2500, roadName: 'Ruas Cepat 1' },
        { lat: -6.93, lon: 107.61, cumDurationS: 900, cumDistanceM: 3800, roadName: 'Ruas Cepat 2' },
        { lat: -6.92, lon: 107.60, cumDurationS: 1000, cumDistanceM: 5000, roadName: 'Tujuan' }
      ]
    };

    const samples = sampleRoutePoints(unevenRoute, 5);
    assert.equal(samples.length, 5);
    assert.deepEqual(
      samples.map((s) => Math.round(s.cumDurationS)),
      [0, 250, 500, 750, 1000]
    );

    // Pada t=250 dan t=500 harus berada di antara titik 0 (-6.97) dan titik 1 (-6.96)
    assert.ok(samples[1].lat < -6.96 && samples[1].lat > -6.97);
    assert.ok(samples[2].lat < -6.96 && samples[2].lat > -6.97);
    // Pada t=750 berada di tengah titik 1 (-6.96) dan titik 2 (-6.94) => -6.95
    assert.ok(Math.abs(samples[3].lat - -6.95) < 1e-4);
  });

  it('membaca interval prakiraan yang tepat ketika rute melintasi pergantian jam', () => {
    const simpleRoute = {
      id: 'cross-hour',
      name: 'Telkom → Braga',
      zone: 'Asia/Jakarta',
      durationS: 1200, // 20 menit
      distanceM: 9000,
      points: [
        { lat: -6.9688, lon: 107.6283, cumDurationS: 0, cumDistanceM: 0, roadName: 'Asal' },
        { lat: -6.9430, lon: 107.6190, cumDurationS: 600, cumDistanceM: 4500, roadName: 'Tengah' },
        { lat: -6.9177, lon: 107.6097, cumDurationS: 1200, cumDistanceM: 9000, roadName: 'Tujuan' }
      ]
    };

    const places = routeSamplePlaces(simpleRoute, 3);
    assert.equal(places.length, 3);

    // Berangkat 13:50 WIB -> tiba +0 mnt (13:50 -> interval 13:00), +10 mnt (14:00 -> interval 14:00), +20 mnt (14:10 -> interval 14:00)
    const departureUtc = H13_UTC + 50 * MIN_MS;
    const hours = [
      makeHour(places[0].id, H13_UTC, { rainPct: 15, rainMm: 0 }),
      makeHour(places[0].id, H14_UTC, { rainPct: 80, rainMm: 4 }),
      makeHour(places[1].id, H13_UTC, { rainPct: 20, rainMm: 0 }),
      makeHour(places[1].id, H14_UTC, { rainPct: 65, rainMm: 2.1 }),
      makeHour(places[2].id, H13_UTC, { rainPct: 10, rainMm: 0 }),
      makeHour(places[2].id, H14_UTC, { rainPct: 70, rainMm: 3.0 })
    ];

    const segments = journey(simpleRoute, departureUtc, hours, { maxSamples: 3 });
    assert.equal(segments.length, 3);
    assert.equal(segments[0].intervalStartUtc, H13_UTC);
    assert.equal(segments[0].rainPct, 15);
    assert.equal(segments[1].intervalStartUtc, H14_UTC);
    assert.equal(segments[1].rainPct, 65);
    assert.equal(segments[2].intervalStartUtc, H14_UTC);
    assert.equal(segments[2].rainPct, 70);
  });

  it('menandai titik tanpa prakiraan dan tidak menganggap nilai kosong sebagai nol', () => {
    const route = {
      id: 'missing-test',
      name: 'Uji Kosong',
      zone: 'Asia/Jakarta',
      durationS: 600,
      distanceM: 5000,
      points: [
        { lat: -6.9688, lon: 107.6283, cumDurationS: 0, cumDistanceM: 0, roadName: 'Asal' },
        { lat: -6.9430, lon: 107.6190, cumDurationS: 300, cumDistanceM: 2500, roadName: 'Tengah' },
        { lat: -6.9177, lon: 107.6097, cumDurationS: 600, cumDistanceM: 5000, roadName: 'Tujuan' }
      ]
    };

    const places = routeSamplePlaces(route, 3);
    const hours = [
      makeHour(places[0].id, H13_UTC, { rainPct: 0, rainMm: 0 }),
      // places[1] sengaja tidak ada datanya
      makeHour(places[2].id, H13_UTC, { rainPct: null, rainMm: null })
    ];

    const segments = journey(route, H13_UTC, hours, { maxSamples: 3 });
    assert.equal(segments[0].hasForecast, true);
    assert.equal(segments[0].rainPct, 0);

    assert.equal(segments[1].hasForecast, false);
    assert.equal(segments[1].rainPct, null);
    assert.ok(segments[1].missingReason);

    assert.equal(segments[2].hasForecast, false);
    assert.equal(segments[2].rainPct, null);
    assert.ok(segments[2].missingReason);
  });

  it('membandingkan +0/+1/+2 jam memakai peluang tertinggi (bukan penjumlahan) dan tidak menobatkan cakupan tak lengkap sebagai terbaik', () => {
    const route = {
      id: 'compare-test',
      name: 'Telkom → Braga',
      zone: 'Asia/Jakarta',
      durationS: 600,
      distanceM: 5000,
      points: [
        { lat: -6.9688, lon: 107.6283, cumDurationS: 0, cumDistanceM: 0, roadName: 'Asal' },
        { lat: -6.9430, lon: 107.6190, cumDurationS: 300, cumDistanceM: 2500, roadName: 'Tengah' },
        { lat: -6.9177, lon: 107.6097, cumDurationS: 600, cumDistanceM: 5000, roadName: 'Tujuan' }
      ]
    };

    const places = routeSamplePlaces(route, 3);
    const hours = [
      // +0 jam (13:00): lengkap, peluang 30, 45, 40 -> puncak 45% (bukan 115%)
      makeHour(places[0].id, H13_UTC, { rainPct: 30, rainMm: 0.2 }),
      makeHour(places[1].id, H13_UTC, { rainPct: 45, rainMm: 0.8 }),
      makeHour(places[2].id, H13_UTC, { rainPct: 40, rainMm: 0.5 }),

      // +1 jam (14:00): TIDAK LENGKAP (titik 2 hilang), peluang 5 dan 10 -> tidak boleh menang!
      makeHour(places[0].id, H14_UTC, { rainPct: 5, rainMm: 0 }),
      makeHour(places[1].id, H14_UTC, { rainPct: 10, rainMm: 0 }),

      // +2 jam (15:00): lengkap, peluang 20, 25, 15 -> puncak 25% -> HARUS jadi terbaik!
      makeHour(places[0].id, H15_UTC, { rainPct: 20, rainMm: 0.1 }),
      makeHour(places[1].id, H15_UTC, { rainPct: 25, rainMm: 0.3 }),
      makeHour(places[2].id, H15_UTC, { rainPct: 15, rainMm: 0 })
    ];

    const comparison = compareDepartures(route, H13_UTC, hours, [0, 1, 2], { maxSamples: 3 });
    assert.equal(comparison.options.length, 3);

    const opt0 = comparison.options[0];
    const opt1 = comparison.options[1];
    const opt2 = comparison.options[2];

    assert.equal(opt0.peakRainPct, 45);
    assert.equal(opt0.complete, true);
    assert.equal(opt0.isBest, false);

    assert.equal(opt1.peakRainPct, 10);
    assert.equal(opt1.complete, false);
    assert.equal(opt1.validSamples, 2);
    assert.equal(opt1.totalSamples, 3);
    assert.equal(opt1.isBest, false);

    assert.equal(opt2.peakRainPct, 25);
    assert.equal(opt2.complete, true);
    assert.equal(opt2.isBest, true);
    assert.equal(comparison.bestOption.offsetHours, 2);
    assert.match(comparison.methodologyNote, /tertinggi/i);
    assert.match(comparison.methodologyNote, /bukan penjumlahan/i);
    assert.match(JOURNEY_LIMITATIONS, /profil mobil/i);
  });

  it('menggabungkan permintaan koordinat yang identik dan menyediakan fallback asal-tujuan bila rute gagal', () => {
    const dupRoute = {
      id: 'dup-coord',
      name: 'Uji Duplikat',
      zone: 'Asia/Jakarta',
      durationS: 300,
      distanceM: 100,
      points: [
        { lat: -6.9688, lon: 107.6283, cumDurationS: 0, cumDistanceM: 0, roadName: 'Titik A' },
        { lat: -6.9688, lon: 107.6283, cumDurationS: 150, cumDistanceM: 0, roadName: 'Titik A' },
        { lat: -6.9177, lon: 107.6097, cumDurationS: 300, cumDistanceM: 100, roadName: 'Titik B' }
      ]
    };

    const places = routeSamplePlaces(dupRoute, 3);
    assert.equal(places.length, 2); // dua koordinat sama digabung jadi satu permintaan

    const origin = { id: 'origin', name: 'Telkom University', lat: -6.96877, lon: 107.62833, zone: 'Asia/Jakarta' };
    const dest = { id: 'dest', name: 'Jalan Braga', lat: -6.9177, lon: 107.6097, zone: 'Asia/Jakarta' };
    const fallback = fallbackOriginDestination(origin, dest, H13_UTC, [
      makeHour('origin', H13_UTC, { rainPct: 30, rainMm: 0.4 }),
      makeHour('dest', H13_UTC, { rainPct: 50, rainMm: 1.2 })
    ]);

    assert.equal(fallback.isFallback, true);
    assert.equal(fallback.segments.length, 2);
    assert.equal(fallback.segments[0].rainPct, 30);
    assert.equal(fallback.segments[1].rainPct, 50);
  });

  it('tidak menobatkan pilihan terbaik bila semua opsi memiliki cakupan tidak lengkap', () => {
    const route = {
      id: 'all-incomplete',
      name: 'Uji Tidak Lengkap',
      zone: 'Asia/Jakarta',
      durationS: 600,
      distanceM: 5000,
      points: [
        { lat: -6.9688, lon: 107.6283, cumDurationS: 0, cumDistanceM: 0, roadName: 'Asal' },
        { lat: -6.9177, lon: 107.6097, cumDurationS: 600, cumDistanceM: 5000, roadName: 'Tujuan' }
      ]
    };
    const places = routeSamplePlaces(route, 2);
    // Hanya titik asal yang punya data di semua jam
    const hours = [
      makeHour(places[0].id, H13_UTC, { rainPct: 10 }),
      makeHour(places[0].id, H14_UTC, { rainPct: 5 }),
      makeHour(places[0].id, H15_UTC, { rainPct: 15 })
    ];

    const comparison = compareDepartures(route, H13_UTC, hours, [0, 1, 2], { maxSamples: 2 });
    assert.equal(comparison.bestOption, null);
    assert.ok(comparison.options.every((o) => o.isBest === false && o.complete === false));
    assert.match(comparison.summaryNote, /tidak ada pilihan yang dinobatkan terbaik/i);
  });

  it('rute asli data/route.json melintasi pergantian jam dengan tepat (berangkat 13:52 WIB -> tiba ~14:06 WIB)', () => {
    const raw = fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8');
    const route = JSON.parse(raw);
    const places = routeSamplePlaces(route, 8);
    assert.ok(places.length <= 8 && places.length >= 2);

    const hours = [];
    for (const p of places) {
      hours.push(makeHour(p.id, H13_UTC, { rainPct: 10, rainMm: 0 }));
      hours.push(makeHour(p.id, H14_UTC, { rainPct: 75, rainMm: 3.5 }));
      hours.push(makeHour(p.id, H15_UTC, { rainPct: 20, rainMm: 0.2 }));
      hours.push(makeHour(p.id, H16_UTC, { rainPct: 15, rainMm: 0 }));
    }

    const depUtc = H13_UTC + 52 * MIN_MS; // 13:52 WIB
    const comparison = compareDepartures(route, depUtc, hours, [0, 1, 2], { maxSamples: 8 });
    const opt0 = comparison.options[0];
    assert.equal(opt0.complete, true);
    assert.equal(opt0.crossesHourBoundary, true);
    assert.equal(opt0.segments[0].intervalStartUtc, H13_UTC);
    assert.equal(opt0.segments[0].rainPct, 10);
    assert.equal(opt0.segments[opt0.segments.length - 1].intervalStartUtc, H14_UTC);
    assert.equal(opt0.segments[opt0.segments.length - 1].rainPct, 75);
    assert.equal(opt0.peakRainPct, 75);
    assert.equal(comparison.bestOption.offsetHours, 2); // 15:52->16:06 puncak 20%
  });

  it('initPlanner mengembalikan update({hours,places,view}) dan memanggil loadHours sekali tanpa panggilan ulang saat playback', async () => {
    const raw = fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8');
    const route = JSON.parse(raw);

    let loadCalls = 0;
    let receivedPlaces = [];
    const loadHours = async (places) => {
      loadCalls += 1;
      receivedPlaces = places;
      return places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 20 }));
    };

    const dummyRoot = {};
    const update = initPlanner(dummyRoot, dummyRoot, loadHours, { routeData: route });
    assert.equal(typeof update, 'function');

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(loadCalls, 1);
    assert.ok(receivedPlaces.length >= 2 && receivedPlaces.length <= 8);
    assert.ok(receivedPlaces.every((p) => p.id && p.name && typeof p.lat === 'number' && typeof p.lon === 'number' && p.zone));

    // Simulasikan 24 langkah playback time machine
    const places = [{ id: 'bandung', name: 'Bandung', lat: -6.9175, lon: 107.6191, zone: 'Asia/Jakarta' }];
    const hours = [makeHour('bandung', H13_UTC)];
    for (let step = 0; step < 24; step++) {
      update({
        hours,
        places,
        view: { placeId: 'bandung', atUtc: H13_UTC + step * HOUR_MS, layer: 'temp', playing: true, speed: 3 }
      });
    }

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(loadCalls, 1);
  });

  it('initPlanner beralih ke fallback asal-tujuan bila pemuatan rute gagal', async () => {
    let receivedPlaces = [];
    const loadHours = async (places) => {
      receivedPlaces = places;
      return places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 30 }));
    };

    const update = initPlanner(null, {}, loadHours, {
      fetchRoute: async () => {
        throw new Error('Simulasi rute gagal');
      }
    });
    assert.equal(typeof update, 'function');

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(receivedPlaces.length, 2);
    assert.match(receivedPlaces[0].name, /Telkom/i);
    assert.match(receivedPlaces[1].name, /Braga/i);
  });

  it('initPlanner menunda pengambilan data rute saat #perjalanan tersembunyi hingga event langit:page menampilkannya', async () => {
    const raw = fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8');
    const route = JSON.parse(raw);

    let routeFetchCalls = 0;
    let loadCalls = 0;
    const eventTarget = new EventTarget();
    const hiddenJourneyRoot = { hidden: true };

    const update = initPlanner(
      null,
      hiddenJourneyRoot,
      async (places) => {
        loadCalls += 1;
        return places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 25 }));
      },
      {
        eventTarget,
        fetchRoute: async () => {
          routeFetchCalls += 1;
          return route;
        }
      }
    );

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(routeFetchCalls, 0);
    assert.equal(loadCalls, 0);

    // Navigasi ke halaman lain tetap tidak memuat data rute
    eventTarget.dispatchEvent(new CustomEvent('langit:page', { detail: { page: 'aktivitas' } }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(routeFetchCalls, 0);
    assert.equal(loadCalls, 0);

    // Tampilkan halaman perjalanan + kirim langit:page
    hiddenJourneyRoot.hidden = false;
    eventTarget.dispatchEvent(new CustomEvent('langit:page', { detail: { page: 'perjalanan' } }));
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(routeFetchCalls, 1);
    assert.equal(loadCalls, 1);

    // Pindah keluar lalu kembali ke perjalanan tidak memicu fetch ganda
    hiddenJourneyRoot.hidden = true;
    eventTarget.dispatchEvent(new CustomEvent('langit:page', { detail: { page: 'jelajah' } }));
    hiddenJourneyRoot.hidden = false;
    eventTarget.dispatchEvent(new CustomEvent('langit:page', { detail: { page: 'perjalanan' } }));
    update({
      hours: [],
      places: [],
      view: { placeId: 'bandung', atUtc: H13_UTC, layer: 'tempC', playing: false, speed: 1 }
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(routeFetchCalls, 1);
    assert.equal(loadCalls, 1);
  });

  it('A1: prioritizeWindowReasons menampilkan penyebab kehilangan poin lebih dulu pada skor di bawah 100', () => {
    // 6 kriteria aktif, 5 lolos dan PM2.5 62,6 gagal <= 35 => skor 83,3
    const report = evaluateActivity(
      [
        makeHour('bandung', Date.parse('2026-12-23T00:00:00.000Z'), {
          rainPct: 2,
          feelsC: 23.1,
          windKmh: 2.2,
          rhPct: 66,
          pm25: 62.6
        })
      ],
      {
        placeId: 'bandung',
        zone: 'Asia/Jakarta',
        maxRainPct: 30,
        minFeelsC: 18,
        maxFeelsC: 30,
        maxWindKmh: 20,
        maxRhPct: 85,
        maxPm25: 35,
        daylightRange: [5, 18],
        mandatory: ['rainPct']
      },
      1
    );

    assert.equal(report.windows.length, 1);
    const win = report.windows[0];
    assert.equal(win.score, 83.3);

    const reasons = prioritizeWindowReasons(win, 3);
    assert.equal(reasons.length, 3);
    assert.equal(reasons[0].penalty, true);
    assert.equal(reasons[0].key, 'pm25');
    assert.match(reasons[0].text, /PM2\.5/i);
    assert.match(reasons[0].text, /62,6/);
    assert.match(reasons[0].text, /35/);
    assert.equal(reasons[1].penalty, false);
  });

  it('Aktivitas ke Peta: dispatchShowWeather mengirim event langit:show-weather dengan detail {placeId, atUtc} UTC ms', () => {
    const target = new EventTarget();
    const received = [];
    target.addEventListener('langit:show-weather', (e) => received.push(e.detail));

    const ok = dispatchShowWeather(target, 'bandung', H13_UTC);
    assert.equal(ok, true);
    assert.equal(received.length, 1);
    assert.deepEqual(received[0], { placeId: 'bandung', atUtc: H13_UTC });
    assert.equal(Number.isInteger(received[0].atUtc), true);

    assert.equal(dispatchShowWeather(target, '', H13_UTC), false);
    assert.equal(dispatchShowWeather(target, 'bandung', Number.NaN), false);
    assert.equal(received.length, 1);
  });

  it('mendukung zona asal (WIB) dan zona tiap sampel (WITA/WIT) pada rute lintas zona waktu', () => {
    const baliRoute = {
      id: 'valhalla-bwi-dps',
      name: 'Banyuwangi → Denpasar',
      summary: 'jalan dan feri',
      hasFerry: true,
      profile: 'car',
      profileLabel: 'Mobil + feri',
      distanceM: 135000,
      durationS: 14400, // 4 jam
      fetchedUtc: H13_UTC,
      zone: 'Asia/Jakarta',
      origin: { id: 'bwi', name: 'Banyuwangi', lat: -8.2192, lon: 114.3691, zone: 'Asia/Jakarta' },
      destination: { id: 'dps', name: 'Denpasar', lat: -8.6705, lon: 115.2126, zone: 'Asia/Makassar' },
      source: { provider: 'valhalla', name: 'Valhalla FOSSGIS dan OpenStreetMap', url: 'https://valhalla.openstreetmap.de/' },
      points: [
        { lat: -8.2192, lon: 114.3691, cumDurationS: 0, cumDistanceM: 0, roadName: 'Ketapang' },
        { lat: -8.1650, lon: 114.4350, cumDurationS: 3600, cumDistanceM: 12000, roadName: 'Selat Bali (Feri)' },
        { lat: -8.6705, lon: 115.2126, cumDurationS: 14400, cumDistanceM: 135000, roadName: 'Jalan Teuku Umar' }
      ]
    };

    const places = routeSamplePlaces(baliRoute, 3);
    const hours = [
      makeHour(places[0].id, H13_UTC, { rainPct: 15, zone: 'Asia/Jakarta' }),
      makeHour(places[1].id, H13_UTC + 2 * HOUR_MS, { rainPct: 30, zone: 'Asia/Makassar' }),
      makeHour(places[2].id, H13_UTC + 4 * HOUR_MS, { rainPct: 20, zone: 'Asia/Makassar' })
    ];

    assert.equal(resolveOriginZone(baliRoute, hours), 'Asia/Jakarta');
    const guessedOrigin = { ...baliRoute, origin: { ...baliRoute.origin, zone: 'Asia/Makassar' } };
    assert.equal(resolveOriginZone(guessedOrigin, hours), 'Asia/Jakarta');
    assert.match(JOURNEY_FERRY_NOTICE, /feri/i);

    const comparison = compareDepartures(baliRoute, H13_UTC, hours, [0], { maxSamples: 3 });
    const opt = comparison.options[0];
    assert.equal(opt.originZone, 'Asia/Jakarta');
    assert.equal(opt.destinationZone, 'Asia/Makassar');
    assert.equal(opt.crossesTimezone, true);
    assert.equal(opt.segments[0].zone, 'Asia/Jakarta');
    assert.equal(opt.segments[1].zone, 'Asia/Makassar');
    assert.equal(opt.segments[2].zone, 'Asia/Makassar');
  });

  it('picker onRoute menolak Error aman saat routing gagal tanpa membuat rute palsu atau kembali ke Telkom', async () => {
    let pickerCbs = null;
    let loadHoursCalls = 0;

    initPlanner(
      null,
      { hidden: true },
      async (places) => {
        loadHoursCalls += 1;
        return places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 20 }));
      },
      {
        initRoutePicker: (_root, cbs) => {
          pickerCbs = cbs;
          return { set() {} };
        },
        fetchDrivingRoute: async () => {
          throw new Error('Tidak ditemukan jalur mobil atau feri yang tersambung.');
        }
      }
    );

    assert.ok(pickerCbs && typeof pickerCbs.onRoute === 'function');
    const origin = { id: 'o1', name: 'Kupang', lat: -10.1772, lon: 123.607, zone: 'Asia/Makassar' };
    const dest = { id: 'd1', name: 'Jayapura', lat: -2.5337, lon: 140.7181, zone: 'Asia/Jayapura' };

    await assert.rejects(
      () => pickerCbs.onRoute(origin, dest),
      /Tidak ditemukan jalur mobil atau feri/
    );
    assert.equal(loadHoursCalls, 0);
  });

  it('rute/cuaca lama tidak menimpa rute baru dan geometri tetap tampil ketika cuaca gagal', async () => {
    let pickerCbs = null;
    const signals = [];
    const renderedRoutes = [];

    const routeA = {
      id: 'valhalla-a',
      name: 'Bandung → Garut',
      summary: 'jaringan jalan',
      hasFerry: false,
      profile: 'car',
      profileLabel: 'Mobil',
      distanceM: 60000,
      durationS: 5400,
      fetchedUtc: H13_UTC,
      zone: 'Asia/Jakarta',
      origin: { id: 'bdg', name: 'Bandung', lat: -6.9175, lon: 107.6191, zone: 'Asia/Jakarta' },
      destination: { id: 'grt', name: 'Garut', lat: -7.2279, lon: 107.9087, zone: 'Asia/Jakarta' },
      source: { provider: 'valhalla', name: 'Valhalla FOSSGIS dan OpenStreetMap', url: 'https://valhalla.openstreetmap.de/' },
      points: [
        { lat: -6.9175, lon: 107.6191, cumDurationS: 0, cumDistanceM: 0, roadName: 'Bandung' },
        { lat: -7.2279, lon: 107.9087, cumDurationS: 5400, cumDistanceM: 60000, roadName: 'Garut' }
      ]
    };

    const routeB = {
      id: 'valhalla-b',
      name: 'Makassar → Parepare',
      summary: 'jaringan jalan',
      hasFerry: false,
      profile: 'car',
      profileLabel: 'Mobil',
      distanceM: 150000,
      durationS: 10800,
      fetchedUtc: H13_UTC,
      zone: 'Asia/Makassar',
      origin: { id: 'mks', name: 'Makassar', lat: -5.1477, lon: 119.4327, zone: 'Asia/Makassar' },
      destination: { id: 'pre', name: 'Parepare', lat: -4.0135, lon: 119.6255, zone: 'Asia/Makassar' },
      source: { provider: 'valhalla', name: 'Valhalla FOSSGIS dan OpenStreetMap', url: 'https://valhalla.openstreetmap.de/' },
      points: [
        { lat: -5.1477, lon: 119.4327, cumDurationS: 0, cumDistanceM: 0, roadName: 'Makassar' },
        { lat: -4.0135, lon: 119.6255, cumDurationS: 10800, cumDistanceM: 150000, roadName: 'Parepare' }
      ]
    };

    let resolveRouteA;
    const fakeL = {
      map: () => ({ fitBounds() {}, invalidateSize() {}, remove() {}, on() { return this; } }),
      control: { zoom: () => ({ addTo() { return this; } }) },
      tileLayer: () => ({ on() { return this; }, addTo() { return this; } }),
      layerGroup: () => ({ addTo() { return this; }, addLayer() { return this; }, clearLayers() { return this; } }),
      polyline: (latlngs, opts) => {
        renderedRoutes.push({ latlngs, opts });
        return { bindTooltip() { return this; }, on() { return this; } };
      },
      divIcon: (opts) => opts,
      marker: () => ({
        addTo() { return this; },
        bindTooltip() { return this; },
        on() { return this; },
        setLatLng() { return this; },
        setIcon() { return this; },
        setZIndexOffset() { return this; }
      })
    };

    const eventTarget = new EventTarget();
    const root = { hidden: false };

    initPlanner(
      null,
      root,
      async (places) => {
        // Simulasikan cuaca gagal untuk routeB agar menguji tampilan geometri saja
        if (places[0]?.id?.startsWith('valhalla-b')) {
          throw new Error('Open-Meteo sementara sibuk');
        }
        return places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 10 }));
      },
      {
        L: fakeL,
        eventTarget,
        routeData: routeA,
        initRoutePicker: (_r, cbs) => {
          pickerCbs = cbs;
          return { set() {} };
        },
        fetchDrivingRoute: async (origin, _dest, { signal }) => {
          signals.push(signal);
          if (origin.id === 'bdg') {
            return new Promise((resolve) => { resolveRouteA = () => resolve(routeA); });
          }
          return routeB;
        }
      }
    );

    await new Promise((r) => setTimeout(r, 15));
    renderedRoutes.length = 0;

    // Mulai permintaan lambat A, lalu segera timpa dengan permintaan cepat B
    const pA = pickerCbs.onRoute(routeA.origin, routeA.destination);
    const pB = pickerCbs.onRoute(routeB.origin, routeB.destination);
    await pB;

    // Permintaan A harus sudah dibatalkan via AbortSignal
    assert.equal(signals[0].aborted, true);
    // Geometri routeB (Makassar -> Parepare) tetap tergambar meski cuaca gagal!
    assert.ok(renderedRoutes.some((p) => p.latlngs[0][0] === routeB.origin.lat));
    const countAfterB = renderedRoutes.length;

    // Selesaikan promise A terlambat -> tidak boleh menimpa routeB
    resolveRouteA();
    await pA;
    assert.equal(renderedRoutes.length, countAfterB);
  });
});
