// 通信がなくても開けるように、アプリの部品を端末に置いておく。
// 中身を変えたら VERSION を上げる(古い置き場を消して取り直す)。
const VERSION = "2026-12-08.2";
const FILES = [
  "./", "index.html", "styles.css", "app.js", "store.js", "manifest.webmanifest",
  "map.js", "vendor/maplibre-gl.js", "vendor/maplibre-gl.css", "vendor/pmtiles.js",
  "core/area-index.js", "core/score.js", "core/gpx.js", "core/track.js", "core/extremes.js", "core/discoveries.js",
  "data/areas.bin", "data/japan_map.json", "data/places.json", "data/extremes.json",
  "data/map_vector_layers.json", "data/prefecture_borders.geojson", "data/coastline.geojson", "data/city_labels.geojson",
  "fonts/zen_maru_medium.ttf", "fonts/zen_maru_bold.ttf", "fonts/outfit.ttf",
  "icons/icon-180.png", "icons/icon-192.png", "icons/icon-512.png",
];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
