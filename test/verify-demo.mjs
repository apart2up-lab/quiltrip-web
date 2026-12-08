// Android 版と同じ計算になっているかを確かめる。
// Android 版の core/DemoDbReportTest が書いた core/build/demo-report.txt と、同じ架空の旅(points.tsv)から
// この Web 版の計算で同じ文を作り、1文字ずつ比べる。
// 使い方: node test/verify-demo.mjs <Android 版の Quiltrip フォルダ>
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { AreaIndex } from "../core/area-index.js";
import { computeTotals, scoreOf, stageOf, rankOf, toNext, totalScore } from "../core/score.js";

const here = dirname(fileURLToPath(import.meta.url));
const android = process.argv[2];
if (!android) { console.error("Android 版のフォルダを渡してください"); process.exit(2); }

const buf = readFileSync(join(here, "../data/areas.bin"));
const t0 = performance.now();
const index = AreaIndex.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
console.log(`areas.bin 読み込み ${(performance.now() - t0).toFixed(0)} ms、市町村 ${index.areas.length}`);

const byTrip = new Map();
for (const line of readFileSync(join(android, "promo/demo/out/points.tsv"), "utf8").split("\n")) {
  const c = line.split("\t");
  if (c.length < 7) continue;
  const id = Number(c[0]);
  if (!byTrip.has(id)) byTrip.set(id, []);
  byTrip.get(id).push({ lat: Number(c[1]), lon: Number(c[2]), t: Number(c[3]) });
}
const trips = [...byTrip].map(([id, points]) => ({ id, points }));
const cityOf = (p) => index.find(p.lat, p.lon)?.code ?? null;

const f1 = (x) => x.toFixed(1);
const out = [];
function summary(label, totals) {
  const total = totalScore(totals);
  const prefs = new Set([...totals.keys()].map((c) => index.area(c)?.pref).filter(Boolean));
  out.push(`${label}: 合計 ${f1(total)} 点・${rankOf(total).label}・次まで ${f1(toNext(total))} 点・都道府県 ${prefs.size}/47・市町村 ${totals.size}`);
}
const t1 = performance.now();
const all = computeTotals(trips, cityOf);
console.log(`得点の計算 ${(performance.now() - t1).toFixed(0)} ms(${trips.length} 旅・${trips.reduce((s, t) => s + t.points.length, 0)} 点)`);
summary(`旅1〜${trips.length - 1}`, computeTotals(trips.slice(0, -1), cityOf).totals);
summary(`旅1〜${trips.length}`, all.totals);
// Kotlin の toSortedSet は文字コード順
const prefs = [...new Set([...all.totals.keys()].map((c) => index.area(c)?.pref).filter(Boolean))].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
out.push(`都道府県: ${prefs.join(" ")}`);
// Kotlin の sortedByDescending は安定(同点は元の並び)。元の並びは HashMap の順なので、同点の順は比べない
const rows = [...all.totals].map(([code, s]) => ({ code, s, score: scoreOf(s) })).sort((a, b) => b.score - a.score);
for (const r of rows.slice(0, 15)) {
  const a = index.area(r.code);
  out.push(`  ${f1(r.score).padStart(5)} 段階${stageOf(r.score)} ${a?.pref}${a?.name} 泊${r.s.nights}`);
}

const expected = readFileSync(join(android, "core/build/demo-report.txt"), "utf8").trimEnd().split(/\r?\n/);
// 上の3行はそのまま、市町村の行は同点の並びが違いうるので、点数ごとの集合で比べる
let ok = true;
for (let i = 0; i < 3; i++) if (out[i] !== expected[i]) { ok = false; console.log(`違う:\n  Android: ${expected[i]}\n  Web    : ${out[i]}`); }
const groupKey = (lines) => {
  const m = new Map();
  for (const l of lines) { const k = l.trim().split(" ")[0]; m.set(k, [...(m.get(k) ?? []), l].sort()); }
  return m;
};
// 15行目の境目の同点は、どれが入るかが並びで変わるので、境目の点数より上だけ比べる
const exp = expected.slice(3), got = out.slice(3);
const cut = Number(exp[exp.length - 1].trim().split(" ")[0]);
const ge = groupKey(exp.filter((l) => Number(l.trim().split(" ")[0]) > cut));
const gg = groupKey(got.filter((l) => Number(l.trim().split(" ")[0]) > cut));
for (const [k, v] of ge) if (JSON.stringify(v) !== JSON.stringify(gg.get(k))) { ok = false; console.log(`違う(${k} 点):\n  Android: ${v.join(" / ")}\n  Web    : ${gg.get(k)?.join(" / ")}`); }
if (ge.size !== gg.size) { ok = false; console.log("点数の種類の数が違う"); }
console.log(out.join("\n"));
console.log(ok ? "\n一致: Android 版と同じ結果" : "\n不一致");
process.exit(ok ? 0 : 1);
