// 発見・日本の端・距離が Android 版と同じになっているかを確かめる。
// 答えは test/fixtures/android-demo-discoveries.json(2026-12-08 に Android 版のコードで、同じ架空の旅7つから作った)。
// 使い方: node test/verify-discoveries.mjs <Android 版の Quiltrip フォルダ>(points.tsv を読む)
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AreaIndex } from "../core/area-index.js";
import * as X from "../core/extremes.js";
import { facts, replay, forLog, parsePlaces, keyOf } from "../core/discoveries.js";

const here = dirname(fileURLToPath(import.meta.url));
const android = process.argv[2];
if (!android) { console.error("Android 版のフォルダを渡してください"); process.exit(2); }
const json = (p) => JSON.parse(readFileSync(join(here, p), "utf8"));
const buf = readFileSync(join(here, "../data/areas.bin"));
const index = AreaIndex.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const places = parsePlaces(json("../data/places.json"));
const extremeList = json("../data/extremes.json").extremes;
const want = json("fixtures/android-demo-discoveries.json");

const byTrip = new Map();
for (const line of readFileSync(join(android, "promo/demo/out/points.tsv"), "utf8").split("\n")) {
  const c = line.split("\t");
  if (c.length < 7) continue;
  const id = Number(c[0]);
  if (!byTrip.has(id)) byTrip.set(id, []);
  byTrip.get(id).push({ lat: Number(c[1]), lon: Number(c[2]), t: Number(c[3]), seg: Number(c[4]), acc: Number(c[5]), speed: Number(c[6]) });
}
const cityOf = (p) => index.find(p.lat, p.lon)?.code ?? null;
const cityName = (p) => index.find(p.lat, p.lon)?.name ?? null;

let bad = 0;
const check = (label, a, b) => {
  const sa = JSON.stringify(a), sb = JSON.stringify(b);
  if (sa !== sb) { bad++; console.log(`違う ${label}\n  Android: ${sb}\n  Web    : ${sa}`); }
};
const sorted = (s) => [...s].sort();

const t0 = performance.now();
const allFacts = [];
const extremes = new Map();
for (const [id, pts] of byTrip) {
  const f = facts(id, pts[0].t, pts[pts.length - 1].t, pts, cityOf, cityName, places.tripoints);
  allFacts.push(f);
  extremes.set(id, X.closest(pts, extremeList));
}
const found = replay(allFacts, places, extremeList, extremes);
console.log(`事実・端・発見の計算 ${(performance.now() - t0).toFixed(0)} ms`);

for (const [i, f] of allFacts.entries()) {
  const w = want.facts[i];
  check(`旅${f.tripId} 市町村`, sorted(f.cities), w.cities);
  check(`旅${f.tripId} 県境`, f.borders.map(([a, b]) => `${a}>${b}`), w.borders);
  check(`旅${f.tripId} 1日の都道府県`, f.maxPrefsInDay, w.maxPrefsInDay);
  check(`旅${f.tripId} 年ごとの都道府県`, Object.fromEntries([...f.prefsByYear].map(([y, p]) => [`${y}`, sorted(p)])), w.prefsByYear);
  check(`旅${f.tripId} 自分の端`, Object.fromEntries(X.DIRS.filter((d) => d in f.own).map((d) => [d, f.own[d]])), Object.fromEntries(X.DIRS.filter((d) => d in w.own).map((d) => [d, w.own[d]])));
  check(`旅${f.tripId} 自分の端の市町村`, Object.fromEntries(X.DIRS.filter((d) => d in f.ownCity).map((d) => [d, f.ownCity[d]])), Object.fromEntries(X.DIRS.filter((d) => d in w.ownCity).map((d) => [d, w.ownCity[d]])));
  check(`旅${f.tripId} 三県境`, sorted(f.tripoints), w.tripoints);
  if (Math.abs(f.distanceM - w.distance) > 1e-6) { bad++; console.log(`違う 旅${f.tripId} 距離 Android ${w.distance} / Web ${f.distanceM}`); }
  const ext = [...extremes.get(f.tripId)].map((m) => (Number.isFinite(m) ? Math.round(m * 10) / 10 : -1));
  check(`旅${f.tripId} 端の距離`, ext, want.extremes[`${f.tripId}`]);
}
const enc = (f) => ({ kind: f.kind, target: f.target, trip: f.tripId, value: Math.round(f.value * 10) / 10, extra: f.extra });
check("発見", found.map(enc), want.found.map((f) => ({ kind: f.kind, target: f.target, trip: f.trip, value: f.value, extra: f.extra })));
check("発見の記録", forLog(found).map(keyOf), want.log);
console.log(`発見 ${found.length} 件(記録に出すもの ${forLog(found).length} 件)`);
console.log(bad ? `\n不一致 ${bad} か所` : "\n一致: Android 版と同じ結果");
process.exit(bad ? 1 : 0);
