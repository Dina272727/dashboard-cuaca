# Langit · Peta Cuaca Indonesia

> Dashboard interaktif prakiraan cuaca dan PM2.5 per jam untuk kota-kota di Indonesia dari Open-Meteo, dilengkapi evaluasi akurasi prakiraan terhadap pengamatan bandara NOAA.

🌐 [Demo publik](https://dashboard-cuaca-sigma.vercel.app/) · Versi yang diperiksa pada 21 Desember 2026 berasal dari PR #1. Desain baru dan peta galat stasiun tersedia di branch lokal ini.

## Menjelajahi Langit

Navigasi tetap di atas layar. Pilihan lokasi dan waktu bertahan saat berpindah halaman dalam tab yang sama. Setiap halaman bisa dibuka langsung lewat alamatnya.

- **Jelajah** (`#jelajah`) menampilkan gradasi cuaca dan lima kota Jawa atau sepuluh kota Indonesia. Ketuk kelompok pin untuk memperbesar, atau buka tombol **lokasi** untuk melihat semua angka. Ketuk peta atau pin untuk membuka ringkasan titik dan suhu tiga jam berikutnya. Tombol **Bagikan** menyiapkan tautan berisi wilayah, lapisan, dan jam absolut. Koordinat titik tambahan hanya disertakan jika dipilih secara eksplisit.
- **Bandingkan** (`#bandingkan`) memperlihatkan selisih dua sampai empat kota terhadap kota nomor satu. Area berwarna, minimum, maksimum dan rata-rata pada grafik garis mengikuti kota acuan. Grafik batang mulai dari nol dan menunjukkan rata-rata lintas kota pada jam terpilih. Angka di tengah donat menghitung jam pada rentang PM2.5 dominan atau pilihan pengguna. Klik temuan untuk menyorot buktinya.
- **Aktivitas** (`#aktivitas`) mengurutkan pilihan waktu berdasarkan aktivitas, durasi dan kondisi prakiraan. Kartu mengutamakan alasan pengurangan skor. Ketuk **Lihat di peta** untuk membuka kondisi di awal waktu yang direkomendasikan.
- **Perjalanan** (`#perjalanan`) membandingkan tiga waktu berangkat untuk asal dan tujuan yang Anda pilih. Cari nama tempat di Indonesia atau masukkan koordinat. Rute mengikuti jaringan jalan dan feri kendaraan yang tercatat di OpenStreetMap. Pilih **Contoh Telkom → Braga** untuk mencoba rute Bandung yang tersimpan. Warna segmen mewakili peluang hujan di titik sampel pada jam tiba. Zona keberangkatan dan zona pada titik tujuan bisa berbeda.
- **Evaluasi** (`#evaluasi`) membandingkan prakiraan suhu 24 jam dengan METAR di enam bandara selama 7 atau 30 hari. Ringkasan menampilkan rata-rata galat absolut (MAE), bias dan profil per jam. Peta mengurutkan MAE pada jam UTC yang sama di semua stasiun yang memenuhi syarat. Diperlukan minimal 24 pasangan dari tiga tanggal UTC. MAE yang sama setelah pembulatan dua desimal mendapat peringkat sama. Klik pin untuk melihat grafik, pasangan data dan matriks jam lokal. Metrik detail memakai seluruh pasangan valid stasiun.
- **Tentang** (`#sumber`) memuat metode, tautan sumber dan nama anggota.

### Membaca warna peta

Angka pada pin berasal dari prakiraan model untuk koordinat yang diminta. Grid Indonesia memakai 144 titik dengan jarak 3° atau sekitar 333 km. Grid Jawa memakai 78 titik dengan jarak sekitar 100 km. Warna di antaranya hasil interpolasi dan dapat berbeda dari angka pin, terutama di pegunungan dan pesisir. Jarak sampel menunjukkan kepadatan titik yang diminta. PM2.5 tersedia per titik.

Gradasi dipotong mengikuti daratan Indonesia pada batas skala 1:50 juta dari [Natural Earth, Admin 0 Countries](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/50m-admin-0-countries-2/). Pulau kecil dan detail garis pantai mengikuti skala sumber tersebut.

Ketuk legenda untuk mengatur warna dan animasi. Peta mengambil hingga 77 sampel yang lebih rapat di sekitar tampilan saat diperbesar. Tombol **Muat detail area** juga tersedia mulai tingkat zoom 5. Jarak sampel mengikuti zoom (0,9°, 0,5° atau 0,25°). Saat berpindah wilayah, grid kembali ke cakupan Jawa atau Indonesia. Data area dipakai kembali untuk jam dan lapisan yang berbeda selama masih berlaku di tab tersebut.

Untuk melihat Sumatra, Kalimantan, Bali, Nusa Tenggara, Maluku, atau Papua dari tampilan awal, pilih **Indonesia** dan salah satu lapisan cuaca seperti **Suhu**. Gunakan pencarian lokasi dan perbesar area untuk meminta sampel lebih rapat.

Tautan berbagi membawa jam yang dipilih. Jika jam sudah di luar rentang prakiraan yang tersedia saat penerima membuka tautan, halaman menampilkan pemberitahuan dan memakai jam saat ini.

Partikel menunjukkan arah tujuan angin dengan kecepatan relatif. Efek hujan mengikuti jumlah hujan per jam. Kartu langit menyesuaikan cuaca dan waktu setempat. Preferensi pengurangan gerak perangkat menonaktifkan animasi dekoratif. Simulasi perjalanan dan putaran jam dimulai atas perintah pengguna.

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
- Rute pilihan pengguna memakai [Valhalla FOSSGIS](https://valhalla.openstreetmap.de/) dan data [OpenStreetMap](https://www.openstreetmap.org/copyright). Koordinat dikirim saat pengguna meminta perhitungan. Waktu tempuh adalah estimasi mobil dan feri yang tidak mencakup jadwal kapal, antrean, lalu lintas langsung, atau kondisi keselamatan penyeberangan. Bila jalur tidak tersedia atau melebihi batas layanan, halaman menampilkan pesannya. [Kebijakan layanan demo](https://github.com/valhalla/valhalla#demo-server).
- Rute contoh Telkom–Braga dibuat dengan [Project OSRM](https://project-osrm.org/) dan disimpan di `data/route.json`.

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
