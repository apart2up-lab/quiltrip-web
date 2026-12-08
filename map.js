// 地図(MapLibre GL JS)。Android 版 TrackMap の見た目に合わせる。
// 下地は国土地理院最適化ベクトルタイル(PMTiles)を Android 版と同じ色で描き、ズームで切り替える:
// 9未満は白地図(w-)、9〜13は色つき(v-)、13以上は単色(m-)。層は data/map_vector_layers.json(Android 版の写し)。
// iPhone は WebGL の地図をたくさん作れないので、地図は1つだけ作り、画面ごとに置き場所を移す。
/* global maplibregl, pmtiles */

const VECTOR_URL = "pmtiles://https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/optimal_bvmap-v1.pmtiles";
const GLYPHS = "https://gsi-cyberjapan.github.io/optimal_bvmap/glyphs/{fontstack}/{range}.pbf";
const ANCHOR = "quiltrip-anchor";
const COLOR_FROM = 9;
const MONO_FROM = 13;
const TRACK = "#C2410C";
export const STAGE_GREEN = ["#BFDCC6", "#A3CDAE", "#86BC95", "#6FA582", "#4E8A64", "#2F5A43"];
const EMPTY = { type: "FeatureCollection", features: [] };

let map = null;
let el = null;
let ready = null;
let onTrackClick = null;
let onMarkerClick = null;

function zoomed(layer, from, to) {
  const l = { ...layer };
  const min = Math.max(l.minzoom ?? 0, from);
  const max = Math.min(l.maxzoom ?? 24, to);
  if (min > 0) l.minzoom = min; else delete l.minzoom;
  if (max < 24) l.maxzoom = max; else delete l.maxzoom;
  return min < max ? l : null;
}

function style(vector) {
  const part = (set, half) => vector?.[set]?.[half] ?? [];
  const layers = [{ id: "background", type: "background", paint: { "background-color": "#F3F1EC" } }];
  for (const l of part("blank", "below")) layers.push(zoomed(l, 0, COLOR_FROM));
  for (const l of part("color", "below")) layers.push(zoomed(l, COLOR_FROM, MONO_FROM));
  for (const l of part("mono", "below")) layers.push(zoomed(l, MONO_FROM, 24));
  layers.push({ id: ANCHOR, type: "background", paint: { "background-opacity": 0 } });
  for (const l of part("color", "above")) layers.push(zoomed(l, COLOR_FROM, MONO_FROM));
  for (const l of part("mono", "above")) layers.push(zoomed(l, MONO_FROM, 24));
  return {
    version: 8,
    glyphs: GLYPHS,
    sources: { "gsi-vector": { type: "vector", url: VECTOR_URL, attribution: '<a href="https://github.com/gsi-cyberjapan/optimal_bvmap" target="_blank">国土地理院最適化ベクトルタイル</a>' } },
    layers: layers.filter(Boolean),
  };
}

const borderWidth = ["interpolate", ["linear"], ["zoom"], 6, 1.4, 10, 2.4, 14, 3.2];

