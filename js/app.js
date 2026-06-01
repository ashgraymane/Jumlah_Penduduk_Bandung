// ===============================
// 1. Konfigurasi basemap
// ===============================
// Basemap adalah peta dasar. Pada tutorial ini kita hanya memakai satu basemap Light.
// Dengan satu basemap, tampilan panel lebih sederhana dan tidak membutuhkan basemap switcher.
const BASEMAP = "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";

// ===============================
// 2. Inisialisasi peta MapLibre
// ===============================
// container: id elemen HTML tempat peta ditampilkan.
// style: URL style basemap Light.
// center: koordinat pusat peta [longitude, latitude] Bandung.
// zoom: tingkat kedekatan peta.
const map = new maplibregl.Map({
  container: "map",
  style: BASEMAP,
  center: [107.6191, -6.9175],
  zoom: 11
});

// Menambahkan tombol zoom dan kompas.
map.addControl(new maplibregl.NavigationControl(), "top-right");

// Variabel global untuk menyimpan data GeoJSON setelah dibaca.
let pendudukData = null;

// dynamic color expression and legend labels (computed after data load)
let populationColorExpr = null;
let populationLegendLabels = [];

// Nama source dan layer dibuat sebagai konstanta agar tidak salah ketik.
const SOURCE_ID = "penduduk-bandung-source";
const FILL_LAYER_ID = "penduduk-bandung-fill";
const LINE_LAYER_ID = "penduduk-bandung-outline";

// ===============================
// 3. Membaca file GeoJSON lokal
// ===============================
// File berada di folder data, sehingga path-nya ./data/bandung-penduduk.json
async function loadGeoJSON() {
  try {
    // Load both boundary and population data, then merge in-memory.
    const [kecRes, pendRes] = await Promise.all([
      fetch("./data/bandung-kecamatan.json"),
      fetch("./data/bandung-penduduk.json")
    ]);

    if (!kecRes.ok || !pendRes.ok) {
      throw new Error(`HTTP error: ${kecRes.status} / ${pendRes.status}`);
    }

    const kecData = await kecRes.json();
    const pendData = await pendRes.json();

    // Spatial join: compute representative point for each penduduk feature
    // and aggregate jumlah_pdd into the kecamatan polygons by point-in-polygon.
    function getRepresentativePoint(geom) {
      // Handle Polygon and MultiPolygon
      try {
        if (!geom) return null;
        if (geom.type === 'MultiPolygon') {
          // take first polygon's first ring
          const coords = geom.coordinates[0][0];
          return averageCoords(coords);
        }
        if (geom.type === 'Polygon') {
          const coords = geom.coordinates[0];
          return averageCoords(coords);
        }
      } catch (e) {
        return null;
      }
      return null;
    }

    function averageCoords(coords) {
      let sx = 0, sy = 0, n = 0;
      coords.forEach((c) => {
        if (!Array.isArray(c)) return;
        const lon = Number(c[0]);
        const lat = Number(c[1]);
        if (!isNaN(lon) && !isNaN(lat)) { sx += lon; sy += lat; n++; }
      });
      if (n === 0) return null;
      return [sx / n, sy / n];
    }

    function pointInPolygon(pt, polygonCoords) {
      // Ray-casting algorithm on outer ring only (assumes simple polygons)
      const x = pt[0], y = pt[1];
      let inside = false;
      const ring = polygonCoords[0];
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect = ((yi > y) !== (yj > y)) &&
          (x < (xj - xi) * (y - yi) / (yj - yi + 0.0) + xi);
        if (intersect) inside = !inside;
      }
      return inside;
    }

    // initialize kecamatan totals
    const kecByIndex = kecData.features.map((f) => {
      const p = Object.assign({}, f.properties || {});
      p.jumlah_pdd = 0;
      p.WADMKC = p.nama_wilayah || p.nama || '';
      p.NAMOBJ = p.WADMKC;
      return { properties: p, geometry: f.geometry };
    });

    // for each penduduk polygon, compute representative point and assign
    pendData.features.forEach((pf) => {
      const rep = getRepresentativePoint(pf.geometry);
      if (!rep) return;
      const jp = Number(pf.properties && (pf.properties.jumlah_pdd || pf.properties.jumlah) ) || 0;
      // find containing kecamatan
      for (let i = 0; i < kecData.features.length; i++) {
        const kc = kecData.features[i];
        const geom = kc.geometry;
        if (!geom) continue;
        if (geom.type === 'Polygon') {
          if (pointInPolygon(rep, geom.coordinates)) {
            kecByIndex[i].properties.jumlah_pdd += jp;
            break;
          }
        } else if (geom.type === 'MultiPolygon') {
          for (const poly of geom.coordinates) {
            if (pointInPolygon(rep, poly)) {
              kecByIndex[i].properties.jumlah_pdd += jp;
              i = i; // keep index
              break;
            }
          }
        }
      }
    });

    // build merged FeatureCollection from kecByIndex
    const merged = { type: 'FeatureCollection', features: kecByIndex.map((k, idx) => ({ type: 'Feature', properties: k.properties, geometry: kecData.features[idx].geometry })) };
    pendudukData = merged;

    // Output aggregated totals per kecamatan to browser console
    try {
      const totals = pendudukData.features.map((f) => ({
        nama: f.properties && (f.properties.WADMKC || f.properties.nama_wilayah || f.properties.NAMOBJ || ''),
        jumlah_pdd: f.properties && (f.properties.jumlah_pdd || 0)
      }));
      console.log('Aggregated population totals per kecamatan:');
      console.table(totals);
      const totalSum = totals.reduce((s, r) => s + (Number(r.jumlah_pdd) || 0), 0);
      console.log('Total aggregated population:', totalSum.toLocaleString('id-ID'));
    } catch (e) {
      console.warn('Failed to print aggregated totals', e);
    }

    // compute quantile breaks and prepare color expression + legend (4 classes)
    computePopulationQuantilesAndLegend(pendudukData, 4);

    addPendudukLayer();
    buildKecamatanFilter();
  } catch (error) {
    console.error("Gagal membaca GeoJSON:", error);
    alert("GeoJSON gagal dimuat. Pastikan file berada di folder data.");
  }
}

