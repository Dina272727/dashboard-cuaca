// Pemilih asal dan tujuan rute. Pencarian nama memakai Geocoding Open-Meteo (countryCode=ID);
// routing baru dipanggil lewat onRoute setelah submit yang valid, tidak pernah saat mengetik.
import { cities, campus, searchPlaces } from './places.mjs';
import { DEFAULT_ROUTE_ENDPOINTS } from './journey.mjs';
import { inIndonesia } from './weather-link.mjs';

const MIN_DISTANCE_M = 200;
const LOCAL = [campus, ...cities];

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const fmtCoord = v => String(Number(v.toFixed(5))).replace('.', ',').replace('-', '−');

// "lat, lon", "lat lon" (titik desimal) atau "lat; lon" (koma desimal). Minus unicode diterima.
export function parseCoords(text) {
  const t = String(text).trim().replace(/−/g, '-');
  const parts = t.includes(';')
    ? t.split(';').map(x => x.trim().replace(',', '.'))
    : t.split(/\s*,\s*|\s+/);
  if (parts.length !== 2 || parts.some(x => !/^-?\d+(\.\d+)?$/.test(x))) return null;
  const [lat, lon] = parts.map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
}

export { inIndonesia };

// ponytail: zona dari bujur hanya perkiraan label (batas provinsi tidak lurus; 114,42° memisahkan
// Ketapang WIB dan Gilimanuk WITA);
// zona akhir datang dari respons cuaca Open-Meteo timezone=auto.
export const zoneFor = lon => (lon < 114.42 ? 'Asia/Jakarta' : lon < 126 ? 'Asia/Makassar' : 'Asia/Jayapura');

export const coordPlace = (lat, lon) => ({
  id: `xy:${lat.toFixed(4)},${lon.toFixed(4)}`,
  name: `Titik ${fmtCoord(lat)}; ${fmtCoord(lon)}`,
  lat,
  lon,
  zone: zoneFor(lon),
  region: 'Koordinat masukan',
});

export function localMatches(query) {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];
  return LOCAL.filter(p => p.name.toLowerCase().includes(q));
}

function distanceM(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371e3 * Math.asin(Math.sqrt(h));
}

const LABEL = { origin: 'asal', destination: 'tujuan' };

export function validateRoute(origin, destination) {
  for (const [field, p] of [['origin', origin], ['destination', destination]]) {
    if (!p) return { field, message: `Pilih ${LABEL[field]} dari saran atau masukkan koordinat.` };
    if (!inIndonesia(p.lat, p.lon)) return { field, message: `Titik ${LABEL[field]} berada di luar wilayah Indonesia.` };
  }
  if (distanceM(origin, destination) < MIN_DISTANCE_M) {
    return { field: 'destination', message: 'Asal dan tujuan terlalu dekat (di bawah 200 m).' };
  }
  return null;
}

// ---------- UI ----------

