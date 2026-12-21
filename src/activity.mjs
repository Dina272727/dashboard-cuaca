const HOUR_MS = 3_600_000;
const EPSILON = 1e-9;

export const ACTIVITY_DISCLAIMER =
  'Skor menyatakan kecocokan terhadap preferensi yang dipilih, bukan jaminan keselamatan atau kepastian cuaca.';

export const ACTIVITY_PRESETS = [
  {
    id: 'joging',
    label: 'Joging',
    description: 'Peluang hujan rendah, suhu terasa sejuk-hangat, angin ringan, dan udara cukup nyaman.',
    durationHours: 1,
    preferences: {
      maxRainPct: 30,
      minFeelsC: 18,
      maxFeelsC: 30,
      maxWindKmh: 20,
      maxRhPct: 85,
      maxPm25: 35,
      daylightRange: [5, 18],
      mandatory: ['rainPct']
    }
  },
  {
    id: 'bersepeda',
    label: 'Bersepeda',
    description: 'Jendela dua jam minim hujan dengan angin tidak terlalu kencang dan cahaya terang.',
    durationHours: 2,
    preferences: {
      maxRainPct: 25,
      minFeelsC: 18,
      maxFeelsC: 31,
      maxWindKmh: 22,
      maxPm25: 35,
      daylightRange: [6, 17],
      mandatory: ['rainPct']
    }
  },
  {
    id: 'naik-motor',
    label: 'Naik motor',
    description: 'Mengutamakan peluang hujan rendah dan angin aman untuk perjalanan roda dua.',
    durationHours: 1,
    preferences: {
      maxRainPct: 20,
      maxRainMm: 0.5,
      maxWindKmh: 25,
      maxPm25: 55,
      mandatory: ['rainPct', 'windKmh']
    }
  },
  {
    id: 'menjemur',
    label: 'Menjemur',
    description: 'Durasi tiga jam siang hari tanpa hujan dengan kelembapan lebih rendah dan suhu hangat.',
    durationHours: 3,
    preferences: {
      maxRainPct: 20,
      minFeelsC: 24,
      maxFeelsC: 38,
      maxRhPct: 75,
      daylightRange: [8, 16],
      mandatory: ['rainPct', 'daylight']
    }
  },
  {
    id: 'fotografi',
    label: 'Fotografi',
    description: 'Mengutamakan cahaya pagi atau sore (06.00–08.00 & 16.00–17.00 lokal) dengan hujan rendah.',
    durationHours: 2,
    preferences: {
      maxRainPct: 25,
      maxWindKmh: 20,
      preferredHours: [6, 7, 8, 16, 17],
      daylightRange: [6, 17],
      mandatory: ['rainPct', 'daylight']
    }
  },
  {
    id: 'sepak-bola',
    label: 'Sepak bola',
    description: 'Durasi dua jam siang/sore dengan peluang hujan rendah dan suhu terasa tidak ekstrem.',
    durationHours: 2,
    preferences: {
      maxRainPct: 30,
      minFeelsC: 20,
      maxFeelsC: 32,
      maxWindKmh: 25,
      maxRhPct: 85,
      daylightRange: [6, 17],
      mandatory: ['rainPct']
    }
  }
];

export function getPresetById(id) {
  return ACTIVITY_PRESETS.find((preset) => preset.id === id) || ACTIVITY_PRESETS[0];
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function formatNum(value) {
  if (!isFiniteNum(value)) return '—';
  return Number.isInteger(value) ? String(value) : String(round1(value)).replace('.', ',');
}

export function getLocalHour(utcMs, zone = 'Asia/Jakarta') {
  const safeZone = typeof zone === 'string' && zone.trim() ? zone.trim() : 'Asia/Jakarta';
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: safeZone,
      hour: '2-digit',
      hourCycle: 'h23'
    });
  } catch {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hourCycle: 'h23'
    });
  }
  const hourStr = formatter.format(new Date(utcMs));
  const parsed = Number.parseInt(hourStr, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 0;
}

