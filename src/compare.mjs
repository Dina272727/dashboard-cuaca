// Perbandingan kota (T4) dan helper bersama untuk charts/insights.
// Semua waktu dalam epoch milidetik UTC; label mengikuti zona IANA lokasi.

export const MAX_SELECTED = 4;
const HOUR = 3600e3;

export const METRICS = {
  tempC: { label: 'Suhu', unit: '°C', more: 'lebih hangat' },
  feelsC: { label: 'Suhu terasa', unit: '°C', more: 'lebih hangat' },
  rhPct: { label: 'Kelembapan', unit: '%' },
  rainPct: { label: 'Peluang hujan', unit: '%' },
  rainMm: { label: 'Curah hujan', unit: 'mm' },
  windKmh: { label: 'Kecepatan angin', unit: 'km/jam' },
  pm25: { label: 'PM2.5', unit: 'µg/m³' },
};

export const hourOf = ms => Math.floor(ms / HOUR) * HOUR;

// Indeks per array hours (di-cache), supaya playback tidak memindai ulang data.
const indexCache = new WeakMap();
function indexOf(hours) {
  let idx = indexCache.get(hours);
  if (idx) return idx;
  const byKey = new Map();
  const times = new Set();
  for (const h of hours) {
    const t = hourOf(h.validUtc);
    const key = `${h.placeId}|${t}`;
    const merged = byKey.get(key);
    if (!merged) byKey.set(key, { ...h });
    else for (const k in h) if (merged[k] == null) merged[k] = h[k];
    times.add(t);
  }
  idx = { byKey, times: [...times].sort((a, b) => a - b) };
  indexCache.set(hours, idx);
  return idx;
}

export const allTimes = hours => indexOf(hours).times;

export function valueAt(hours, placeId, atUtc, metric) {
  const v = indexOf(hours).byKey.get(`${placeId}|${hourOf(atUtc)}`)?.[metric];
  return Number.isFinite(v) ? v : null;
}

const fmtCache = new Map();
function fmt(zone, kind) {
  const key = zone + kind;
  if (!fmtCache.has(key)) {
    fmtCache.set(key, kind === 'date'
      ? new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      : kind === 'long'
        ? new Intl.DateTimeFormat('id-ID', { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
        : new Intl.DateTimeFormat('id-ID', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }));
  }
  return fmtCache.get(key);
}

export function localParts(ms, zone) {
  const p = Object.fromEntries(fmt(zone, 'time').formatToParts(ms).map(x => [x.type, x.value]));
  return { dateKey: fmt(zone, 'date').format(ms), time: `${p.hour}.${p.minute}`, zoneName: p.timeZoneName };
}

export const longDate = (ms, zone) => fmt(zone, 'long').format(ms);

const numFmt = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const formatNumber = v => (v == null ? '—' : numFmt.format(v));
export const formatValue = (v, metric) => (v == null ? 'tidak ada data' : `${numFmt.format(v)} ${METRICS[metric].unit}`);

export function toggleSelection(ids, id, max = MAX_SELECTED) {
  const unique = [...new Set(ids)];
  if (unique.includes(id)) return unique.filter(x => x !== id);
  return unique.length >= max ? unique : [...unique, id];
}

export function compare(hours, view, metric = 'tempC') {
  const ids = [...new Set(view.selectedIds)].slice(0, MAX_SELECTED);
  const refId = ids[0] ?? null;
  const ref = refId == null ? null : valueAt(hours, refId, view.atUtc, metric);
  const rows = ids.map(placeId => {
    const value = valueAt(hours, placeId, view.atUtc, metric);
    return { placeId, value, diff: value == null || ref == null ? null : value - ref };
  });
  const valid = rows.filter(r => r.value != null);
  return {
    metric,
    atUtc: view.atUtc,
    refId,
    rows,
    ranked: [...valid].sort((a, b) => b.value - a.value).map(r => r.placeId),
    missing: rows.filter(r => r.value == null).map(r => r.placeId),
    canCompare: valid.length >= 2,
  };
}
