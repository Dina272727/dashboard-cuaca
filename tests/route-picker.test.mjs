import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoords, inIndonesia, zoneFor, coordPlace, localMatches, validateRoute } from '../src/route-picker.mjs';

test('parseCoords menerima titik desimal, spasi, titik koma dengan koma desimal dan minus unicode', () => {
  assert.deepEqual(parseCoords('-6.9175, 107.6191'), { lat: -6.9175, lon: 107.6191 });
  assert.deepEqual(parseCoords('  -6.9175 107.6191 '), { lat: -6.9175, lon: 107.6191 });
  assert.deepEqual(parseCoords('−6,9175; 107,6191'), { lat: -6.9175, lon: 107.6191 });
  assert.equal(parseCoords('Bandung'), null);
  assert.equal(parseCoords('-6,9 107,6'), null, 'koma desimal tanpa titik koma ambigu');
  assert.equal(parseCoords('-6.9'), null);
  assert.equal(parseCoords('95, 200'), null, 'di luar rentang lintang/bujur');
});

test('inIndonesia memakai kotak batas wilayah Indonesia', () => {
  assert.ok(inIndonesia(-6.9175, 107.6191));
  assert.ok(inIndonesia(-2.53, 140.72));
  assert.ok(inIndonesia(5.55, 95.32), 'Banda Aceh');
  assert.ok(!inIndonesia(35.68, 139.69), 'Tokyo');
  assert.ok(!inIndonesia(-33.87, 151.21), 'Sydney');
});

test('zoneFor memperkirakan WIB, WITA dan WIT dari bujur', () => {
  assert.equal(zoneFor(107.6), 'Asia/Jakarta');
  assert.equal(zoneFor(115.2), 'Asia/Makassar');
  assert.equal(zoneFor(114.397), 'Asia/Jakarta', 'Pelabuhan Ketapang, Banyuwangi');
  assert.equal(zoneFor(114.436), 'Asia/Makassar', 'Pelabuhan Gilimanuk, Bali');
  assert.equal(zoneFor(119.4), 'Asia/Makassar');
  assert.equal(zoneFor(128.2), 'Asia/Jayapura');
});

test('coordPlace membuat Place eksplisit dengan id stabil', () => {
  const p = coordPlace(-6.96877, 107.62833);
  assert.deepEqual(p, { id: 'xy:-6.9688,107.6283', name: 'Titik −6,96877; 107,62833', lat: -6.96877, lon: 107.62833, zone: 'Asia/Jakarta', region: 'Koordinat masukan' });
});

test('localMatches mencari kota dan kampus tanpa jaringan, tak peka huruf besar', () => {
  assert.deepEqual(localMatches('band').map(p => p.id), ['bandung']);
  assert.deepEqual(localMatches('TELKOM').map(p => p.id), ['telkom']);
  assert.deepEqual(localMatches('a').length, 0, 'minimal dua huruf');
});

test('validateRoute menolak isian kosong, titik sama dan luar Indonesia', () => {
  const a = { id: 'a', name: 'A', lat: -6.9, lon: 107.6, zone: 'Asia/Jakarta' };
  const b = { id: 'b', name: 'B', lat: -6.2, lon: 106.8, zone: 'Asia/Jakarta' };
  assert.deepEqual(validateRoute(null, b), { field: 'origin', message: 'Pilih asal dari saran atau masukkan koordinat.' });
  assert.deepEqual(validateRoute(a, null), { field: 'destination', message: 'Pilih tujuan dari saran atau masukkan koordinat.' });
  assert.equal(validateRoute(a, { ...a, id: 'c', lat: -6.9001 }).message, 'Asal dan tujuan terlalu dekat (di bawah 200 m).');
  assert.equal(validateRoute(a, { ...b, lat: 35.6, lon: 139.7 }).field, 'destination');
  assert.equal(validateRoute(a, b), null);
});