function normalizeHours(hours, placeId) {
  if (!Array.isArray(hours) || hours.length === 0) return [];
  const filtered = placeId
    ? hours.filter((h) => h && h.placeId === placeId && isFiniteNum(h.validUtc))
    : hours.filter((h) => h && isFiniteNum(h.validUtc));

  if (filtered.length === 0) return [];

  const targetPlace = placeId || filtered[0].placeId;
  const byTime = new Map();

  for (const h of filtered) {
    if (targetPlace && h.placeId !== targetPlace) continue;
    const prev = byTime.get(h.validUtc);
    if (!prev || (isFiniteNum(h.fetchedUtc) && (!isFiniteNum(prev.fetchedUtc) || h.fetchedUtc >= prev.fetchedUtc))) {
      byTime.set(h.validUtc, h);
    }
  }

  return Array.from(byTime.values()).sort((a, b) => a.validUtc - b.validUtc);
}

function buildCriteriaDefinitions(preferences, candidateHours, zone) {
  const weights = preferences?.weights && typeof preferences.weights === 'object' ? preferences.weights : {};
  const mandatorySpec = preferences?.mandatory;
  const mandatoryArray = Array.isArray(mandatorySpec) ? new Set(mandatorySpec) : null;
  const mandatoryObj =
    mandatorySpec && !Array.isArray(mandatorySpec) && typeof mandatorySpec === 'object'
      ? mandatorySpec
      : null;

  const isMandatoryKey = (key, defaultMandatory) => {
    if (mandatoryArray) return mandatoryArray.has(key);
    if (mandatoryObj) return false; // handled via explicit hard limits below
    return defaultMandatory;
  };

  const getWeight = (key) => {
    const w = weights[key];
    return isFiniteNum(w) && w > 0 ? w : 1;
  };

  const hasData = (field) => candidateHours.some((h) => isFiniteNum(h[field]));

  const defs = [];
  const disabled = [];

  // 1. Peluang hujan (%)
  if (isFiniteNum(preferences?.maxRainPct)) {
    const limit = preferences.maxRainPct;
    const hardLimit = mandatoryObj && isFiniteNum(mandatoryObj.maxRainPct) ? mandatoryObj.maxRainPct : null;
    const mandatory = hardLimit !== null || isMandatoryKey('rainPct', true);
    const def = {
      key: 'rainPct',
      field: 'rainPct',
      label: 'Peluang hujan',
      unit: '%',
      weight: getWeight('rainPct'),
      mandatory,
      ruleText: `≤ ${formatNum(limit)}%`,
      mandatoryRuleText: hardLimit !== null ? `≤ ${formatNum(hardLimit)}%` : `≤ ${formatNum(limit)}%`,
      extract: (h) => (isFiniteNum(h.rainPct) ? h.rainPct : null),
      check: (h) => isFiniteNum(h.rainPct) && h.rainPct <= limit,
      checkMandatory: (h) => {
        const cap = hardLimit !== null ? hardLimit : limit;
        return isFiniteNum(h.rainPct) && h.rainPct <= cap;
      }
    };
    if (hasData('rainPct')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data peluang hujan tidak tersedia' });
  }

  // 2. Curah hujan (mm)
  if (isFiniteNum(preferences?.maxRainMm)) {
    const limit = preferences.maxRainMm;
    const hardLimit = mandatoryObj && isFiniteNum(mandatoryObj.maxRainMm) ? mandatoryObj.maxRainMm : null;
    const mandatory = hardLimit !== null || isMandatoryKey('rainMm', true);
    const def = {
      key: 'rainMm',
      field: 'rainMm',
      label: 'Curah hujan',
      unit: 'mm',
      weight: getWeight('rainMm'),
      mandatory,
      ruleText: `≤ ${formatNum(limit)} mm`,
      mandatoryRuleText: hardLimit !== null ? `≤ ${formatNum(hardLimit)} mm` : `≤ ${formatNum(limit)} mm`,
      extract: (h) => (isFiniteNum(h.rainMm) ? h.rainMm : null),
      check: (h) => isFiniteNum(h.rainMm) && h.rainMm <= limit,
      checkMandatory: (h) => {
        const cap = hardLimit !== null ? hardLimit : limit;
        return isFiniteNum(h.rainMm) && h.rainMm <= cap;
      }
    };
    if (hasData('rainMm')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data curah hujan tidak tersedia' });
  }

  // 3. Suhu terasa (°C)
  if (isFiniteNum(preferences?.minFeelsC) || isFiniteNum(preferences?.maxFeelsC)) {
    const min = isFiniteNum(preferences.minFeelsC) ? preferences.minFeelsC : -Infinity;
    const max = isFiniteNum(preferences.maxFeelsC) ? preferences.maxFeelsC : Infinity;
    const hardMin = mandatoryObj && isFiniteNum(mandatoryObj.minFeelsC) ? mandatoryObj.minFeelsC : null;
    const hardMax = mandatoryObj && isFiniteNum(mandatoryObj.maxFeelsC) ? mandatoryObj.maxFeelsC : null;
    const mandatory = hardMin !== null || hardMax !== null || isMandatoryKey('feelsC', false);
    const ruleText =
      Number.isFinite(min) && Number.isFinite(max)
        ? `${formatNum(min)}–${formatNum(max)} °C`
        : Number.isFinite(min)
          ? `≥ ${formatNum(min)} °C`
          : `≤ ${formatNum(max)} °C`;
    const def = {
      key: 'feelsC',
      field: 'feelsC',
      label: 'Suhu terasa',
      unit: '°C',
      weight: getWeight('feelsC'),
      mandatory,
      ruleText,
      mandatoryRuleText: ruleText,
      extract: (h) => (isFiniteNum(h.feelsC) ? h.feelsC : null),
      check: (h) => isFiniteNum(h.feelsC) && h.feelsC >= min && h.feelsC <= max,
      checkMandatory: (h) => {
        const lo = hardMin !== null ? hardMin : min;
        const hi = hardMax !== null ? hardMax : max;
        return isFiniteNum(h.feelsC) && h.feelsC >= lo && h.feelsC <= hi;
      }
    };
    if (hasData('feelsC')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data suhu terasa tidak tersedia' });
  }

  // 4. Kecepatan angin (km/j)
  if (isFiniteNum(preferences?.maxWindKmh)) {
    const limit = preferences.maxWindKmh;
    const hardLimit = mandatoryObj && isFiniteNum(mandatoryObj.maxWindKmh) ? mandatoryObj.maxWindKmh : null;
    const mandatory = hardLimit !== null || isMandatoryKey('windKmh', false);
    const def = {
      key: 'windKmh',
      field: 'windKmh',
      label: 'Kecepatan angin',
      unit: 'km/j',
      weight: getWeight('windKmh'),
      mandatory,
      ruleText: `≤ ${formatNum(limit)} km/j`,
      mandatoryRuleText: hardLimit !== null ? `≤ ${formatNum(hardLimit)} km/j` : `≤ ${formatNum(limit)} km/j`,
      extract: (h) => (isFiniteNum(h.windKmh) ? h.windKmh : null),
      check: (h) => isFiniteNum(h.windKmh) && h.windKmh <= limit,
      checkMandatory: (h) => {
        const cap = hardLimit !== null ? hardLimit : limit;
        return isFiniteNum(h.windKmh) && h.windKmh <= cap;
      }
    };
    if (hasData('windKmh')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data kecepatan angin tidak tersedia' });
  }

  // 5. Kelembapan (%)
  if (isFiniteNum(preferences?.maxRhPct)) {
    const limit = preferences.maxRhPct;
    const hardLimit = mandatoryObj && isFiniteNum(mandatoryObj.maxRhPct) ? mandatoryObj.maxRhPct : null;
    const mandatory = hardLimit !== null || isMandatoryKey('rhPct', false);
    const def = {
      key: 'rhPct',
      field: 'rhPct',
      label: 'Kelembapan',
      unit: '%',
      weight: getWeight('rhPct'),
      mandatory,
      ruleText: `≤ ${formatNum(limit)}%`,
      mandatoryRuleText: hardLimit !== null ? `≤ ${formatNum(hardLimit)}%` : `≤ ${formatNum(limit)}%`,
      extract: (h) => (isFiniteNum(h.rhPct) ? h.rhPct : null),
      check: (h) => isFiniteNum(h.rhPct) && h.rhPct <= limit,
      checkMandatory: (h) => {
        const cap = hardLimit !== null ? hardLimit : limit;
        return isFiniteNum(h.rhPct) && h.rhPct <= cap;
      }
    };
    if (hasData('rhPct')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data kelembapan tidak tersedia' });
  }

  // 6. PM2.5 (µg/m³)
  if (isFiniteNum(preferences?.maxPm25)) {
    const limit = preferences.maxPm25;
    const hardLimit = mandatoryObj && isFiniteNum(mandatoryObj.maxPm25) ? mandatoryObj.maxPm25 : null;
    const mandatory = hardLimit !== null || isMandatoryKey('pm25', false);
    const def = {
      key: 'pm25',
      field: 'pm25',
      label: 'PM2.5',
      unit: 'µg/m³',
      weight: getWeight('pm25'),
      mandatory,
      ruleText: `≤ ${formatNum(limit)} µg/m³`,
      mandatoryRuleText: hardLimit !== null ? `≤ ${formatNum(hardLimit)} µg/m³` : `≤ ${formatNum(limit)} µg/m³`,
      extract: (h) => (isFiniteNum(h.pm25) ? h.pm25 : null),
      check: (h) => isFiniteNum(h.pm25) && h.pm25 <= limit,
      checkMandatory: (h) => {
        const cap = hardLimit !== null ? hardLimit : limit;
        return isFiniteNum(h.pm25) && h.pm25 <= cap;
      }
    };
    if (hasData('pm25')) defs.push(def);
    else disabled.push({ key: def.key, label: def.label, reason: 'Data PM2.5 tidak tersedia pada rentang ini' });
  }

  // 7. Kebutuhan cahaya (jam lokal sesuai zona IANA)
  if (
    (Array.isArray(preferences?.daylightRange) && preferences.daylightRange.length === 2) ||
    (Array.isArray(preferences?.preferredHours) && preferences.preferredHours.length > 0)
  ) {
    const hasPreferred = Array.isArray(preferences?.preferredHours) && preferences.preferredHours.length > 0;
    const prefSet = hasPreferred ? new Set(preferences.preferredHours.map((n) => Number(n))) : null;
    const range = Array.isArray(preferences?.daylightRange) && preferences.daylightRange.length === 2
      ? [Number(preferences.daylightRange[0]), Number(preferences.daylightRange[1])]
      : null;

    const mandatory =
      Boolean(preferences?.daylightMandatory) ||
      Boolean(mandatoryObj?.daylight) ||
      isMandatoryKey('daylight', false);

    const pad = (n) => String(n).padStart(2, '0');
    const ruleText = hasPreferred
      ? `Jam lokal ${Array.from(prefSet).sort((a, b) => a - b).map((h) => `${pad(h)}.00`).join(', ')}`
      : `${pad(range[0])}.00–${pad(range[1])}.00 lokal`;
    const mandatoryRuleText = range ? `${pad(range[0])}.00–${pad(range[1])}.00 lokal` : ruleText;

    const inRange = (hr) => (range ? hr >= range[0] && hr <= range[1] : true);
    const inPreferred = (hr) => (prefSet ? prefSet.has(hr) : inRange(hr));

    defs.push({
      key: 'daylight',
      field: 'validUtc',
      label: hasPreferred ? 'Cahaya pilihan' : 'Cahaya siang',
      unit: 'jam lokal',
      weight: getWeight('daylight'),
      mandatory,
      ruleText,
      mandatoryRuleText,
      extract: (h) => getLocalHour(h.validUtc, zone),
      check: (h) => inPreferred(getLocalHour(h.validUtc, zone)),
      checkMandatory: (h) => inRange(getLocalHour(h.validUtc, zone))
    });
  }

  return { active: defs, disabled };
}

function meanOrNull(slice, field) {
  const vals = slice.map((h) => h[field]).filter(isFiniteNum);
  if (vals.length === 0) return null;
  return round1(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function maxOrNull(slice, field) {
  const vals = slice.map((h) => h[field]).filter(isFiniteNum);
  if (vals.length === 0) return null;
  return round1(Math.max(...vals));
}

function compareWindows(a, b) {
  if (Math.abs(b.exactScore - a.exactScore) > EPSILON) {
    return b.exactScore - a.exactScore;
  }
  const rainA = isFiniteNum(a.maxRainPct) ? a.maxRainPct : Infinity;
  const rainB = isFiniteNum(b.maxRainPct) ? b.maxRainPct : Infinity;
  if (Math.abs(rainA - rainB) > EPSILON) {
    return rainA - rainB;
  }
  return a.startUtc - b.startUtc;
}

export function evaluateActivity(hours, preferences = {}, durationHours = 1) {
  const duration = Math.max(1, Math.floor(Number(durationHours) || 1));
  const zone = preferences?.zone || 'Asia/Jakarta';
  const normalized = normalizeHours(hours, preferences?.placeId);

  let pastExcludedCount = 0;
  let candidateHours = normalized;
  if (isFiniteNum(preferences?.nowUtc)) {
    candidateHours = normalized.filter((h) => {
      const keep = h.validUtc >= preferences.nowUtc;
      if (!keep) pastExcludedCount += 1;
      return keep;
    });
  }

  let gapCount = 0;
  for (let i = 1; i < candidateHours.length; i++) {
    if (candidateHours[i].validUtc - candidateHours[i - 1].validUtc !== HOUR_MS) {
      gapCount += 1;
    }
  }

  const { active: activeCriteria, disabled: disabledCriteria } = buildCriteriaDefinitions(
    preferences,
    candidateHours,
    zone
  );

  const slices = [];
  for (let i = 0; i <= candidateHours.length - duration; i++) {
    const slice = candidateHours.slice(i, i + duration);
    let contiguous = true;
    for (let k = 1; k < slice.length; k++) {
      if (slice[k].validUtc - slice[k - 1].validUtc !== HOUR_MS) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) {
      slices.push(slice);
    }
  }

  if (slices.length === 0) {
    const reasonIfEmpty =
      candidateHours.length === 0
        ? pastExcludedCount > 0
          ? 'Seluruh jam pada data sudah lewat terhadap waktu acuan yang dipilih.'
          : 'Belum ada data prakiraan per jam untuk lokasi ini.'
        : `Tidak ada ${duration} jam berurutan utuh tanpa jeda pada rentang waktu yang tersedia.`;
    return {
      windows: [],
      topWindows: [],
      comparisonWindow: null,
      rejectedWindows: [],
      activeCriteria: activeCriteria.map(({ key, label, unit, weight, mandatory, ruleText, mandatoryRuleText }) => ({
        key,
        label,
        unit,
        weight,
        mandatory,
        ruleText,
        mandatoryRuleText
      })),
      disabledCriteria,
      pastExcludedCount,
      gapCount,
      candidateWindowCount: 0,
      reasonIfEmpty,
      disclaimer: ACTIVITY_DISCLAIMER
    };
  }

  if (activeCriteria.length === 0) {
    return {
      windows: [],
      topWindows: [],
      comparisonWindow: null,
      rejectedWindows: [],
      activeCriteria: [],
      disabledCriteria,
      pastExcludedCount,
      gapCount,
      candidateWindowCount: slices.length,
      reasonIfEmpty: 'Tidak ada kriteria aktif dengan data yang tersedia untuk dihitung.',
      disclaimer: ACTIVITY_DISCLAIMER
    };
  }

  const totalWeight = activeCriteria.reduce((sum, c) => sum + c.weight, 0);
  const windows = [];
  const rejectedWindows = [];
  const mandatoryFailCounts = new Map();

  for (const slice of slices) {
    const startUtc = slice[0].validUtc;
    const endUtc = startUtc + duration * HOUR_MS;
    const placeId = slice[0].placeId;

    const failedMandatory = [];
    const breakdown = [];
    let earnedWeight = 0;

    for (const c of activeCriteria) {
      let matchedHours = 0;
      let missingHours = 0;
      let mandatoryOk = true;
      const values = [];

      for (const h of slice) {
        const val = c.extract(h);
        values.push(val);
        if (val === null) missingHours += 1;
        if (c.check(h)) matchedHours += 1;
        if (c.mandatory && !c.checkMandatory(h)) {
          mandatoryOk = false;
        }
      }

      if (c.mandatory && !mandatoryOk) {
        const failLabel = missingHours > 0
          ? `${c.label} tidak tersedia (${missingHours}/${duration} jam)`
          : `${c.label} tidak memenuhi batas wajib ${c.mandatoryRuleText}`;
        failedMandatory.push({ key: c.key, label: c.label, reason: failLabel });
        mandatoryFailCounts.set(c.label, (mandatoryFailCounts.get(c.label) || 0) + 1);
      }

      const ratio = matchedHours / duration;
      const itemEarned = c.weight * ratio;
      earnedWeight += itemEarned;
      const contributionPct = (itemEarned / totalWeight) * 100;

      breakdown.push({
        key: c.key,
        label: c.label,
        unit: c.unit,
        ruleText: c.ruleText,
        mandatory: c.mandatory,
        mandatoryPassed: c.mandatory ? mandatoryOk : true,
        weight: c.weight,
        matchedHours,
        totalHours: duration,
        missingHours,
        ratio,
        earnedWeight: itemEarned,
        contributionPct,
        values,
        passed: matchedHours === duration
      });
    }

    const exactScore = (earnedWeight / totalWeight) * 100;
    const score = round1(exactScore);

    const reasons = breakdown.map((b) => {
      if (b.missingHours > 0) {
        return `${b.label}: data kosong di ${b.missingHours}/${b.totalHours} jam`;
      }
      if (b.passed) {
        return `${b.label} memenuhi ${b.ruleText} (${b.matchedHours}/${b.totalHours} jam)`;
      }
      return `${b.label} hanya cocok ${b.matchedHours}/${b.totalHours} jam (${b.ruleText})`;
    });

    const winObj = {
      placeId,
      zone,
      startUtc,
      endUtc,
      durationHours: duration,
      hours: slice,
      score,
      exactScore,
      passedMandatory: failedMandatory.length === 0,
      failedMandatory,
      maxRainPct: maxOrNull(slice, 'rainPct'),
      maxRainMm: maxOrNull(slice, 'rainMm'),
      avgFeelsC: meanOrNull(slice, 'feelsC'),
      maxWindKmh: maxOrNull(slice, 'windKmh'),
      avgRhPct: meanOrNull(slice, 'rhPct'),
      avgPm25: meanOrNull(slice, 'pm25'),
      totalWeight,
      earnedWeight,
      breakdown,
      reasons
    };

    if (failedMandatory.length === 0 && exactScore > 0) {
      windows.push(winObj);
    } else {
      if (failedMandatory.length === 0 && exactScore <= 0) {
        winObj.failedMandatory.push({
          key: 'score',
          label: 'Preferensi',
          reason: 'Tidak ada preferensi yang terpenuhi (skor 0)'
        });
      }
      rejectedWindows.push(winObj);
    }
  }

  windows.sort(compareWindows);
  rejectedWindows.sort(compareWindows);

  const topWindows = windows.slice(0, 3);
  let comparisonWindow = null;
  if (windows.length > 3) {
    comparisonWindow = windows[windows.length - 1];
  } else if (rejectedWindows.length > 0) {
    // Pick the rejected window with highest rain or lowest score to clearly contrast
    comparisonWindow = rejectedWindows[rejectedWindows.length - 1];
  } else if (windows.length > 1) {
    comparisonWindow = windows[windows.length - 1];
  }

  let reasonIfEmpty = null;
  if (windows.length === 0) {
    const topCauses = Array.from(mandatoryFailCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label, count]) => `${label} (${count}/${slices.length} jendela)`);
    reasonIfEmpty =
      topCauses.length > 0
        ? `Tidak ada jendela yang lolos batas wajib dari ${slices.length} kandidat. Penyebab utama: ${topCauses.join(', ')}. Longgarkan kriteria atau ubah durasi untuk melihat alternatif.`
        : `Tidak ada jendela dari ${slices.length} kandidat yang memenuhi preferensi yang dipilih.`;
  }

  return {
    windows,
    topWindows,
    comparisonWindow,
    rejectedWindows,
    activeCriteria: activeCriteria.map(({ key, label, unit, weight, mandatory, ruleText, mandatoryRuleText }) => ({
      key,
      label,
      unit,
      weight,
      mandatory,
      ruleText,
      mandatoryRuleText
    })),
    disabledCriteria,
    pastExcludedCount,
    gapCount,
    candidateWindowCount: slices.length,
    reasonIfEmpty,
    disclaimer: ACTIVITY_DISCLAIMER
  };
}

export function recommend(hours, preferences = {}, durationHours = 1) {
  return evaluateActivity(hours, preferences, durationHours).windows;
}
