// Ekstrem cuaca (F7) dan narasi otomatis (F8). Templat deterministik, tanpa klaim sebab-akibat.
import { METRICS, valueAt, localParts, formatNumber } from './compare.mjs';

export const EXTREMES = [
  { metric: 'tempC', order: 'desc', title: 'Suhu tertinggi' },
  { metric: 'tempC', order: 'asc', title: 'Suhu terendah' },
  { metric: 'rainMm', order: 'desc', title: 'Curah hujan terbesar' },
  { metric: 'windKmh', order: 'desc', title: 'Angin terkuat' },
  { metric: 'pm25', order: 'desc', title: 'PM2.5 tertinggi' },
  { metric: 'pm25', order: 'asc', title: 'PM2.5 terendah' },
];

export function rank(hours, places, view, metric, order = 'desc') {
  const all = places.map(p => ({ placeId: p.id, value: valueAt(hours, p.id, view.atUtc, metric) }));
  const sign = order === 'asc' ? 1 : -1;
  const entries = all.filter(e => e.value != null).sort((a, b) => sign * (a.value - b.value));
  const tiedWith = v => entries.filter(e => e.value === v).map(e => e.placeId);
  return {
    metric,
    order,
    atUtc: view.atUtc,
    entries,
    leaders: entries.length ? tiedWith(entries[0].value) : [],
    trailers: entries.length ? tiedWith(entries.at(-1).value) : [],
    valid: entries.length,
    total: places.length,
    missing: all.filter(e => e.value == null).map(e => e.placeId),
  };
}

const joinNames = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} dan ${names.at(-1)}`);

export function describe(ranking, places, zone) {
  const { metric, order, atUtc, entries, leaders, trailers, valid, total } = ranking;
  const m = METRICS[metric];
  const name = id => places.find(p => p.id === id)?.name ?? id;
  const t = localParts(atUtc, zone);
  const when = `Pada ${t.time} ${t.zoneName}`;
  const label = metric === 'pm25' ? m.label : m.label.toLowerCase();
  const base = { metric, order, atUtc };

  if (valid === 0) return [{ ...base, placeIds: [], text: `${when}, belum ada data ${m.label} di lokasi terpantau.` }];
  if (valid === 1) {
    return [{ ...base, placeIds: leaders, text: `${when}, hanya 1 dari ${total} lokasi terpantau yang memiliki data ${m.label}, jadi perbandingan tidak dibuat.` }];
  }

  const top = entries[0].value;
  const out = [{
    ...base,
    placeIds: leaders,
    text: `${when}, ${label} ${order === 'asc' ? 'terendah' : 'tertinggi'} di antara ${valid} dari ${total} lokasi terpantau ada di ${joinNames(leaders.map(name))} (${formatNumber(top)} ${m.unit}).`,
  }];

  const diff = top - entries.at(-1).value;
  if (order === 'desc' && diff > 0) {
    const a = joinNames(leaders.map(name));
    const b = joinNames(trailers.map(name));
    const d = `${formatNumber(diff)} ${m.unit === '%' ? 'poin persen' : m.unit}`;
    const text = m.more
      ? `${when}, ${a} diprakirakan ${d} ${m.more} daripada ${b}.`
      : `${when}, ${label} di ${a} diprakirakan ${d} lebih tinggi daripada di ${b}.`;
    out.push({ ...base, placeIds: [...leaders, ...trailers], text });
  }
  return out;
}
