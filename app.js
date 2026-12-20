
// =====================================
// KOORDINAT SETIAP KOTA
// =====================================

const cities = {
    bandung: { name: "Bandung", lat: -6.9175, lon: 107.6191 },
    jakarta: { name: "Jakarta", lat: -6.2088, lon: 106.8456 },
    surabaya: { name: "Surabaya", lat: -7.2575, lon: 112.7521 },
    yogyakarta: { name: "Yogyakarta", lat: -7.7956, lon: 110.3695 },
    semarang: { name: "Semarang", lat: -6.9667, lon: 110.4167 }
};

let lineChart, barChart, doughnutChart;


// =====================================
// MENGAMBIL DATA CUACA
// =====================================

async function getWeather(city) {
    const data = cities[city];

    const url = `https://api.open-meteo.com/v1/forecast?latitude=${data.lat}&longitude=${data.lon}&hourly=temperature_2m,relative_humidity_2m&forecast_days=1&timezone=Asia%2FBangkok`;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("Gagal mengambil data cuaca");
    }

    return await response.json();
}


// =====================================
// MENGAMBIL DATA KUALITAS UDARA
// =====================================

async function getAirQuality(city) {
    const data = cities[city];

    const url = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${data.lat}&longitude=${data.lon}&hourly=pm2_5&forecast_days=1&timezone=Asia%2FBangkok`;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("Gagal mengambil data kualitas udara");
    }

    return await response.json();
}


// =====================================
// MENGHITUNG RATA-RATA
// =====================================

function average(values) {
    const valid = values.filter(
        value => value !== null && Number.isFinite(value)
    );

    if (!valid.length) return null;

    return valid.reduce((a, b) => a + b, 0) / valid.length;
}


// =====================================
// KATEGORI KUALITAS UDARA PM2.5
// =====================================

function categoryPM25(value) {
    if (value === null) return "Tidak tersedia";
    if (value <= 15) return "Baik";
    if (value <= 55) return "Sedang";
    if (value <= 150) return "Buruk";

    return "Sangat Buruk";
}


// =====================================
// MENGAMBIL DATA SELURUH KOTA
// =====================================

async function getAllCitiesData() {
    const results = await Promise.all(
        Object.keys(cities).map(async city => {
            const [weather, air] = await Promise.all([
                getWeather(city),
                getAirQuality(city)
            ]);

            return {
                name: cities[city].name,
                temperature: average(weather.hourly.temperature_2m),
                pmValues: air.hourly.pm2_5
            };
        })
    );

    return results;
}


// =====================================
// KONFIGURASI ANIMASI GRAFIK
// =====================================

const chartAnimation = {
    duration: 1200,
    easing: "easeInOutQuart"
};


// =====================================
// MEMBUAT DAN MEMPERBARUI GRAFIK
// =====================================

function drawCharts(weather, air, allCities) {

    const times = weather.hourly.time.map(
        time => time.slice(11, 16)
    );

    const temperatures = weather.hourly.temperature_2m;
    const humidity = weather.hourly.relative_humidity_2m;
    const pmValues = air.hourly.pm2_5;


    // =================================
    // LINE CHART
    // =================================

    if (lineChart) lineChart.destroy();

    lineChart = new Chart(
        document.getElementById("lineChart"),
        {
            type: "line",

            data: {
                labels: times,

                datasets: [
                    {
                        label: "Suhu (°C)",
                        data: temperatures,
                        borderColor: "#168aad",
                        backgroundColor: "rgba(22,138,173,0.12)",
                        fill: true,
                        yAxisID: "y",
                        tension: 0.3
                    },
                    {
                        label: "PM2.5 (µg/m³)",
                        data: pmValues,
                        borderColor: "#f08c46",
                        backgroundColor: "rgba(240,140,70,0.10)",
                        fill: true,
                        yAxisID: "y1",
                        tension: 0.3
                    }
                ]
            },

            options: {
                responsive: true,
                animation: chartAnimation,

                interaction: {
                    mode: "index",
                    intersect: false
                },

                scales: {
                    y: {
                        type: "linear",
                        position: "left",
                        title: {
                            display: true,
                            text: "Suhu (°C)"
                        }
                    },

                    y1: {
                        type: "linear",
                        position: "right",
                        title: {
                            display: true,
                            text: "PM2.5 (µg/m³)"
                        },
                        grid: {
                            drawOnChartArea: false
                        }
                    }
                }
            }
        }
    );


    // =================================
    // BAR CHART: PERBANDINGAN 5 KOTA
    // =================================

    if (barChart) barChart.destroy();

    barChart = new Chart(
        document.getElementById("barChart"),
        {
            type: "bar",

            data: {
                labels: allCities.map(city => city.name),

                datasets: [{
                    label: "Suhu Rata-rata (°C)",

                    data: allCities.map(
                        city => city.temperature
                    ),

                    backgroundColor: "#168aad",
                    borderRadius: 6
                }]
            },

            options: {
                responsive: true,
                animation: chartAnimation,

                scales: {
                    y: {
                        beginAtZero: false,

                        title: {
                            display: true,
                            text: "Suhu (°C)"
                        }
                    }
                }
            }
        }
    );


    // =================================
    // DOUGHNUT CHART: KATEGORI PM2.5
    // =================================

    const validPM = pmValues.filter(
        value => value !== null && Number.isFinite(value)
    );

    const categories = [
        "Baik",
        "Sedang",
        "Buruk",
        "Sangat Buruk"
    ];

    const categoryCounts = categories.map(category =>
        validPM.filter(
            value => categoryPM25(value) === category
        ).length
    );

    if (doughnutChart) doughnutChart.destroy();

    doughnutChart = new Chart(
        document.getElementById("doughnutChart"),
        {
            type: "doughnut",

            data: {
                labels: categories,

                datasets: [{
                    data: categoryCounts,

                    backgroundColor: [
                        "#52b788",
                        "#ffd166",
                        "#f08c46",
                        "#d62828"
                    ],

                    borderWidth: 2
                }]
            },

            options: {
                responsive: true,
                animation: chartAnimation,

                plugins: {
                    legend: {
                        position: "bottom"
                    },

                    tooltip: {
                        callbacks: {
                            label: function(context) {

                                const total = context.dataset.data.reduce(
                                    (sum, value) => sum + value,
                                    0
                                );

                                const count = context.raw;

                                const percentage = total > 0
                                    ? (count / total * 100).toFixed(1)
                                    : 0;

                                return `${context.label}: ${percentage}% (${count} jam)`;
                            }
                        }
                    }
                }
            }
        }
    );


    // =================================
    // MEMPERBARUI KARTU INFORMASI
    // =================================

    const tempAverage = average(temperatures);
    const humidityAverage = average(humidity);
    const pmAverage = average(pmValues);

    const category = categoryPM25(pmAverage);

    document.getElementById("temperature").textContent =
        tempAverage === null
            ? "Tidak tersedia"
            : tempAverage.toFixed(1) + " °C";

    document.getElementById("humidity").textContent =
        humidityAverage === null
            ? "Tidak tersedia"
            : humidityAverage.toFixed(1) + " %";

    document.getElementById("pm25").textContent =
        pmAverage === null
            ? "Tidak tersedia"
            : pmAverage.toFixed(1) + " µg/m³ (" + category + ")";


    // =================================
    // WAKTU PEMBARUAN DASHBOARD
    // =================================

    const lastUpdate = document.getElementById("lastUpdate");

    if (lastUpdate) {
        lastUpdate.textContent = new Date().toLocaleString(
            "id-ID",
            {
                timeZone: "Asia/Jakarta",
                dateStyle: "long",
                timeStyle: "short"
            }
        );
    }
}


// =====================================
// MEMUAT DASHBOARD
// =====================================

async function loadDashboard(city) {

    try {

        document.getElementById("temperature").textContent = "Memuat...";
        document.getElementById("humidity").textContent = "Memuat...";
        document.getElementById("pm25").textContent = "Memuat...";

        const [weather, air, allCities] = await Promise.all([
            getWeather(city),
            getAirQuality(city),
            getAllCitiesData()
        ]);

        drawCharts(weather, air, allCities);

    } catch (error) {

        console.error(error);

        document.getElementById("temperature").textContent = "Gagal dimuat";
        document.getElementById("humidity").textContent = "Gagal dimuat";
        document.getElementById("pm25").textContent = "Gagal dimuat";

        alert("Data gagal dimuat. Periksa koneksi internet dan coba lagi.");
    }
}


// =====================================
// DROPDOWN PILIHAN KOTA
// =====================================

document.getElementById("city").addEventListener(
    "change",
    function () {
        loadDashboard(this.value);
    }
);


// =====================================
// PERTAMA KALI DASHBOARD DIBUKA
// =====================================

loadDashboard("bandung");
