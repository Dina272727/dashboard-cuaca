# Langit · Peta Cuaca Indonesia

> Dashboard interaktif prakiraan cuaca dan PM2.5 per jam untuk kota-kota di Indonesia dari Open-Meteo, dilengkapi evaluasi akurasi prakiraan terhadap pengamatan bandara NOAA.

🌐 [Demo publik](https://dashboard-cuaca-sigma.vercel.app/) · Versi yang diperiksa pada 21 Desember 2026 berasal dari PR #1. Desain baru dan peta galat stasiun tersedia di branch lokal ini.

## Isi Dashboard
- Grafik garis menunjukkan suhu atau variabel lain per jam pada tanggal pilihan untuk 2–4 kota. Garis vertikal menandai jam aktif.
- Chart 2: Batang horizontal "Di mana lebih panas pada jam yang sama?" — suhu atau PM2.5 antarkota pada satu jam, sumbu mulai dari nol.
- Chart 3: Donat "Berapa jam PM2.5 berada di tiap rentang?" — jumlah jam prakiraan PM2.5 per rentang 10 µg/m³ (0–10, 10–20, 20–30, 30–40, ≥40), dihitung dari jam yang datanya ada.
- Grafik evaluasi membandingkan prakiraan suhu 24 jam dengan pengamatan METAR di enam bandara. Kartu MAE, bias dan RMSE memakai seluruh pasangan valid di stasiun pilihan.
- Peta galat mengurutkan stasiun menurut MAE pada jam UTC yang tersedia di semua stasiun yang memenuhi syarat. Setiap periode membutuhkan minimal 24 pasangan dari sedikitnya tiga tanggal UTC. MAE yang sama setelah pembulatan dua desimal mendapat peringkat sama. Pilih pin atau nama stasiun untuk membuka grafiknya.
- Peta Leaflet: titik suhu, kelembapan, peluang dan curah hujan, angin, serta PM2.5 untuk 5 kota di Jawa atau 10 kota di Indonesia, ditambah pencarian lokasi dan klik peta.
- Fitur interaktif: tooltip Chart.js, dropdown kota/lapisan/stasiun, penggeser waktu per jam (kemarin–lusa) dengan putar, jeda dan kecepatan 1×/3×/6×, pilihan 2–4 kota untuk dibandingkan, klik legenda donat, klik peringkat ekstrem dan kalimat temuan untuk menyorot kota, tabel data yang bisa dibuka.
- Fitur tambahan: rekomendasi jam terbaik untuk aktivitas luar ruang dan prakiraan hujan sepanjang rute Telkom University → Jalan Braga.
- Animasi: animasi entrance dan transisi Chart.js, pemutaran waktu per jam yang menggerakkan peta, kartu dan grafik bersamaan, angka kartu yang naik masuk saat berganti, dan latar langit yang memudar masuk saat cuaca berubah. Semua animasi dimatikan bila perangkat meminta pengurangan gerak; pemutaran waktu hanya berjalan saat pengguna menekan Putar.
- Tampilan ambien: warna kartu utama mengikuti kondisi cuaca serta siang/malam pada jam terpilih.

## Sumber Data
- Nama dataset: Open-Meteo Weather Forecast API (suhu, suhu terasa, kelembapan, peluang dan curah hujan, angin, kode cuaca)
  - URL sumber: https://open-meteo.com/en/docs
- Nama dataset: Open-Meteo Air Quality API (PM2.5 dari CAMS, grid global sekitar 45 km)
  - URL sumber: https://open-meteo.com/en/docs/air-quality-api
- Nama dataset: Open-Meteo Previous Runs API (prakiraan suhu 24 jam sebelumnya)
  - URL sumber: https://open-meteo.com/en/docs/previous-runs-api
- Nama dataset: NOAA Aviation Weather Center, laporan METAR (suhu pengamatan bandara)
  - URL sumber: https://aviationweather.gov/data/api/
- Nama dataset: Open-Meteo Geocoding API (pencarian lokasi)
  - URL sumber: https://open-meteo.com/en/docs/geocoding-api
- Rute: Project OSRM di atas data © OpenStreetMap contributors (ODbL), disimpan statis di `data/route.json`
  - URL sumber: https://project-osrm.org/ dan https://www.openstreetmap.org/copyright

Data Open-Meteo berlisensi CC BY 4.0. Prakiraan dan PM2.5 adalah keluaran model, bukan pengukuran. Data evaluasi (`data/verification.json`) diolah lokal dengan `node scripts/prepare-verification.mjs` untuk periode 21 November–20 Desember 2026, sehingga halaman tidak memanggil server NOAA.

## Cara Jalankan di Lokal
Halaman memakai modul JavaScript (`type="module"`) dan membaca berkas `data/*.json`, jadi harus dibuka lewat server lokal, bukan langsung dari `file://`.

```bash
# Jalur A (static): Live Server di VS Code, atau
python -m http.server 8000
# Buka http://localhost:8000

# Uji logika data (Node.js 22 atau lebih baru)
node --test
```

## Teknologi
- Chart.js 4.6.3 (visualisasi)
- Leaflet 1.9.4 + ubin OpenStreetMap (peta)
- HTML + CSS + JavaScript (modul ES, tanpa build)
- Font Schibsted Grotesk dan IBM Plex Mono (Google Fonts)
- Latar langit dibuat dengan Nano Banana (Gemini), logo dan ikon digambar sebagai SVG
- Vercel (deployment)

## Deployment di Vercel
Proyek statis menggunakan direktori utama sebagai akar situs, tanpa proses build. Setelah perubahan disetujui pemilik dan diterbitkan melalui repositori yang terhubung, periksa URL publik dari sesi baru. Pastikan data cuaca, berkas JSON, peta dan empat grafik termuat di laptop dan HP.

## Anggota
- Jian Hazel Sitorus (103012300187)
- Al Madinatul Munawara (NIM belum dikonfirmasi)
- Auliya Marifah (NIM belum dikonfirmasi)
- Mikhael Restu Mahardhika (NIM belum dikonfirmasi)
- Mauliani Rahma Fazwat (NIM belum dikonfirmasi)
