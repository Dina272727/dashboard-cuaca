import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MISSING_RAIN_COLOR,
  RAIN_BANDS,
  buildColoredRouteSegments,
  computePlaybackSpeed,
  createRouteMap,
  interpolateRouteAtTime,
  pinSideFor,
  rainStyleFor,
  shortPlaceLabel
} from '../src/route-map.mjs';
import { journey, routeSamplePlaces } from '../src/journey.mjs';

const HOUR_MS = 3_600_000;
const H13_UTC = Date.parse('2026-12-22T06:00:00.000Z');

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
    rainPct: 15,
    rainMm: 0.1,
    windKmh: 10,
    windDeg: 180,
    pm25: 20,
    code: 3,
    ...overrides
  };
}

function makeFakeLeaflet() {
  const calls = {
    mapCreated: 0,
    tileLayers: [],
    polylines: [],
    markers: [],
    invalidateSize: 0,
    fitBounds: 0,
    clearedLayers: 0,
    vehicleSetLatLng: []
  };

  function makeLayerGroup() {
    const layers = [];
    return {
      addTo() { return this; },
      addLayer(l) { layers.push(l); return this; },
      clearLayers() { layers.length = 0; calls.clearedLayers += 1; return this; },
      getLayers() { return layers; }
    };
  }

  const L = {
    calls,
    map() {
      calls.mapCreated += 1;
      return {
        fitBounds() { calls.fitBounds += 1; return this; },
        invalidateSize() { calls.invalidateSize += 1; return this; },
        remove() {},
        on() { return this; }
      };
    },
    control: {
      zoom() {
        return { addTo() { return this; } };
      }
    },
    tileLayer(url, opts) {
      const listeners = {};
      calls.tileLayers.push({ url, opts });
      return {
        on(evt, fn) { listeners[evt] = fn; return this; },
        addTo() { return this; },
        emit(evt) { listeners[evt]?.(); }
      };
    },
    layerGroup() {
      return makeLayerGroup();
    },
    polyline(latlngs, opts) {
      const obj = { latlngs, opts, addTo() { return this; }, bindTooltip() { return this; }, on() { return this; } };
      calls.polylines.push(obj);
      return obj;
    },
    divIcon(opts) {
      return { ...opts, __isDivIcon: true };
    },
    marker(latlng, opts) {
      const classes = new Set();
      const pinEl = {
        classes,
        classList: {
          toggle(name, force) {
            if (force) classes.add(name);
            else classes.delete(name);
          }
        }
      };
      const obj = {
        latlng,
        opts,
        zIndexOffset: opts?.zIndexOffset ?? 0,
        pinClasses: classes,
        addTo() { return this; },
        bindTooltip() { return this; },
        on() { return this; },
        getElement() {
          return { querySelector: () => pinEl };
        },
        setLatLng(next) {
          obj.latlng = next;
          calls.vehicleSetLatLng.push(next);
          return obj;
        },
        setIcon(nextIcon) {
          obj.opts.icon = nextIcon;
          return obj;
        },
        setZIndexOffset(z) {
          obj.zIndexOffset = z;
          return obj;
        }
      };
      calls.markers.push(obj);
      return obj;
    }
  };

  return L;
}