// ===============================
// 4. Menambahkan layer GeoJSON ke peta
// ===============================
function addPendudukLayer() {
  // Jika source atau layer sudah ada, hapus dulu agar tidak terjadi duplikasi.
  if (map.getLayer(FILL_LAYER_ID)) map.removeLayer(FILL_LAYER_ID);
  if (map.getLayer(LINE_LAYER_ID)) map.removeLayer(LINE_LAYER_ID);
  if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);

  // Source adalah sumber data spasial yang akan dibaca MapLibre.
  map.addSource(SOURCE_ID, {
    type: "geojson",
    data: pendudukData
  });

  // Layer fill untuk menampilkan polygon kecamatan.
  const fillPaint = {
    "fill-color": populationColorExpr || [
      "interpolate",
      ["linear"],
      ["get", "jumlah_pdd"],
      0, "#fff7bc",
      10000, "#fec44f",
      25000, "#d95f0e",
      50000, "#7f2704"
    ],
    "fill-opacity": 0.72
  };

  map.addLayer({
    id: FILL_LAYER_ID,
    type: "fill",
    source: SOURCE_ID,
    paint: fillPaint
  });

  // Layer garis batas agar polygon lebih mudah dibaca.
  map.addLayer({
    id: LINE_LAYER_ID,
    type: "line",
    source: SOURCE_ID,
    paint: {
      "line-color": "#0f172a",
      "line-width": 0.7,
      "line-opacity": 0.65
    }
  });
}

// Compute quantile breaks and generate a MapLibre step expression
function computePopulationQuantilesAndLegend(featureCollection, classes) {
  const values = featureCollection.features
    .map((f) => Number(f.properties && f.properties.jumlah_pdd) || 0)
    .filter((v) => v > 0)
    .sort((a, b) => a - b);

  if (!values.length) {
    populationColorExpr = null;
    populationLegendLabels = [];
    return;
  }

  // compute quantiles with linear interpolation to avoid duplicate breaks
  const quantiles = [];
  const n = values.length;
  for (let i = 1; i < classes; i++) {
    const q = i / classes;
    const pos = q * (n - 1);
    const lo = Math.floor(pos);
    const hi = Math.ceil(pos);
    if (lo === hi) quantiles.push(values[lo]);
    else {
      const frac = pos - lo;
      const v = values[lo] + frac * (values[hi] - values[lo]);
      quantiles.push(v);
    }
  }

  // Viridis 4-color palette (purple -> blue -> green -> yellow)
  const colors = ["#440154", "#31688e", "#35b779", "#fde725"].slice(0, classes);

  // build interpolate expression: interpolate(linear, coalesce(get('jumlah_pdd'),0), 0, color0, q1, color1, q2, color2, ...)
  const expr = ["interpolate", ["linear"], ["coalesce", ["get", "jumlah_pdd"], 0], 0, colors[0]];
  for (let i = 0; i < quantiles.length; i++) {
    expr.push(quantiles[i]);
    expr.push(colors[i + 1] || colors[colors.length - 1]);
  }

  populationColorExpr = expr;

  // build legend labels as ranges
  const labels = [];
  const fmt = (n) => n.toLocaleString("id-ID");
  const min = values[0];
  const max = values[values.length - 1];

  const compact = (n) => {
    if (n >= 1000) {
      const v = Math.round((n / 1000) * 10) / 10; // one decimal
      return v % 1 === 0 ? `${v.toFixed(0)}k` : `${v.toFixed(1)}k`;
    }
    return fmt(Math.round(n));
  };

  let lower = min;
  for (let i = 0; i < quantiles.length; i++) {
    const upper = quantiles[i];
    labels.push(`${compact(lower)} – ${compact(upper)}`);
    lower = upper + 1;
  }
  labels.push(`${compact(lower)} – ${compact(max)}`);

  populationLegendLabels = labels;

  // update legend DOM (four items expected)
  const legendItems = document.querySelectorAll('.legend-item');
  if (legendItems && legendItems.length >= labels.length) {
      const colorPalette = ["#440154", "#31688e", "#35b779", "#fde725"];
    for (let i = 0; i < labels.length; i++) {
      legendItems[i].innerHTML = `<span style="background:${colorPalette[i]}"></span> ${labels[i]}`;
    }
  }
}