function ensureCss() {
  if (document.querySelector('link[data-rp-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('./route-picker.css', import.meta.url).href;
  link.dataset.rpCss = '';
  document.head.append(link);
}

let uid = 0;

const fieldHtml = (id, key, label, hint) => `
  <div class="rp-field" data-key="${key}">
    <label class="rp-label" for="${id}-${key}">${label}</label>
    <div class="rp-combo">
      <input id="${id}-${key}" class="rp-input" type="text" inputmode="search" autocomplete="off" spellcheck="false"
        role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-${key}-list"
        aria-describedby="${id}-${key}-meta" placeholder="${hint}">
      <ul id="${id}-${key}-list" class="rp-list" role="listbox" aria-label="Saran ${label.toLowerCase()}" hidden></ul>
    </div>
    <p id="${id}-${key}-meta" class="rp-meta" aria-live="polite"></p>
  </div>`;

export function initRoutePicker(root, { onRoute, onExample, search = searchPlaces } = {}) {
  ensureCss();
  const id = `rp${++uid}`;
  root.innerHTML = `
    <form class="rp" novalidate aria-describedby="${id}-privacy">
      <div class="rp-head">
        <p class="rp-kicker">Rute sendiri</p>
        <button type="button" class="rp-example">Contoh Telkom → Braga</button>
      </div>
      <div class="rp-fields">
        ${fieldHtml(id, 'origin', 'Asal', 'Kota, kampus, atau lat, lon')}
        <span class="rp-arrow" aria-hidden="true">→</span>
        ${fieldHtml(id, 'destination', 'Tujuan', 'Kota, kampus, atau lat, lon')}
      </div>
      <div class="rp-foot">
        <button type="submit" class="rp-submit">Hitung rute dan cuaca</button>
        <p class="rp-status" role="status" aria-live="polite"></p>
      </div>
      <p class="rp-privacy" id="${id}-privacy">Saat mengetik, hanya nama yang dikirim ke pencarian Open-Meteo (wilayah Indonesia). Koordinat asal dan tujuan baru dikirim ke layanan rute Valhalla (server FOSSGIS) dan cuaca Open-Meteo setelah Anda menekan <b>Hitung rute dan cuaca</b>. Nama tidak ditemukan? Tulis koordinat, contoh <code>-6.9175, 107.6191</code> atau <code>-6,9175; 107,6191</code>. Waktu tempuh penyeberangan feri adalah estimasi Valhalla, tanpa jadwal kapal maupun antrean pelabuhan.</p>
    </form>`;

  const form = root.querySelector('.rp');
  const status = root.querySelector('.rp-status');
  const submit = root.querySelector('.rp-submit');
  const exampleBtn = root.querySelector('.rp-example');
  const chosen = { origin: null, destination: null };
  const fields = {};

  const setStatus = (text, kind = '') => {
    status.textContent = text;
    status.dataset.kind = kind;
  };

  for (const field of root.querySelectorAll('.rp-field')) {
    const key = field.dataset.key;
    const input = field.querySelector('input');
    const list = field.querySelector('.rp-list');
    const meta = field.querySelector('.rp-meta');
    let options = [];
    let active = -1;
    let timer = 0;
    let ticket = 0;

    const describe = p => `${p.name}${p.region ? ` · ${p.region}` : ''} · ${fmtCoord(p.lat)}; ${fmtCoord(p.lon)}`;

    const close = () => {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      active = -1;
    };

    const highlight = i => {
      active = i;
      list.querySelectorAll('[role=option]').forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
      if (i >= 0) {
        input.setAttribute('aria-activedescendant', `${input.id}-o${i}`);
        list.children[i]?.scrollIntoView({ block: 'nearest' });
      } else input.removeAttribute('aria-activedescendant');
    };

    const show = (items, note = '') => {
      options = items;
      list.innerHTML = items.map((p, i) => `
        <li id="${input.id}-o${i}" role="option" aria-selected="false" data-i="${i}">
          <span class="rp-opt-name">${esc(p.name)}</span>
          <span class="rp-opt-sub">${esc(p.region || '')}${p.region ? ' · ' : ''}${fmtCoord(p.lat)}; ${fmtCoord(p.lon)}</span>
        </li>`).join('') + (note ? `<li class="rp-note" role="presentation">${esc(note)}</li>` : '');
      list.hidden = !items.length && !note;
      input.setAttribute('aria-expanded', String(!list.hidden));
      highlight(-1);
    };

    const choose = p => {
      clearTimeout(timer);
      ticket += 1;
      chosen[key] = p;
      input.value = p.name;
      meta.textContent = describe(p);
      field.dataset.state = 'ok';
      close();
    };

    async function lookup(q) {
      const mine = ++ticket;
      const coords = parseCoords(q);
      if (coords) {
        const p = coordPlace(coords.lat, coords.lon);
        show([p], inIndonesia(p.lat, p.lon) ? '' : 'Koordinat ini di luar wilayah Indonesia.');
        return;
      }
      const local = localMatches(q);
      show(local, q.length >= 3 ? 'Mencari…' : '');
      if (q.length < 3) return;
      let remote = [];
      let note = '';
      try {
        remote = (await search(q)).filter(p => inIndonesia(p.lat, p.lon));
      } catch {
        note = 'Pencarian gagal. Coba lagi atau tulis koordinat lat, lon.';
      }
      if (mine !== ticket) return; // hasil usang
      const seen = new Set(local.map(p => `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`));
      const merged = [...local, ...remote.filter(p => !seen.has(`${p.lat.toFixed(2)},${p.lon.toFixed(2)}`))];
      if (!merged.length && !note) note = `“${q}” tidak ditemukan. Tulis koordinat, contoh -6.9175, 107.6191.`;
      show(merged, note);
    }

    input.addEventListener('input', () => {
      ticket += 1;
      chosen[key] = null;
      field.dataset.state = '';
      meta.textContent = '';
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { ticket += 1; close(); return; }
      timer = setTimeout(() => lookup(q), 300);
    });

    input.addEventListener('keydown', e => {
      const open = !list.hidden && options.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (!open) { if (input.value.trim()) lookup(input.value.trim()); return; }
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        highlight((active + step + options.length) % options.length);
      } else if (e.key === 'Enter' && open) {
        // Enter memilih saran; submit hanya bila daftar tertutup.
        e.preventDefault();
        choose(options[Math.max(active, 0)]);
      } else if (e.key === 'Escape' && !list.hidden) {
        e.preventDefault();
        close();
      }
    });

    list.addEventListener('mousedown', e => e.preventDefault()); // fokus tetap di input
    list.addEventListener('click', e => {
      const li = e.target.closest('[role=option]');
      if (li) choose(options[Number(li.dataset.i)]);
    });
    input.addEventListener('blur', () => setTimeout(close, 120));

    fields[key] = { input, choose, field, close };
  }

  const busy = on => {
    submit.disabled = on;
    exampleBtn.disabled = on;
    for (const field of Object.values(fields)) {
      field.input.readOnly = on;
      if (on) field.close();
    }
    form.setAttribute('aria-busy', String(on));
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (submit.disabled) return;
    for (const [key, field] of Object.entries(fields)) {
      const coords = !chosen[key] && parseCoords(field.input.value);
      if (coords) field.choose(coordPlace(coords.lat, coords.lon));
    }
    const error = validateRoute(chosen.origin, chosen.destination);
    for (const f of Object.values(fields)) f.input.removeAttribute('aria-invalid');
    if (error) {
      const f = fields[error.field];
      f.input.setAttribute('aria-invalid', 'true');
      f.field.dataset.state = 'error';
      setStatus(error.message, 'error');
      f.input.focus();
      return;
    }
    if (!onRoute) return;
    busy(true);
    setStatus(`Menghitung rute ${chosen.origin.name} → ${chosen.destination.name}…`, 'busy');
    try {
      await onRoute(chosen.origin, chosen.destination);
      setStatus(`Rute ${chosen.origin.name} → ${chosen.destination.name} dimuat.`, 'ok');
    } catch (err) {
      setStatus(`Rute gagal dimuat${err?.message ? `: ${err.message}` : ''}. Coba titik lain atau ulangi.`, 'error');
    } finally {
      busy(false);
    }
  });

  exampleBtn.addEventListener('click', async () => {
    fields.origin.choose(DEFAULT_ROUTE_ENDPOINTS.origin);
    fields.destination.choose(DEFAULT_ROUTE_ENDPOINTS.destination);
    if (!onExample) return;
    busy(true);
    setStatus('Memulihkan contoh Telkom University → Jalan Braga…', 'busy');
    try {
      await onExample();
      setStatus('Contoh Telkom University → Jalan Braga dimuat.', 'ok');
    } catch (err) {
      setStatus(`Contoh gagal dimuat${err?.message ? `: ${err.message}` : ''}.`, 'error');
    } finally {
      busy(false);
    }
  });

  // Untuk lead: isi kolom dari rute yang sedang tampil tanpa memanggil routing.
  return {
    set(origin, destination) {
      if (origin) fields.origin.choose(origin);
      if (destination) fields.destination.choose(destination);
    },
  };
}