describe('src/route-map.mjs — segmen warna hujan, interpolasi waktu tempuh, dan kontrol Leaflet', () => {
  it('memetakan warna peluang hujan ke rentang yang tepat dan memisahkan data kosong', () => {
    assert.equal(rainStyleFor(0, true).id, 'low');
    assert.equal(rainStyleFor(19, true).id, 'low');
    assert.equal(rainStyleFor(20, true).id, 'mid');
    assert.equal(rainStyleFor(49, true).id, 'mid');
    assert.equal(rainStyleFor(50, true).id, 'high');
    assert.equal(rainStyleFor(74, true).id, 'high');
    assert.equal(rainStyleFor(75, true).id, 'very-high');
    assert.equal(rainStyleFor(100, true).id, 'very-high');

    const missing = rainStyleFor(null, false);
    assert.equal(missing.id, 'missing');
    assert.equal(missing.color, MISSING_RAIN_COLOR);
    assert.equal(missing.dashed, true);
    assert.equal(RAIN_BANDS.length, 4);
  });

  it('membagi geometri data/route.json menjadi segmen berwarna berkesinambungan tanpa celah', () => {
    const route = JSON.parse(fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8'));
    const places = routeSamplePlaces(route, 8);
    const rainValues = [10, 15, 35, 55, 80, null, 25, 10];
    const hours = places.map((p, idx) =>
      makeHour(p.id, H13_UTC, { rainPct: rainValues[idx] })
    );
    const segments = journey(route, H13_UTC, hours, { maxSamples: 8 });
    const colored = buildColoredRouteSegments(route, segments);

    assert.equal(colored.length, segments.length);
    assert.equal(colored[0].startS, 0);
    assert.equal(colored[colored.length - 1].endS, route.durationS);
    assert.equal(colored[0].color, rainStyleFor(10, true).color);
    assert.equal(colored[4].color, rainStyleFor(80, true).color);
    assert.equal(colored[5].dashed, true);
    assert.equal(colored[5].color, MISSING_RAIN_COLOR);

    // Pastikan setiap segmen menyambung mulus ke segmen berikutnya (titik akhir === titik awal berikutnya)
    for (let i = 1; i < colored.length; i++) {
      const prevEnd = colored[i - 1].latlngs[colored[i - 1].latlngs.length - 1];
      const currStart = colored[i].latlngs[0];
      assert.ok(Math.abs(prevEnd[0] - currStart[0]) < 1e-5);
      assert.ok(Math.abs(prevEnd[1] - currStart[1]) < 1e-5);
    }
  });

  it('menginterpolasi posisi kendaraan berdasarkan waktu tempuh kumulatif sebenarnya (bukan indeks seragam)', () => {
    const route = {
      id: 'uneven',
      durationS: 1000,
      distanceM: 5000,
      points: [
        { lat: -6.97, lon: 107.63, cumDurationS: 0, cumDistanceM: 0, roadName: 'Ruas Lambat' },
        { lat: -6.96, lon: 107.62, cumDurationS: 800, cumDistanceM: 1000, roadName: 'Ruas Lambat' },
        { lat: -6.92, lon: 107.60, cumDurationS: 1000, cumDistanceM: 5000, roadName: 'Ruas Cepat' }
      ]
    };

    const atStart = interpolateRouteAtTime(route, 0);
    assert.equal(atStart.lat, -6.97);
    assert.equal(atStart.progress, 0);

    // Pada t=400s (setengah ruas lambat 0..800s), posisi harus tepat di tengah titik 0 dan 1
    const at400 = interpolateRouteAtTime(route, 400);
    assert.ok(Math.abs(at400.lat - -6.965) < 1e-5);
    assert.ok(Math.abs(at400.lon - 107.625) < 1e-5);
    assert.equal(at400.roadName, 'Ruas Lambat');
    assert.ok(Math.abs(at400.progress - 0.4) < 1e-6);

    // Pada t=900s (setengah ruas cepat 800..1000s), posisi harus tepat di tengah titik 1 dan 2
    const at900 = interpolateRouteAtTime(route, 900);
    assert.ok(Math.abs(at900.lat - -6.94) < 1e-5);
    assert.equal(at900.roadName, 'Ruas Cepat');

    const atEnd = interpolateRouteAtTime(route, 9999);
    assert.equal(atEnd.lat, -6.92);
    assert.equal(atEnd.elapsedS, 1000);
    assert.equal(atEnd.progress, 1);
  });

  it('memasang Leaflet dengan atribusi OSM valid, menunda hingga mount(), serta mendukung seek/invalidateSize/pause', () => {
    const fakeL = makeFakeLeaflet();
    const route = JSON.parse(fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8'));
    const places = routeSamplePlaces(route, 8);
    const hours = places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 30 }));
    const segments = journey(route, H13_UTC, hours, { maxSamples: 8 });

    const frames = [];
    const ctrl = createRouteMap({}, {
      L: fakeL,
      reducedMotion: true,
      onFrame: (f) => frames.push(f)
    });

    // Sebelum mount(), Leaflet dan tile OSM tidak boleh dibuat
    assert.equal(fakeL.calls.mapCreated, 0);
    assert.equal(fakeL.calls.tileLayers.length, 0);

    assert.equal(ctrl.mount(), true);
    assert.equal(fakeL.calls.mapCreated, 1);
    assert.equal(fakeL.calls.tileLayers.length, 1);
    assert.match(fakeL.calls.tileLayers[0].opts.attribution, /OpenStreetMap/i);

    ctrl.setData(route, segments, { fit: true });
    // Casing polyline + 8 colored polylines = 9 polylines
    assert.equal(fakeL.calls.polylines.length, 9);
    assert.ok(fakeL.calls.fitBounds >= 1);

    ctrl.seek(route.durationS / 2);
    assert.ok(fakeL.calls.vehicleSetLatLng.length >= 1);
    assert.ok(Math.abs(frames[frames.length - 1].progress - 0.5) < 0.01);

    ctrl.invalidateSize(true);
    assert.equal(fakeL.calls.invalidateSize, 1);

    ctrl.play();
    assert.equal(ctrl.isPlaying(), true);
    ctrl.pause();
    assert.equal(ctrl.isPlaying(), false);
    ctrl.destroy();
  });

  it('menjaga penempatan sisi pin dan menandai pin aktif/dilewati saat kendaraan melintasi seluruh segmen', () => {
    assert.equal(pinSideFor(0, 8), 'left');
    assert.equal(pinSideFor(1, 8), 'above');
    assert.equal(pinSideFor(2, 8), 'below');
    assert.equal(pinSideFor(7, 8), 'right');

    const fakeL = makeFakeLeaflet();
    const route = JSON.parse(fs.readFileSync(new URL('../data/route.json', import.meta.url), 'utf8'));
    const places = routeSamplePlaces(route, 8);
    const hours = places.map((p) => makeHour(p.id, H13_UTC, { rainPct: 40 }));
    const segments = journey(route, H13_UTC, hours, { maxSamples: 8 });

    const ctrl = createRouteMap({}, { L: fakeL, reducedMotion: true });
    ctrl.mount();
    ctrl.setData(route, segments, { fit: true });

    // 8 sample markers dibuat sebelum 1 vehicle marker
    const sampleMarkers = fakeL.calls.markers.slice(0, 8);
    const vehicleMarker = fakeL.calls.markers[8];
    assert.equal(vehicleMarker.zIndexOffset, 1000);

    // Di awal (t=0): pin 0 aktif & sedang dilewati kendaraan
    assert.equal(sampleMarkers[0].pinClasses.has('pln-pin-active'), true);
    assert.equal(sampleMarkers[0].pinClasses.has('pln-pin-passing'), true);
    assert.equal(sampleMarkers[0].zIndexOffset, 650);
    assert.equal(sampleMarkers[7].pinClasses.has('pln-pin-active'), false);

    // Pindahkan kendaraan ke akhir rute (Braga): pin 7 aktif & passing, pin 0 nonaktif
    ctrl.seek(route.durationS);
    assert.equal(sampleMarkers[0].pinClasses.has('pln-pin-active'), false);
    assert.equal(sampleMarkers[0].pinClasses.has('pln-pin-passing'), false);
    assert.equal(sampleMarkers[7].pinClasses.has('pln-pin-active'), true);
    assert.equal(sampleMarkers[7].pinClasses.has('pln-pin-passing'), true);
    assert.equal(sampleMarkers[7].zIndexOffset, 650);

    ctrl.destroy();
  });

  it('memakai label asal/tujuan dinamis, kecepatan adaptif, dan menampilkan geometri saat cuaca kosong', () => {
    assert.equal(shortPlaceLabel('Telkom University (Sukapura)', 'Asal'), 'Telkom University');
    assert.equal(shortPlaceLabel('Jalan Braga, Bandung', 'Tujuan'), 'Jalan Braga');
    assert.equal(shortPlaceLabel('', 'Asal'), 'Asal');

    assert.equal(computePlaybackSpeed(843), 60);
    assert.ok(computePlaybackSpeed(14400) >= 900);

    const fakeL = makeFakeLeaflet();
    const customRoute = {
      id: 'valhalla-dps-ubud',
      name: 'Denpasar → Ubud',
      durationS: 3600,
      distanceM: 28000,
      origin: { name: 'Denpasar, Bali', lat: -8.6705, lon: 115.2126 },
      destination: { name: 'Ubud, Gianyar', lat: -8.5069, lon: 115.2625 },
      points: [
        { lat: -8.6705, lon: 115.2126, cumDurationS: 0, cumDistanceM: 0, roadName: 'Denpasar' },
        { lat: -8.5069, lon: 115.2625, cumDurationS: 3600, cumDistanceM: 28000, roadName: 'Ubud' }
      ]
    };

    const ctrl = createRouteMap({}, { L: fakeL, reducedMotion: true });
    ctrl.mount();

    // Geometri saja (tanpa prakiraan cuaca)
    const emptySegs = journey(customRoute, H13_UTC, [], { maxSamples: 4 });
    ctrl.setData(customRoute, emptySegs, { fit: true });

    const pinHtmls = fakeL.calls.markers.slice(0, 4).map((m) => m.opts.icon.html);
    assert.match(pinHtmls[0], /Denpasar/);
    assert.doesNotMatch(pinHtmls[0], /Telkom/);
    assert.match(pinHtmls[3], /Ubud/);
    assert.doesNotMatch(pinHtmls[3], /Braga/);
    assert.ok(fakeL.calls.polylines.some((p) => p.opts.color === MISSING_RAIN_COLOR && p.opts.dashArray));

    ctrl.destroy();
  });
});