// ===============================
// 5. Membuat dropdown filter kecamatan
// ===============================
function buildKecamatanFilter() {
  const select = document.getElementById("kecamatanSelect");

  // Kosongkan option lama agar tidak dobel jika fungsi terpanggil ulang.
  select.innerHTML = '<option value="all">Semua Kecamatan</option>';

  // Ambil semua nilai WADMKC dari fitur GeoJSON.
  const kecamatanList = pendudukData.features
    .map((feature) => feature.properties.WADMKC)
    .filter(Boolean);

  // Buat daftar unik dan urutkan alfabetis.
  const uniqueKecamatan = [...new Set(kecamatanList)].sort();

  // Tambahkan setiap kecamatan sebagai option di dropdown.
  uniqueKecamatan.forEach((namaKecamatan) => {
    const option = document.createElement("option");
    option.value = namaKecamatan;
    option.textContent = namaKecamatan;
    select.appendChild(option);
  });
}

// ===============================
// 6. Menerapkan filter layer
// ===============================
function applyKecamatanFilter(kecamatan) {
  if (kecamatan === "all") {
    map.setFilter(FILL_LAYER_ID, null);
    map.setFilter(LINE_LAYER_ID, null);
    return;
  }

  // Filter MapLibre: tampilkan fitur yang atribut WADMKC-nya sama dengan pilihan user.
  const filter = ["==", ["get", "WADMKC"], kecamatan];
  map.setFilter(FILL_LAYER_ID, filter);
  map.setFilter(LINE_LAYER_ID, filter);

  // Zoom otomatis ke wilayah kecamatan yang dipilih.
  zoomToKecamatan(kecamatan);
}

// ===============================
// 7. Zoom otomatis ke kecamatan terpilih
// ===============================
function zoomToKecamatan(kecamatan) {
  const selectedFeatures = pendudukData.features.filter(
    (feature) => feature.properties.WADMKC === kecamatan
  );

  if (selectedFeatures.length === 0) return;

  const bounds = new maplibregl.LngLatBounds();

  selectedFeatures.forEach((feature) => {
    extendBoundsByCoordinates(bounds, feature.geometry.coordinates);
  });

  map.fitBounds(bounds, {
    padding: 60,
    duration: 900
  });
}

// Fungsi rekursif untuk membaca koordinat Polygon atau MultiPolygon.
function extendBoundsByCoordinates(bounds, coordinates) {
  coordinates.forEach((coord) => {
    if (typeof coord[0] === "number" && typeof coord[1] === "number") {
      bounds.extend(coord);
    } else {
      extendBoundsByCoordinates(bounds, coord);
    }
  });
}

// ===============================
// 8. Popup ketika polygon diklik
// ===============================
function setupPopup() {
  // Popup akan muncul saat user klik polygon pada layer fill.
  map.on("click", FILL_LAYER_ID, (event) => {
    const props = event.features[0].properties;

    const popupHTML = `
      <div>
        <div class="popup-title">${props.NAMOBJ || "Tanpa Nama"}</div>
        <div class="popup-row"><b>Kecamatan:</b> ${props.WADMKC || "-"}</div>
        <div class="popup-row"><b>Jumlah Penduduk:</b> ${Number(props.jumlah_pdd || 0).toLocaleString("id-ID")} jiwa</div>
        <div class="popup-row"><b>Luas:</b> ${props.luas ? Number(props.luas).toFixed(2) : "-"} km²</div>
      </div>
    `;

    new maplibregl.Popup({
      closeButton: true,
      closeOnClick: true
    })
      .setLngLat(event.lngLat)
      .setHTML(popupHTML)
      .addTo(map);
  });

  // Ubah cursor menjadi pointer saat mouse berada di atas polygon.
  map.on("mouseenter", FILL_LAYER_ID, () => {
    map.getCanvas().style.cursor = "pointer";
  });

  map.on("mouseleave", FILL_LAYER_ID, () => {
    map.getCanvas().style.cursor = "";
  });
}

// ===============================
// 9. Event listener untuk UI
// ===============================
// Kita hanya menyediakan filter kecamatan dan tombol reset.
document.getElementById("kecamatanSelect").addEventListener("change", (event) => {
  applyKecamatanFilter(event.target.value);
});

document.getElementById("resetFilterBtn").addEventListener("click", () => {
  document.getElementById("kecamatanSelect").value = "all";
  applyKecamatanFilter("all");

  map.flyTo({
    center: [107.6191, -6.9175],
    zoom: 11
  });
});

// ===============================
// 10. Memuat data dan popup saat peta siap
// ===============================
// Karena hanya ada satu basemap, cukup memuat data setelah peta selesai dimuat.
map.on("load", () => {
  loadGeoJSON();
  setupPopup();
});

