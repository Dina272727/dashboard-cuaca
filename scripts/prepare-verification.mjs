// Siapkan data/verification.json: prakiraan suhu horizon 24 jam (Open-Meteo Previous Runs)
// di koordinat stasiun, dipasangkan dengan observasi METAR (NOAA Aviation Weather Center).
// Dijalankan lokal oleh pengembang, bukan oleh browser pengguna:
//   node scripts/prepare-verification.mjs [--days 30] [--end 2026-12-21]
// Periode = hari UTC penuh [end − days, end).
import { writeFile, mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { parseMetar, parsePreviousRuns, matchReport, packStation } from '../src/verification.mjs';

const H = 3600e3;
const DAY = 24 * H;
const METAR_CHUNK_H = 72;   // ±150 laporan per potong, di bawah batas 400 hasil per kueri AWC
const METAR_MAX = 400;
const PAUSE_MS = 800;       // AWC membatasi 100 permintaan/menit
const UA = 'dashboard-cuaca-verification/1.0 (proyek kuliah visualisasi data)';

// Bandara yang muncul pada uji awal ditambah WICC (Bandung). Tidak ada substitusi kota lain untuk Bandung.
const STATIONS = [
  { id: 'WICC', city: 'Bandung', zone: 'Asia/Jakarta' },
  { id: 'WIII', city: 'Jakarta (Soekarno-Hatta, Tangerang)', zone: 'Asia/Jakarta' },
  { id: 'WAHS', city: 'Semarang', zone: 'Asia/Jakarta' },
  { id: 'WAHI', city: 'Yogyakarta (Kulon Progo)', zone: 'Asia/Jakarta' },
  { id: 'WARR', city: 'Surabaya (Juanda, Sidoarjo)', zone: 'Asia/Jakarta' },
  { id: 'WADD', city: 'Denpasar (Ngurah Rai, Badung)', zone: 'Asia/Makassar' },
  { id: 'WAAA', city: 'Makassar (Hasanuddin, Maros)', zone: 'Asia/Makassar' },
];

const { values } = parseArgs({ options: { days: { type: 'string', default: '30' }, end: { type: 'string' } } });
const days = Number(values.days);
const toUtc = values.end ? Date.parse(`${values.end}T00:00:00Z`) : Math.floor(Date.now() / DAY) * DAY;
const fromUtc = toUtc - days * DAY;
if (!(days > 0) || Number.isNaN(toUtc)) throw new Error('Argumen --days/--end tidak valid');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoDate = (ms) => new Date(ms).toISOString().slice(0, 10);
const awcDate = (ms) => new Date(ms).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '_');

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} untuk ${url}`);
  const text = await res.text();
  return text.trim() ? JSON.parse(text) : [];
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const r = (d) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

// 1. METAR per stasiun, dipotong per 72 jam. Jendela AWC = [date − hours, date] inklusif.
const fetchedUtc = Date.now();
const stations = [];
const rawObs = [];
for (const s of STATIONS) {
  const requests = [];
  const rows = [];
  for (let end = toUtc; end > fromUtc; end -= METAR_CHUNK_H * H) {
    const hours = Math.min(METAR_CHUNK_H, (end - fromUtc) / H);
    const url = `https://aviationweather.gov/api/data/metar?ids=${s.id}&format=json&date=${awcDate(end)}&hours=${hours}`;
    const part = await getJson(url);
    if (part.length >= METAR_MAX) throw new Error(`Hasil METAR ${s.id} terpotong pada ${METAR_MAX}: ${url}`);
    requests.push(url);
    rows.push(...part);
    await sleep(PAUSE_MS);
  }
  // Potongan bersebelahan berbagi satu jam batas; buang salinan identik dari sisi pengambilan.
  const uniq = [...new Map(rows.map((r) => [`${r.obsTime}|${r.rawOb}`, r])).values()];
  const ref = uniq[0];
  stations.push({
    ...s,
    name: ref?.name ?? null,
    lat: ref?.lat ?? null,
    lon: ref?.lon ?? null,
    elevM: ref?.elev ?? null,
    status: uniq.length ? 'ok' : 'no-reports',
    reports: uniq.length,
    metarRequests: requests,
  });
  rawObs.push(...uniq);
  console.log(`${s.id}: ${uniq.length} laporan`);
}

// 2. Previous Runs di koordinat stasiun yang punya laporan.
const active = stations.filter((s) => s.status === 'ok');
const forecastUrl = 'https://previous-runs-api.open-meteo.com/v1/forecast'
  + `?latitude=${active.map((s) => s.lat).join(',')}&longitude=${active.map((s) => s.lon).join(',')}`
  + `&hourly=temperature_2m_previous_day1&start_date=${isoDate(fromUtc)}&end_date=${isoDate(toUtc - DAY)}`
  + '&timezone=GMT&timeformat=unixtime';
const fcJson = await getJson(forecastUrl);
const locs = Array.isArray(fcJson) ? fcJson : [fcJson];
const forecasts = [];
active.forEach((s, i) => {
  const loc = locs[i];
  Object.assign(s, {
    gridLat: loc.latitude,
    gridLon: loc.longitude,
    gridElevM: loc.elevation,
    gridDistKm: Math.round(haversineKm(s.lat, s.lon, loc.latitude, loc.longitude) * 10) / 10,
    forecastUrl,
  });
  forecasts.push(...parsePreviousRuns(loc, s.id));
});

// 3. Cocokkan pada jam UTC tepat, horizon 24 jam.
const observations = parseMetar(rawObs).filter((o) => o.obsUtc >= fromUtc && o.obsUtc < toUtc);
const { pairs, rejected, duplicatesMerged } = matchReport(
  forecasts.filter((f) => f.validUtc >= fromUtc && f.validUtc < toUtc), observations, 24,
);

for (const s of active) s.hourly = packStation(s.id, pairs, rejected, { fromUtc, toUtc });

// Format kolom: status '' = pasangan sah, selain itu kode alasan (lihat REASONS di src/verification.mjs).
const out = {
  version: 1,
  fetchedUtc,
  period: { fromUtc, toUtc },
  leadHours: 24,
  provider: 'open-meteo-previous-runs',
  unit: '°C',
  sources: [
    {
      id: 'open-meteo-previous-runs',
      kind: 'Arsip prakiraan model',
      name: 'Open-Meteo Previous Runs API (temperature_2m_previous_day1, model best_match)',
      url: 'https://open-meteo.com/en/docs/previous-runs-api',
      licence: 'CC BY 4.0, atribusi Open-Meteo',
      licenceUrl: 'https://open-meteo.com/en/license',
    },
    {
      id: 'noaa-awc-metar',
      kind: 'Observasi stasiun bandara',
      name: 'NOAA Aviation Weather Center, laporan METAR',
      url: 'https://aviationweather.gov/data/api/',
      licence: 'Data publik pemerintah AS; batas 100 permintaan/menit, riwayat 30 hari',
      licenceUrl: 'https://aviationweather.gov/data/api/',
    },
  ],
  stations,
  duplicatesMerged,
};
await mkdir(new URL('../data/', import.meta.url), { recursive: true });
await writeFile(new URL('../data/verification.json', import.meta.url), JSON.stringify(out));
console.log(`Periode ${isoDate(fromUtc)} – ${isoDate(toUtc - DAY)} UTC · ${pairs.length} pasangan · ${rejected.length} target terbuang · ${duplicatesMerged} duplikat digabung`);