function addLayers(prefBorders, coastline, cityLabels) {
  map.addSource("cities", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "city-fill", type: "fill", source: "cities", paint: { "fill-color": ["get", "color"], "fill-opacity": 0.55 } }, ANCHOR);
  map.addLayer({ id: "city-outline", type: "line", source: "cities", paint: { "line-color": "#2F5A43", "line-width": 1.1, "line-opacity": 0.5 } }, ANCHOR);
  map.addSource("pref-borders", { type: "geojson", data: prefBorders });
  map.addLayer({ id: "pref-border", type: "line", source: "pref-borders", layout: { "line-join": "round" }, paint: { "line-color": "#4A4550", "line-width": borderWidth, "line-opacity": 0.75 } });
  map.addSource("coastline", { type: "geojson", data: coastline });
  map.addLayer({ id: "coast-line", type: "line", source: "coastline", maxzoom: COLOR_FROM, layout: { "line-join": "round" }, paint: { "line-color": "#4A4550", "line-width": borderWidth, "line-opacity": 0.75 } });
  const line = (id, src, width, opacity) => ({ id, type: "line", source: src, layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": TRACK, "line-width": width, "line-opacity": opacity } });
  map.addSource("tracks", { type: "geojson", data: EMPTY });
  map.addSource("focus", { type: "geojson", data: EMPTY });
  map.addLayer(line("past-line", "tracks", 2.5, 0.75));
  map.addLayer(line("focus-line", "focus", 4.5, 1));
  // 押しやすいように、見えない太い線を重ねる
  map.addLayer({ id: "track-hit", type: "line", source: "tracks", paint: { "line-color": "#000", "line-width": 18, "line-opacity": 0 } });
  map.addSource("city-labels", { type: "geojson", data: cityLabels });
  map.addLayer({
    id: "city-labels", type: "symbol", source: "city-labels", minzoom: 7.5,
    layout: {
      "text-field": ["get", "name"], "text-font": ["NotoSansJP-Regular"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 8, 10.5, 12, 13, 15, 14], "text-padding": 4, "symbol-sort-key": ["get", "rank"],
    },
    paint: { "text-color": "#4A4D47", "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 },
  });
  map.addSource("markers", { type: "geojson", data: EMPTY });
  map.addLayer({ id: "marker-dot", type: "circle", source: "markers", paint: {
    "circle-radius": ["case", ["get", "big"], 8, 5.5], "circle-color": ["get", "color"], "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 2,
  } });
  map.addLayer({ id: "marker-label", type: "symbol", source: "markers", filter: ["get", "big"], layout: {
    "text-field": ["get", "name"], "text-font": ["NotoSansJP-Regular"], "text-size": 12, "text-offset": [0, 1.3], "text-anchor": "top",
  }, paint: { "text-color": "#2A2B28", "text-halo-color": "#FFFFFF", "text-halo-width": 1.6 } });

  map.on("click", "track-hit", (e) => { const id = e.features?.[0]?.properties?.id; if (id && onTrackClick) onTrackClick(id); });
  map.on("click", "marker-dot", (e) => { const id = e.features?.[0]?.properties?.id; if (id && onMarkerClick) onMarkerClick(id); });
  for (const id of ["track-hit", "marker-dot"]) {
    map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
    map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
  }
}

/** 地図を作る(1回だけ)。最初に見せる置き場所 host の中に作る(大きさが 0 の所では描けないため)。 */
function init(host) {
  if (ready) return ready;
  maplibregl.addProtocol("pmtiles", new pmtiles.Protocol().tile);
  el = document.createElement("div");
  el.className = "map";
  ready = Promise.all(
    ["data/map_vector_layers.json", "data/prefecture_borders.geojson", "data/coastline.geojson", "data/city_labels.geojson"].map((u) => fetch(u).then((r) => r.json())),
  ).then(([vector, borders, coast, labels]) => new Promise((resolve) => {
    host.appendChild(el);
    map = new maplibregl.Map({
      container: el, style: style(vector), center: [137.5, 37.5], zoom: 4.3, minZoom: 4, maxZoom: 19,
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.on("load", () => { addLayers(borders, coast, labels); resolve(map); });
  }));
  return ready;
}

/** 地図をこの要素の中へ移す。 */
export async function mount(host) {
  await init(host);
  if (el.parentNode !== host) host.appendChild(el);
  map.resize();
  return map;
}

export function setHandlers({ track, marker }) { onTrackClick = track ?? null; onMarkerClick = marker ?? null; }

/** 市町村の塗り。cities: [{ code, stage, polygons }](polygons は [[[lon, lat], ...], ...] の並び)。 */
export function setCities(cities) {
  map.getSource("cities").setData({
    type: "FeatureCollection",
    features: cities.map((c) => ({ type: "Feature", properties: { code: c.code, color: STAGE_GREEN[c.stage] }, geometry: { type: "MultiPolygon", coordinates: c.polygons } })),
  });
}

/** 旅の点を線の形に(線分ごとに分ける)。 */
function lines(trip) {
  const out = [];
  let cur = null, seg = null;
  for (const p of trip.points) {
    if (!cur || p.seg !== seg) { if (cur && cur.length > 1) out.push(cur); cur = []; seg = p.seg; }
    cur.push([p.lon, p.lat]);
  }
  if (cur && cur.length > 1) out.push(cur);
  return { type: "Feature", properties: { id: trip.id }, geometry: { type: "MultiLineString", coordinates: out } };
}

export function setTracks(trips) { map.getSource("tracks").setData({ type: "FeatureCollection", features: trips.map(lines) }); }
export function setFocus(trip) { map.getSource("focus").setData(trip ? { type: "FeatureCollection", features: [lines(trip)] } : EMPTY); }

/** 印(日本の端など)。[{ id, lat, lon, color, big, name }]。 */
export function setMarkers(list) {
  map.getSource("markers").setData({
    type: "FeatureCollection",
    features: list.map((m) => ({ type: "Feature", properties: { id: m.id, color: m.color, big: !!m.big, name: m.name ?? "" }, geometry: { type: "Point", coordinates: [m.lon, m.lat] } })),
  });
}

/** 点が入るように地図を動かす。 */
export function fit(points, { padding = 40, maxZoom = 14, animate = false } = {}) {
  if (!points.length) { map.jumpTo({ center: [137.5, 37.5], zoom: 4.3 }); return; }
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const p of points) { if (p.lon < w) w = p.lon; if (p.lon > e) e = p.lon; if (p.lat < s) s = p.lat; if (p.lat > n) n = p.lat; }
  map.fitBounds([[w, s], [e, n]], { padding, maxZoom, animate });
}

export function jump(lat, lon, zoom) { map.jumpTo({ center: [lon, lat], zoom }); }
