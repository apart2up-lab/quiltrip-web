// 端末の中(ブラウザの IndexedDB)に旅を貯める。外へは何も送らない。
// 旅: { id, name, fileName, importedAt, startedAt, endedAt, count,
//       lat, lon, t: Float64Array, seg: Int32Array, acc, speed: Float32Array(分からなければ NaN) }
// derived: 旅から作った事実と端への距離 { id, v, facts, ext }(作り直せるので、消えても困らない)
// settings: { key, value }(前回の書き出しの日時など)。

const DB_NAME = "quiltrip";
const DB_VERSION = 2;
let dbPromise = null;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("trips")) db.createObjectStore("trips", { keyPath: "id" });
        if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
        if (!db.objectStoreNames.contains("derived")) db.createObjectStore("derived", { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(stores, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const s = Array.isArray(stores) ? stores.map((n) => tx.objectStore(n)) : tx.objectStore(stores);
    const result = fn(s);
    tx.oncomplete = () => resolve(result?.result ?? result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

export const allTrips = () => run("trips", "readonly", (s) => s.getAll());
export const putTrips = (trips) => run("trips", "readwrite", (s) => { for (const t of trips) s.put(t); });
export const deleteTrip = (id) => run(["trips", "derived"], "readwrite", ([t, d]) => { t.delete(id); d.delete(id); });
export const clearTrips = () => run(["trips", "derived"], "readwrite", ([t, d]) => { t.clear(); d.clear(); });
export const allDerived = () => run("derived", "readonly", (s) => s.getAll());
export const putDerived = (list) => run("derived", "readwrite", (s) => { for (const x of list) s.put(x); });
export const getSetting = (key) => run("settings", "readonly", (s) => s.get(key)).then((r) => r?.value);
export const setSetting = (key, value) => run("settings", "readwrite", (s) => { s.put({ key, value }); });

const num = (v) => (Number.isFinite(v) ? v : null);

/** 旅の点を [{lat, lon, t, seg, acc, speed}] で。 */
export function pointsOf(trip) {
  const out = new Array(trip.count);
  for (let i = 0; i < trip.count; i++) {
    out[i] = {
      lat: trip.lat[i], lon: trip.lon[i], t: trip.t[i],
      seg: trip.seg ? trip.seg[i] : 0,
      acc: trip.acc ? num(trip.acc[i]) : null,
      speed: trip.speed ? num(trip.speed[i]) : null,
    };
  }
  return out;
}

/** 点から旅の形を作る。id は点の数と最初と最後の時刻から決める(同じ GPX を2回入れても1つになる)。 */
export function makeTrip(points, { name, fileName }) {
  const n = points.length;
  const trip = {
    id: `${points[0].t}-${points[n - 1].t}-${n}`,
    name, fileName,
    importedAt: Date.now(),
    startedAt: points[0].t,
    endedAt: points[n - 1].t,
    count: n,
    lat: new Float64Array(n), lon: new Float64Array(n), t: new Float64Array(n),
    seg: new Int32Array(n), acc: new Float32Array(n), speed: new Float32Array(n),
  };
  points.forEach((p, i) => {
    trip.lat[i] = p.lat; trip.lon[i] = p.lon; trip.t[i] = p.t; trip.seg[i] = p.seg ?? 0;
    trip.acc[i] = p.acc ?? NaN; trip.speed[i] = p.speed ?? NaN;
  });
  return trip;
}

/** 保存が消されないように頼む(ホーム画面に追加したときに効きやすい)。 */
export async function askPersist() {
  if (!navigator.storage?.persist) return null;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}

// ---- 書き出しと読み込み(バックアップ)。作り直せる derived は入れない ----
const FORMAT = "quiltrip-web-backup";
const ARRAYS = { lat: Float64Array, lon: Float64Array, t: Float64Array, seg: Int32Array, acc: Float32Array, speed: Float32Array };

export async function exportBackup() {
  const trips = await allTrips();
  const plain = trips.map((t) => {
    const o = { ...t };
    for (const k of Object.keys(ARRAYS)) if (t[k]) o[k] = Array.from(t[k], (v) => (Number.isFinite(v) ? v : null));
    return o;
  });
  return new Blob([JSON.stringify({ format: FORMAT, version: 1, exportedAt: Date.now(), trips: plain })], { type: "application/json" });
}

/** 書き出したファイルから旅を戻す。同じ旅は上書き(重ならない)。戻した数を返す。 */
export async function importBackup(text) {
  const data = JSON.parse(text);
  if (data.format !== FORMAT) throw new Error("Quiltrip の書き出したファイルではありません");
  const trips = data.trips.map((t) => {
    const o = { ...t };
    for (const [k, T] of Object.entries(ARRAYS)) if (t[k]) o[k] = T.from(t[k], (v) => (v == null ? NaN : v));
    return o;
  });
  await putTrips(trips);
  return trips.length;
}
