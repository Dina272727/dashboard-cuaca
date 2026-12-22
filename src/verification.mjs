// F5 Weather Reality Check: fungsi murni untuk memasangkan prakiraan dengan observasi stasiun.
// Semua waktu dalam epoch milidetik UTC. Galat = prakiraan − observasi (°C).

const H = 3600e3;
export const TOLERANCE_C = 1;
export const MIN_PAIRS = 24;
export const MIN_UTC_DATES = 3;

export const REASONS = {
  'forecast-missing': 'Prakiraan kosong',
  'forecast-duplicate': 'Dua prakiraan berbeda untuk jam yang sama',
  'forecast-unproven': 'Edisi prakiraan tidak terbukti terbit sebelum target',
  'lead-mismatch': 'Horizon prakiraan bukan yang diminta',
  'observation-missing': 'Tidak ada METAR tepat pada jam ini',
  'observation-no-temp': 'METAR tanpa suhu',
  'observation-conflict': 'Dua METAR dengan suhu berbeda',
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** Laporan METAR NOAA AWC (format=json) → observasi. */
export function parseMetar(rows) {
  return rows.map((r) => ({
    stationId: r.icaoId,
    obsUtc: r.obsTime * 1000,
    observedC: num(r.temp),
    obsType: r.metarType,
    raw: r.rawOb,
  }));
}

/** Respons Open-Meteo Previous Runs (timeformat=unixtime) satu lokasi → prakiraan horizon 24 jam. */
export function parsePreviousRuns(loc, stationId, provider = 'open-meteo-previous-runs') {
  const { time, temperature_2m_previous_day1: temp } = loc.hourly;
  return time.map((t, i) => ({
    stationId,
    validUtc: t * 1000,
    forecastC: num(temp[i]),
    provider,
    leadHours: 24,
    // Previous Runs menjamin "nilai yang diprakirakan 24 jam sebelum waktu berlaku" per definisi produk;
    // jam inisialisasi model persisnya tidak diberikan.
    leadBasis: 'product-definition',
    issuedUtc: null,
  }));
}

const groupBy = (rows, key) => {
  const m = new Map();
  for (const r of rows) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};

const distinct = (vals) => [...new Set(vals)];

function forecastProblem(f, leadHours) {
  if (f.forecastC === null) return 'forecast-missing';
  if (f.leadHours !== leadHours) return 'lead-mismatch';
  if (f.leadBasis === 'product-definition') return null;
  if (f.leadBasis === 'issued-time' && f.issuedUtc != null && f.issuedUtc < f.validUtc) {
    return f.validUtc - f.issuedUtc === leadHours * H ? null : 'lead-mismatch';
  }
  return 'forecast-unproven';
}

/** Pencocokan lengkap: pasangan sah, target yang terbuang beserta alasannya, dan jumlah duplikat yang digabung. */
export function matchReport(forecasts, observations, leadHours) {
  const obsByKey = groupBy(observations, (o) => `${o.stationId}|${o.obsUtc}`);
  const pairs = [];
  const rejected = [];
  let duplicatesMerged = 0;
  const reject = (f, reason) => rejected.push({ stationId: f.stationId, validUtc: f.validUtc, reason });

  for (const fs of groupBy(forecasts, (f) => `${f.stationId}|${f.validUtc}`).values()) {
    const f = fs[0];
    if (distinct(fs.map((x) => x.forecastC)).length > 1) { reject(f, 'forecast-duplicate'); continue; }
    const problem = forecastProblem(f, leadHours);
    if (problem) { reject(f, problem); continue; }

    const os = obsByKey.get(`${f.stationId}|${f.validUtc}`) ?? [];
    if (!os.length) { reject(f, 'observation-missing'); continue; }
    const withTemp = os.filter((o) => o.observedC !== null);
    if (!withTemp.length) { reject(f, 'observation-no-temp'); continue; }
    if (distinct(withTemp.map((o) => o.observedC)).length > 1) { reject(f, 'observation-conflict'); continue; }
    duplicatesMerged += withTemp.length - 1;
    const o = withTemp.find((x) => x.obsType === 'METAR') ?? withTemp[0];

    pairs.push({
      stationId: f.stationId,
      validUtc: f.validUtc,
      obsUtc: o.obsUtc,
      provider: f.provider,
      leadHours,
      forecastC: f.forecastC,
      observedC: o.observedC,
      leadBasis: f.leadBasis,
      issuedUtc: f.issuedUtc,
      obsType: o.obsType,
      raw: o.raw,
    });
  }
  const byTime = (a, b) => a.stationId.localeCompare(b.stationId) || a.validUtc - b.validUtc;
  return { pairs: pairs.sort(byTime), rejected: rejected.sort(byTime), duplicatesMerged };
}

export const matchPairs = (forecasts, observations, leadHours) =>
  matchReport(forecasts, observations, leadHours).pairs;

/** MAE, RMSE, bias dan persentase dalam toleransi ±1 °C. Sampel kosong → null. */
export function metrics(pairs) {
  if (!pairs.length) return null;
  const e = pairs.map((p) => p.forecastC - p.observedC);
  const n = e.length;
  return {
    n,
    mae: e.reduce((s, x) => s + Math.abs(x), 0) / n,
    rmse: Math.sqrt(e.reduce((s, x) => s + x * x, 0) / n),
    bias: e.reduce((s, x) => s + x, 0) / n,
    withinPct: (100 * e.filter((x) => Math.abs(x) <= TOLERANCE_C).length) / n,
  };
}

/** Ambang demo: ≥24 pasangan dari ≥3 tanggal UTC. Bukan klaim keterwakilan statistik. */
export function isSufficient(pairs) {
  const dates = new Set(pairs.map((p) => new Date(p.validUtc).toISOString().slice(0, 10)));
  return pairs.length >= MIN_PAIRS && dates.size >= MIN_UTC_DATES;
}

export const inPeriod = (rows, { fromUtc, toUtc }) =>
  rows.filter((r) => r.validUtc >= fromUtc && r.validUtc < toUtc);

// Input is the validated, single-provider, single-horizon output of unpack().
// Use the same UTC targets for every station in this comparison.
export function compareStations(pairs, ids) {
  const groups = ids.map(id => {
    const byHour = new Map(pairs.filter(p => p.stationId === id).map(p => [p.validUtc, p]));
    return { id, byHour };
  }).filter(group => isSufficient([...group.byHour.values()]));
  if (groups.length < 2) return [];
  const common = [...groups[0].byHour.keys()].filter(t => groups.every(g => g.byHour.has(t)));
  if (!isSufficient(common.map(t => groups[0].byHour.get(t)))) return [];
  const rows = groups.map(({ id, byHour }) => ({
    id, ...metrics(common.map(t => byHour.get(t))),
  })).sort((a, b) => a.mae - b.mae);
  rows.forEach((row, i) => {
    row.rank = i && row.mae.toFixed(2) === rows[i - 1].mae.toFixed(2) ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

/** Matriks galat per jam lokal (0–23) di zona IANA stasiun. */
export function hourMatrix(pairs, zone) {
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' });
  const buckets = Array.from({ length: 24 }, () => []);
  for (const p of pairs) buckets[Number(fmt.format(p.validUtc))].push(p);
  return buckets.map((b, hour) => {
    const m = metrics(b);
    return { hour, n: b.length, mae: m?.mae ?? null, bias: m?.bias ?? null };
  });
}

/** Simpan hasil satu stasiun sebagai kolom per jam periode. status '' = pasangan sah, selain itu kode alasan. */
export function packStation(stationId, pairs, rejected, { fromUtc, toUtc }) {
  const n = Math.round((toUtc - fromUtc) / H);
  const out = { forecastC: Array(n).fill(null), observedC: Array(n).fill(null), status: Array(n).fill(null) };
  const idx = (r) => (r.stationId === stationId && r.validUtc >= fromUtc && r.validUtc < toUtc ? (r.validUtc - fromUtc) / H : -1);
  for (const p of pairs) {
    const i = idx(p);
    if (i >= 0) { out.forecastC[i] = p.forecastC; out.observedC[i] = p.observedC; out.status[i] = ''; }
  }
  for (const r of rejected) {
    const i = idx(r);
    if (i >= 0) out.status[i] = r.reason;
  }
  return out;
}

/** Kebalikan packStation untuk seluruh berkas data/verification.json → { pairs, rejected }. */
export function unpack(data) {
  const pairs = [];
  const rejected = [];
  for (const s of data.stations) {
    if (!s.hourly) continue;
    s.hourly.status.forEach((st, i) => {
      const validUtc = data.period.fromUtc + i * H;
      if (st === '') {
        pairs.push({
          stationId: s.id, validUtc, obsUtc: validUtc, provider: data.provider, leadHours: data.leadHours,
          forecastC: s.hourly.forecastC[i], observedC: s.hourly.observedC[i],
          leadBasis: 'product-definition', issuedUtc: null,
        });
      } else if (st) {
        rejected.push({ stationId: s.id, validUtc, reason: st });
      }
    });
  }
  return { pairs, rejected };
}

/** Cakupan satu stasiun dalam periode [fromUtc, toUtc): target per jam, pasangan unik, alasan kehilangan. */
export function coverage(stationId, pairs, rejected, period) {
  const targets = Math.round((period.toUtc - period.fromUtc) / H);
  const own = (rows) => inPeriod(rows.filter((r) => r.stationId === stationId), period);
  const n = own(pairs).length;
  const lost = {};
  for (const r of own(rejected)) lost[r.reason] = (lost[r.reason] ?? 0) + 1;
  const lostTotal = Object.values(lost).reduce((s, x) => s + x, 0);
  return { targets, pairs: n, lost, unaccounted: targets - n - lostTotal };
}
