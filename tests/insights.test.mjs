import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, describe, EXTREMES } from '../src/insights.mjs';

const T = iso => Date.parse(iso);
const at = T('2026-12-21T07:00Z'); // 14.00 WIB
const places = [
  { id: 'bdg', name: 'Bandung', zone: 'Asia/Jakarta' },
  { id: 'jkt', name: 'Jakarta', zone: 'Asia/Jakarta' },
  { id: 'sby', name: 'Surabaya', zone: 'Asia/Jakarta' },
];
const H = (placeId, v) => ({ placeId, validUtc: at, tempC: null, pm25: null, ...v });
const view = { placeId: 'bdg', atUtc: at };

test('rank menyebut seri bersama dan memisahkan lokasi tanpa data', () => {
  const hours = [H('bdg', { tempC: 27.7 }), H('jkt', { tempC: 31.2 }), H('sby', { tempC: 31.2 })];
  const r = rank(hours, places, view, 'tempC', 'desc');
  assert.deepEqual(r.leaders, ['jkt', 'sby']);
  assert.deepEqual(r.trailers, ['bdg']);
  assert.equal(r.valid, 3);
  assert.equal(r.total, 3);
  const r2 = rank([H('bdg', { tempC: 20 }), H('jkt', { tempC: 22 })], places, view, 'tempC', 'asc');
  assert.deepEqual(r2.entries.map(e => e.placeId), ['bdg', 'jkt']);
  assert.deepEqual(r2.missing, ['sby']);
  assert.equal(r2.valid, 2);
});

test('describe membuat kalimat selisih deterministik dengan frasa lokasi terpantau', () => {
  const hours = [H('bdg', { tempC: 27.7 }), H('jkt', { tempC: null }), H('sby', { tempC: 31.2 })];
  const ins = describe(rank(hours, places, view, 'tempC', 'desc'), places, 'Asia/Jakarta');
  assert.equal(ins[0].text, 'Pada 14.00 WIB, suhu tertinggi di antara 2 dari 3 lokasi terpantau ada di Surabaya (31,2 °C).');
  assert.equal(ins[1].text, 'Pada 14.00 WIB, Surabaya diprakirakan 3,5 °C lebih hangat daripada Bandung.');
  assert.deepEqual(ins[1].placeIds, ['sby', 'bdg']);
  assert.equal(ins[1].atUtc, at);
});

test('seri disebut bersama, satu lokasi valid menonaktifkan klaim perbandingan', () => {
  const tie = describe(rank([H('bdg', { tempC: 30 }), H('jkt', { tempC: 30 }), H('sby', { tempC: 25 })], places, view, 'tempC', 'desc'), places, 'Asia/Jakarta');
  assert.match(tie[0].text, /ada di Bandung dan Jakarta \(30,0 °C\)/);
  assert.match(tie[1].text, /Bandung dan Jakarta diprakirakan 5,0 °C lebih hangat daripada Surabaya/);

  const one = describe(rank([H('bdg', { pm25: 12 })], places, view, 'pm25', 'desc'), places, 'Asia/Jakarta');
  assert.equal(one.length, 1);
  assert.equal(one[0].text, 'Pada 14.00 WIB, hanya 1 dari 3 lokasi terpantau yang memiliki data PM2.5, jadi perbandingan tidak dibuat.');

  const none = describe(rank([], places, view, 'pm25', 'desc'), places, 'Asia/Jakarta');
  assert.equal(none[0].text, 'Pada 14.00 WIB, belum ada data PM2.5 di lokasi terpantau.');

  const allSame = describe(rank([H('bdg', { tempC: 30 }), H('jkt', { tempC: 30 })], places, view, 'tempC', 'desc'), places, 'Asia/Jakarta');
  assert.equal(allSame.length, 1, 'semua seri tidak menghasilkan kalimat selisih');
});

test('describe untuk urutan menaik dan PM2.5 memakai kata yang sesuai', () => {
  const hours = [H('bdg', { pm25: 8 }), H('jkt', { pm25: 30.25 }), H('sby', { pm25: 15 })];
  const low = describe(rank(hours, places, view, 'pm25', 'asc'), places, 'Asia/Jakarta');
  assert.equal(low[0].text, 'Pada 14.00 WIB, PM2.5 terendah di antara 3 dari 3 lokasi terpantau ada di Bandung (8,0 µg/m³).');
  assert.equal(low.length, 1, 'kalimat selisih hanya dari urutan menurun');
  const high = describe(rank(hours, places, view, 'pm25', 'desc'), places, 'Asia/Jakarta');
  assert.equal(high[1].text, 'Pada 14.00 WIB, PM2.5 di Jakarta diprakirakan 22,3 µg/m³ lebih tinggi daripada di Bandung.');
});

test('EXTREMES mencakup enam ekstrem yang diminta', () => {
  assert.deepEqual(EXTREMES.map(e => `${e.metric}:${e.order}`),
    ['tempC:desc', 'tempC:asc', 'rainMm:desc', 'windKmh:desc', 'pm25:desc', 'pm25:asc']);
});

test('selisih persen ditulis poin persen dan nama variabel huruf kecil di tengah kalimat', () => {
  const hours = [H('bdg', { rainPct: 10 }), H('jkt', { rainPct: 37 })];
  const ins = describe(rank(hours, places, view, 'rainPct', 'desc'), places, 'Asia/Jakarta');
  assert.equal(ins[1].text, 'Pada 14.00 WIB, peluang hujan di Jakarta diprakirakan 27,0 poin persen lebih tinggi daripada di Bandung.');
});
