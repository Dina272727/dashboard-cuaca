import test from 'node:test';
import assert from 'node:assert/strict';
import { compare, toggleSelection, valueAt, localParts, hourOf } from '../src/compare.mjs';

const T = iso => Date.parse(iso);
const H = (placeId, iso, v) => ({ placeId, validUtc: T(iso), tempC: null, pm25: null, ...v });

test('toggleSelection menambah, menghapus, menolak duplikat dan pilihan kelima', () => {
  assert.deepEqual(toggleSelection(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleSelection(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(toggleSelection(['a', 'b', 'c', 'd'], 'e'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(toggleSelection(['a', 'a', 'b'], 'c'), ['a', 'b', 'c']);
});

test('valueAt menggabungkan rekaman cuaca dan udara, nol tetap nilai sah', () => {
  const hours = [
    H('bdg', '2026-12-21T07:00Z', { tempC: 0 }),
    H('bdg', '2026-12-21T07:00Z', { pm25: 12.5 }),
  ];
  assert.equal(valueAt(hours, 'bdg', T('2026-12-21T07:00Z'), 'tempC'), 0);
  assert.equal(valueAt(hours, 'bdg', T('2026-12-21T07:00Z'), 'pm25'), 12.5);
  assert.equal(valueAt(hours, 'bdg', T('2026-12-21T07:30Z'), 'pm25'), 12.5, 'dibulatkan ke jam');
  assert.equal(valueAt(hours, 'bdg', T('2026-12-21T08:00Z'), 'tempC'), null);
  assert.equal(hourOf(T('2026-12-21T07:59Z')), T('2026-12-21T07:00Z'));
});

test('localParts: 16.00 UTC = 23.00 WIB, 00.00 WITA dan 01.00 WIT tanggal berikutnya', () => {
  const at = T('2026-12-21T16:00Z');
  assert.deepEqual(localParts(at, 'Asia/Jakarta'), { dateKey: '2026-12-21', time: '23.00', zoneName: 'WIB' });
  assert.deepEqual(localParts(at, 'Asia/Makassar'), { dateKey: '2026-12-22', time: '00.00', zoneName: 'WITA' });
  assert.deepEqual(localParts(at, 'Asia/Jayapura'), { dateKey: '2026-12-22', time: '01.00', zoneName: 'WIT' });
});

test('compare menyelaraskan waktu UTC lintas zona dan menghitung selisih terhadap kota pertama', () => {
  const at = T('2026-12-21T16:00Z');
  const hours = [
    H('jkt', '2026-12-21T16:00Z', { tempC: 27.7 }),
    H('jyp', '2026-12-21T16:00Z', { tempC: 31.2 }),
    H('mks', '2026-12-21T16:00Z', { tempC: null }),
    H('jyp', '2026-12-21T17:00Z', { tempC: 99 }),
  ];
  const c = compare(hours, { atUtc: at, selectedIds: ['jkt', 'jyp', 'mks'] }, 'tempC');
  assert.equal(c.refId, 'jkt');
  assert.deepEqual(c.rows.map(r => [r.placeId, r.value]), [['jkt', 27.7], ['jyp', 31.2], ['mks', null]]);
  assert.equal(c.rows[0].diff, 0);
  assert.ok(Math.abs(c.rows[1].diff - 3.5) < 1e-9);
  assert.equal(c.rows[2].diff, null);
  assert.deepEqual(c.ranked, ['jyp', 'jkt'], 'nilai kosong tidak diperingkat');
  assert.deepEqual(c.missing, ['mks']);
  assert.equal(c.canCompare, true);
});

test('compare membuang duplikat, membatasi empat lokasi, dan butuh dua nilai untuk membandingkan', () => {
  const at = T('2026-12-21T05:00Z');
  const hours = [H('a', '2026-12-21T05:00Z', { tempC: 20 })];
  const c = compare(hours, { atUtc: at, selectedIds: ['a', 'a', 'b', 'c', 'd', 'e'] }, 'tempC');
  assert.deepEqual(c.rows.map(r => r.placeId), ['a', 'b', 'c', 'd']);
  assert.equal(c.canCompare, false);
});

test('compare dengan acuan kosong tidak membuat selisih palsu', () => {
  const at = T('2026-12-21T05:00Z');
  const hours = [H('b', '2026-12-21T05:00Z', { tempC: 20 })];
  const c = compare(hours, { atUtc: at, selectedIds: ['a', 'b'] }, 'tempC');
  assert.equal(c.rows[1].diff, null);
});
