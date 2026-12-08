// 市町村の境界と、点がどの市町村に入るかの判定。
// Android 版 core/AreaIndex.kt を書き移したもの(判定の結果が同じになるよう、式と順番をそのままにしてある)。
// データは areas.bin(形式は Android 版の tools/build_areas.py。Java の DataOutputStream で書かれている)。

const SCALE = 100000;
const BUCKET = 10000; // 0.1度

const bucket = (v) => Math.floor(v / BUCKET);
const key = (gx, gy) => gx * 100000 + gy;

/** 外側の輪と穴を合わせた偶奇判定(穴の中は外になる)。 */
function contains(rings, x, y) {
  let inside = false;
  for (const r of rings) {
    const n = r.length / 2;
    let j = n - 1;
    for (let i = 0; i < n; i++) {
      const xi = r[2 * i], yi = r[2 * i + 1];
      const xj = r[2 * j], yj = r[2 * j + 1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      j = i;
    }
  }
  return inside;
}

export class AreaIndex {
  constructor(shapes) {
    this.shapes = shapes;
    this.areas = shapes.map((s) => s.area);
    this.byCode = new Map(shapes.map((s) => [s.area.code, s]));
    this.grid = new Map();
    for (const s of shapes) {
      for (let gx = bucket(s.minLon); gx <= bucket(s.maxLon); gx++) {
        for (let gy = bucket(s.minLat); gy <= bucket(s.maxLat); gy++) {
          const k = key(gx, gy);
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(s);
        }
      }
    }
  }

  /** 点が入る市町村({code, name, pref})。どこにも入らなければ null。 */
  find(lat, lon) {
    const x = Math.round(lon * SCALE);
    const y = Math.round(lat * SCALE);
    const candidates = this.grid.get(key(bucket(x), bucket(y)));
    if (!candidates) return null;
    for (const s of candidates) {
      if (x < s.minLon || x > s.maxLon || y < s.minLat || y > s.maxLat) continue;
      if (s.polygons.some((rings) => contains(rings, x, y))) return s.area;
    }
    return null;
  }

  area(code) {
    return this.byCode.get(code)?.area ?? null;
  }

  /** 市町村の形(GeoJSON の MultiPolygon の座標)。 */
  polygons(code) {
    const s = this.byCode.get(code);
    if (!s) return [];
    return s.polygons.map((rings) => rings.map((r) => {
      const out = new Array(r.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = [r[2 * i] / SCALE, r[2 * i + 1] / SCALE];
      return out;
    }));
  }

  /** areas.bin(ArrayBuffer)を読む。 */
  static load(buffer) {
    const v = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const utf8 = new TextDecoder("utf-8");
    let o = 0;
    const int = () => { const n = v.getInt32(o); o += 4; return n; };
    const str = () => { const len = v.getUint16(o); o += 2; const s = utf8.decode(bytes.subarray(o, o + len)); o += len; return s; };
    const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
    if (magic !== "QTA1") throw new Error("areas.bin の形式が違います");
    o = 4;
    const count = int();
    const shapes = new Array(count);
    for (let c = 0; c < count; c++) {
      const area = { code: str(), name: str(), pref: str() };
      let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
      const polygons = [];
      const np = int();
      for (let p = 0; p < np; p++) {
        const rings = [];
        const nr = int();
        for (let r = 0; r < nr; r++) {
          const n = int();
          const ring = new Int32Array(n * 2);
          for (let i = 0; i < n; i++) {
            const lon = int(), lat = int();
            ring[2 * i] = lon;
            ring[2 * i + 1] = lat;
            if (lon < minLon) minLon = lon;
            if (lon > maxLon) maxLon = lon;
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
          }
          rings.push(ring);
        }
        polygons.push(rings);
      }
      shapes[c] = { area, polygons, minLon, minLat, maxLon, maxLat };
    }
    return new AreaIndex(shapes);
  }
}
