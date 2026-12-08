// 日本の端。Android 版 core/Extremes.kt を書き移したもの。
// 端のデータは extremes.json(Android 版の tools/build_extremes.py)。

export const REACHED_M = 1000;
export const NEAR_M = 10000;
export const DIRS = ["n", "e", "s", "w"];

export const dirLabel = (d) => ({ n: "最北端", e: "最東端", s: "最南端" })[d] ?? "最西端";
export const islandLabel = (i) => ({ hokkaido: "北海道", honshu: "本州", kyushu: "九州", shikoku: "四国" })[i] ?? "";
export const ownLabel = (d) => dirLabel(d).replace(/端$/, "");

/** "reached" / "near" / "far"。 */
export function stage(m) {
  if (m == null || !Number.isFinite(m)) return "far";
  if (m <= REACHED_M) return "reached";
  if (m <= NEAR_M) return "near";
  return "far";
}

/** 2点の距離[m](平面の近似)。 */
export function distanceM(lat1, lon1, lat2, lon2) {
  const k = Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot((lat1 - lat2) * 110950, (lon1 - lon2) * 111320 * k);
}

/** 各端への、点のいちばん近い距離[m]。点がなければすべて Infinity。 */
export function closest(points, list) {
  const out = new Float64Array(list.length).fill(Infinity);
  if (!points.length) return out;
  for (let i = 0; i < list.length; i++) {
    const e = list[i];
    let best = Infinity;
    for (const p of points) {
      const dy = (p.lat - e.lat) * 110950;
      if (dy >= best || -dy >= best) continue;
      const d = distanceM(p.lat, p.lon, e.lat, e.lon);
      if (d < best) best = d;
    }
    out[i] = best;
  }
  return out;
}

const firstMax = (pts, key) => { let b = null; for (const p of pts) if (b == null || key(p) > key(b)) b = p; return b; };
const firstMin = (pts, key) => { let b = null; for (const p of pts) if (b == null || key(p) < key(b)) b = p; return b; };

/** 点の最北・最東・最南・最西。 */
export function own(points) {
  return {
    n: firstMax(points, (p) => p.lat), e: firstMax(points, (p) => p.lon),
    s: firstMin(points, (p) => p.lat), w: firstMin(points, (p) => p.lon),
  };
}

/** 自分の端の市町村(その向きで端から順に見て、市町村に入る最初の点)。 */
export function ownCity(points, dir, cityName, tries = 300) {
  const key = { n: (p) => p.lat, e: (p) => p.lon, s: (p) => -p.lat }[dir] ?? ((p) => -p.lon);
  const sorted = points.map((p, i) => [p, i]).sort((a, b) => key(b[0]) - key(a[0]) || a[1] - b[1]);
  for (const [p] of sorted.slice(0, tries)) { const n = cityName(p); if (n != null) return n; }
  return null;
}

/** この旅で新しく到達した端・あと少しに入った端(到達を先に、近い順)。 */
export function findings(trip, before) {
  const out = [];
  for (let i = 0; i < trip.length; i++) {
    const now = stage(trip[i]);
    const was = stage(before[i]);
    if (now === "reached" && was !== "reached") out.push({ kind: "REACHED", index: i, meters: trip[i] });
    else if (now === "near" && was === "far") out.push({ kind: "NEAR", index: i, meters: trip[i] });
  }
  return out.sort((a, b) => (a.kind === b.kind ? a.meters - b.meters : a.kind === "REACHED" ? -1 : 1));
}

export function minOf(a, b) {
  const n = Math.max(a.length, b.length);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(a[i] ?? Infinity, b[i] ?? Infinity);
  return out;
}

/** 1km 未満は m、それ以上は km。 */
export function kmText(m) {
  return m < 100000 ? (m / 1000).toFixed(1) : Math.round(m / 1000).toLocaleString("ja-JP");
}
export function distanceText(m) {
  return m < REACHED_M ? `${Math.round(m)} m まで近づいた` : `あと ${kmText(m)} km`;
}
export const extremeKind = (e) =>
  e.layer === "mainland" ? `本土の${dirLabel(e.dir)}` : e.layer === "island" ? `${islandLabel(e.island)}の${dirLabel(e.dir)}` : `${e.pref}の${dirLabel(e.dir)}`;
export const extremeWhere = (e) => e.pref + e.city;
