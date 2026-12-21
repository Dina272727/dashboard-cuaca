# Langit · Peta Cuaca Indonesia

> Dashboard interaktif prakiraan cuaca dan PM2.5 per jam untuk kota-kota di Indonesia dari Open-Meteo, dilengkapi evaluasi akurasi prakiraan terhadap pengamatan bandara NOAA.

🌐 [Demo publik](https://dashboard-cuaca-sigma.vercel.app/) · Versi yang diperiksa pada 21 Desember 2026 berasal dari PR #1. Desain baru dan peta galat stasiun tersedia di branch lokal ini.

## Menjelajahi Langit

Navigasi tetap di atas layar. Pilihan lokasi dan waktu bertahan saat berpindah halaman dalam tab yang sama. Setiap halaman bisa dibuka langsung lewat alamatnya.

- **Jelajah** (`#jelajah`) menampilkan peta lima kota Jawa atau sepuluh kota Indonesia. Cari lokasi atau klik peta untuk menambah satu titik. Ketuk pin untuk ringkasan. Gunakan tombol layar penuh dan penggeser waktu dari kemarin sampai lusa. Putar pada 1×, 3× atau 6×. Tekan Esc untuk keluar dari layar penuh.
- **Bandingkan** (`#bandingkan`) memperlihatkan selisih dua sampai empat kota terhadap kota nomor satu. Area berwarna, minimum, maksimum dan rata-rata pada grafik garis mengikuti kota acuan. Grafik batang mulai dari nol dan menunjukkan rata-rata lintas kota pada jam terpilih. Angka di tengah donat menghitung jam pada rentang PM2.5 dominan atau pilihan pengguna. Klik temuan untuk menyorot buktinya.
- **Aktivitas** (`#aktivitas`) mengurutkan pilihan waktu berdasarkan aktivitas, durasi dan kondisi prakiraan. Buka kriteria untuk memeriksa alasan di balik skor.
- **Perjalanan** (`#perjalanan`) membandingkan tiga waktu berangkat pada rute tetap Telkom University–Jalan Braga. Warna segmen dan delapan pin mewakili peluang hujan saat melewati titik tersebut. Gunakan Putar atau geser posisi kendaraan. Durasi mengikuti rute statis tanpa data lalu lintas langsung.
- **Evaluasi** (`#evaluasi`) membandingkan prakiraan suhu 24 jam dengan METAR di enam bandara selama 7 atau 30 hari. Ringkasan menampilkan rata-rata galat absolut (MAE), bias dan profil per jam. Peta mengurutkan MAE pada jam UTC yang sama di semua stasiun yang memenuhi syarat. Diperlukan minimal 24 pasangan dari tiga tanggal UTC. MAE yang sama setelah pembulatan dua desimal mendapat peringkat sama. Klik pin untuk melihat grafik, pasangan data dan matriks jam lokal. Metrik detail memakai seluruh pasangan valid stasiun.
- **Tentang** (`#sumber`) memuat metode, tautan sumber dan nama anggota.

### Membaca warna peta

Angka pada pin berasal dari prakiraan model untuk koordinat yang diminta. Warna di antaranya diinterpolasi dari 78 sampel di sekitar Jawa (13 × 6 dengan jarak 0,9° atau sekitar 100 km). Warna dapat berbeda dari pin, terutama di pegunungan dan pesisir. Jarak sampel bukan ukuran ketelitian model. Di luar cakupan atau saat sampel gagal dimuat, gunakan pin dan daftar lokasi. PM2.5 hanya tersedia per titik.

Ketuk legenda untuk mengatur warna dan animasi. Pada zoom 5 atau lebih, pilih **Muat grid di tengah peta** untuk mengambil 77 sampel di sekitar tampilan dalam wilayah Indonesia. Jarak sampel mengikuti zoom (0,9°, 0,5° atau 0,25°). Setiap pemuatan area meminta satu kelompok koordinat untuk empat hari. Menggeser jam dan mengganti lapisan memakai kembali data tersebut.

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
