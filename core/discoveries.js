// 旅のあとの発見と隠れ実績。Android 版 core/Discoveries.kt と app/ui/DiscoveryText.kt を書き移したもの。
// 旅ごとの事実(facts)を旅の始まった順に足していき、「その発見を最初に満たした旅」を決める(replay)。

import { stayDays } from "./score.js";
import { trackDistance } from "./track.js";
import * as X from "./extremes.js";

export const TRIPOINT_M = 1000;
export const BORDER_MAX_GAP_MS = 10 * 60000;
export const CITY_MILESTONES = [10, 50, 100, 200, 300, 500, 700, 1000, 1500];
export const PREF_MILESTONES = [5, 10, 20, 30, 40];
export const KM_MILESTONES = [100, 500, 1000, 2000, 3000, 5000, 10000, 20000, 30000, 50000];
const KYUSHU_OKINAWA = new Set(["40", "41", "42", "43", "44", "45", "46", "47"]);
/** 旅のまとめに出す順(めずらしい順)。 */
export const ORDER = ["HIDDEN", "EXTREME_REACHED", "FIRST_PREF", "BORDER", "MILESTONE", "RECORD", "FIRST_CITY", "EXTREME_NEAR"];

const pref = (code) => code.slice(0, 2);
const sortStr = (a) => [...a].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
export const borderKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
const beyond = (dir, v, cur) => (dir === "n" || dir === "e" ? v > cur : v < cur);
const yearOfDay = (d) => new Date(d * 86400000).getUTCFullYear();

/**
 * 1回の旅の点から事実を取り出す。
 * cityOf: 点 → 市町村コード、cityName: 点 → 市町村名、tripoints: places.tripoints
 */
export function facts(tripId, startAt, endAt, points, cityOf, cityName, tripoints) {
  const stay = stayDays({ id: tripId, points }, cityOf);
  const byDay = new Map();
  for (const [code, days] of stay) for (const d of days.keys()) { if (!byDay.has(d)) byDay.set(d, new Set()); byDay.get(d).add(pref(code)); }
  const prefsByYear = new Map();
  for (const [d, p] of byDay) { const y = yearOfDay(d); if (!prefsByYear.has(y)) prefsByYear.set(y, new Set()); for (const x of p) prefsByYear.get(y).add(x); }

  const borders = [];
  const seen = new Set();
  let prev = null, prevPref = null;
  for (const p of [...points].sort((a, b) => a.t - b.t)) {
    const c = cityOf(p);
    const pp = c != null ? pref(c) : null;
    if (pp != null && prevPref != null && pp !== prevPref && prev && p.t - prev.t <= BORDER_MAX_GAP_MS) {
      const k = borderKey(prevPref, pp);
      if (!seen.has(k)) { seen.add(k); borders.push([prevPref, pp]); }
    }
    if (pp != null) { prev = p; prevPref = pp; }
  }

  const o = X.own(points);
  const own = {}, ownCity = {};
  for (const dir of X.DIRS) {
    const p = o[dir];
    if (!p) continue;
    own[dir] = dir === "n" || dir === "s" ? p.lat : p.lon;
    const n = X.ownCity(points, dir, cityName);
    if (n != null) ownCity[dir] = n;
  }
  const near = X.closest(points, tripoints);
  const tps = new Set(tripoints.filter((_, i) => near[i] <= TRIPOINT_M).map((t) => t.id));
  let maxPrefsInDay = 0;
  for (const s of byDay.values()) maxPrefsInDay = Math.max(maxPrefsInDay, s.size);

  return {
    tripId, startAt, endAt, cities: new Set(stay.keys()), borders, maxPrefsInDay, prefsByYear,
    distanceM: trackDistance(points), own, ownCity, tripoints: tps,
  };
}

const cmpId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * すべての発見を決める。
 * extremeList: extremes.json の並び、extremes: 旅ID → 端ごとのいちばん近い距離
 * 返すのは [{ kind, target, tripId, at, value, extra }](key は `${kind}:${target}`)。
 */
export function replay(trips, places, extremeList = [], extremes = new Map()) {
  const out = [];
  const st = {
    cities: new Set(), prefs: new Set(), borders: new Set(), km: 0, maxDistance: 0, maxPrefsInDay: 0,
    own: {}, prefsByYear: new Map(), tripoints: new Set(),
    extremesBest: new Float64Array(extremeList.length).fill(Infinity), hiddenDone: new Set(),
  };
  const mainland = extremeList.map((e, i) => [e, i]).filter(([e]) => e.layer === "mainland").map(([, i]) => i);
  const sorted = [...trips].sort((a, b) => a.startAt - b.startAt || cmpId(a.tripId, b.tripId));
  sorted.forEach((t, n) => {
    const F = (kind, target, value = 0, extra = "") => out.push({ kind, target, tripId: t.tripId, at: t.endAt, value, extra });
    const before = [st.cities.size, st.prefs.size, st.km];

    // 初めての市町村・都道府県・県境
    for (const c of sortStr(t.cities)) if (!st.cities.has(c)) F("FIRST_CITY", c);
    for (const p of sortStr(new Set([...t.cities].map(pref)))) if (!st.prefs.has(p)) F("FIRST_PREF", p);
    const seen = new Set();
    for (const [a, b] of t.borders) {
      const k = borderKey(a, b);
      if (st.borders.has(k) || seen.has(k)) continue;
      seen.add(k);
      F("BORDER", k, 0, `${a}>${b}`);
    }

    // 節目
    const cities = new Set([...st.cities, ...t.cities]).size;
    const prefs = new Set([...st.prefs, ...[...t.cities].map(pref)]).size;
    const km = before[2] + t.distanceM / 1000;
    for (const m of CITY_MILESTONES) if (before[0] < m && cities >= m) F("MILESTONE", `cities:${m}`, m);
    for (const m of PREF_MILESTONES) if (before[1] < m && prefs >= m) F("MILESTONE", `prefs:${m}`, m);
    for (const m of KM_MILESTONES) if (before[2] < m && km >= m) F("MILESTONE", `km:${m}`, m);

    // 記録の更新(前の旅があるときだけ)
    if (n > 0) {
      if (t.distanceM > st.maxDistance && st.maxDistance > 0) F("RECORD", `distance:${t.tripId}`, t.distanceM);
      if (t.maxPrefsInDay > st.maxPrefsInDay && t.maxPrefsInDay >= 2) F("RECORD", `prefsday:${t.tripId}`, t.maxPrefsInDay);
      for (const dir of X.DIRS) {
        const v = t.own[dir], cur = st.own[dir];
        if (v == null || cur == null) continue;
        if (beyond(dir, v, cur)) F("RECORD", `own-${dir}:${t.tripId}`, v, t.ownCity[dir] ?? "");
      }
    }

    // 日本の端
    const mine = extremes.get(t.tripId);
    if (mine) {
      for (const f of X.findings(mine, st.extremesBest)) {
        F(f.kind === "REACHED" ? "EXTREME_REACHED" : "EXTREME_NEAR", extremeList[f.index]?.id ?? `${f.index}`, f.meters);
      }
      st.extremesBest = X.minOf(st.extremesBest, mine);
    }

    // この旅を足す
    for (const c of t.cities) { st.cities.add(c); st.prefs.add(pref(c)); }
    for (const [a, b] of t.borders) st.borders.add(borderKey(a, b));
    st.km += t.distanceM / 1000;
    for (const [y, p] of t.prefsByYear) { if (!st.prefsByYear.has(y)) st.prefsByYear.set(y, new Set()); for (const x of p) st.prefsByYear.get(y).add(x); }
    for (const x of t.tripoints) st.tripoints.add(x);

    // 隠れ実績
    const done = (id, extra = "") => { if (!st.hiddenDone.has(id)) { st.hiddenDone.add(id); F("HIDDEN", id, 0, extra); } };
    if (!st.hiddenDone.has("tripoint") && t.tripoints.size) done("tripoint", sortStr(t.tripoints)[0]);
    const tripPrefs = new Set([...t.cities].map(pref));
    if ([...tripPrefs].some((p) => places.japanSea.has(p)) && [...tripPrefs].some((p) => places.pacific.has(p))) done("two_seas");
    const has = (codes) => [...codes].some((c) => st.cities.has(c));
    const all = (codes) => [...codes].every((c) => st.cities.has(c));
    if (places.islands.size === 4 && [...places.islands.values()].every(has)) done("four_islands");
    const ns = [...st.prefsByYear].sort((a, b) => a[0] - b[0]).find(([, p]) => p.has("01") && [...p].some((x) => KYUSHU_OKINAWA.has(x)));
    if (ns) done("north_south", `${ns[0]}`);
    if (places.capitals.size && all(places.capitals)) done("capitals");
    if (places.tokyo23.size && all(places.tokyo23)) done("tokyo23");
    if (places.designated.size && all(places.designated)) done("designated");
    if (places.numerals.size && [...places.numerals.values()].every(has)) done("one_to_ten");
    if (places.directions.size && [...places.directions.values()].every(has)) done("four_dirs");
    const g = places.sameName.find((grp) => [...grp].filter((c) => st.cities.has(c)).length >= 2);
    if (g) done("same_name", sortStr([...g].filter((c) => st.cities.has(c))).join(","));
    if (st.cities.has(places.smallest)) done("smallest");
    if (st.cities.has(places.largest)) done("largest");
    if (st.prefs.size >= 47) done("all_prefs");
    if (mainland.length === 4 && mainland.every((i) => st.extremesBest[i] <= X.REACHED_M)) done("four_corners");

    // 記録を更新
    st.maxDistance = Math.max(st.maxDistance, t.distanceM);
    st.maxPrefsInDay = Math.max(st.maxPrefsInDay, t.maxPrefsInDay);
    for (const [dir, v] of Object.entries(t.own)) if (st.own[dir] == null || beyond(dir, v, st.own[dir])) st.own[dir] = v;
  });
  return out;
}

export const keyOf = (f) => `${f.kind}:${f.target}`;

/** 旅のまとめに出すもの(初めて越えた県境は出さない)。 */
export const forSummary = (found) => found.filter((f) => f.kind !== "BORDER");

/** 発見の記録に出すもの(県境は出さない。節目と記録の更新は種類ごとに1件)。 */
export function forLog(found) {
  const keep = new Map();
  for (const f of found) {
    let group;
    if (f.kind === "MILESTONE") group = "m:" + f.target.split(":")[0];
    else if (f.kind === "RECORD") group = "r:" + f.target.split(":")[0];
    else continue;
    const cur = keep.get(group);
    const better = cur == null || (group === "r:own-s" || group === "r:own-w" ? f.value <= cur.value : f.value >= cur.value);
    keep.set(group, better ? f : cur);
  }
  const kept = new Set(keep.values());
  return found.filter((f) => (f.kind === "BORDER" ? false : f.kind === "MILESTONE" || f.kind === "RECORD" ? kept.has(f) : true));
}

/** places.json を読む(集合は Set、対応は Map)。 */
export function parsePlaces(o) {
  const map = (m) => new Map(Object.entries(m).map(([k, v]) => [k, new Set(v)]));
  return {
    version: o.version ?? "?",
    capitals: new Set(o.capitals), designated: new Set(o.designated), tokyo23: new Set(o.tokyo23),
    numerals: map(o.numerals), directions: map(o.directions), sameName: o.sameName.map((g) => new Set(g)),
    smallest: o.smallest, largest: o.largest, japanSea: new Set(o.japanSea), pacific: new Set(o.pacific),
    islands: map(o.islands), tripoints: o.tripoints,
  };
}

// ---- 画面の文(Android 版 DiscoveryText.kt) ----

/** 隠れ実績の名前と条件(名前は仮)。 */
export const HIDDEN_NAMES = {
  tripoint: ["三県境", "3つの県が接する点に 1km 以内まで近づいた"],
  two_seas: ["海から海へ", "1回の旅で、日本海側の県と太平洋側の県の両方に入った"],
  four_islands: ["四つの島", "北海道・本州・四国・九州のすべてに入った"],
  north_south: ["北と南", "同じ年に、北海道と九州(か沖縄)の両方に入った"],
  capitals: ["県庁所在地", "47の県庁所在地の市をすべて訪れた"],
  tokyo23: ["二十三区", "東京23区をすべて訪れた"],
  designated: ["大きな町", "政令指定都市(20市)をすべて訪れた"],
  one_to_ten: ["一から十", "名前に一〜十の漢数字が入る市町村を訪れ、10の数字をすべてそろえた"],
  four_dirs: ["東西南北", "名前に東・西・南・北が入る市町村を訪れ、4つをそろえた"],
  same_name: ["同じ名前の町", "名前がまったく同じ別々の市町村を、両方訪れた"],
  smallest: ["一番小さい町", "面積が日本一小さい市町村を訪れた"],
  largest: ["一番大きい町", "面積が日本一大きい市町村を訪れた"],
  all_prefs: ["全国制覇", "47都道府県すべてに入った"],
  four_corners: ["日本の四隅", "本土の四端にすべて到達した"],
};

/** まだの隠れ実績のヒント(Lv.7 以上で出す。全体の数は出さない)。 */
export const HIDDEN_HINTS = {
  tripoint: "3つの県がぶつかる場所が、日本のどこかにある。そこへ行ってみよう",
  two_seas: "1回の旅で、日本海と太平洋の両方の景色を見られる",
  four_islands: "日本の大きな島は、本州だけではない",
  north_south: "同じ年のうちに、日本の北と南をつなげてみよう",
  capitals: "各県の「中心の町」を、全部まわってみよう",
  tokyo23: "東京には、ぜんぶで行きたい区がある",
  designated: "国が「大きな町」と認めた市を、集めてみよう",
  one_to_ten: "町の名前に、数字が隠れている",
  four_dirs: "町の名前に、方角が隠れている",
  same_name: "名前が同じなのに、離れた場所にある町がある",
  smallest: "日本で一番小さい町が、どこかにある",
  largest: "日本で一番大きい町が、どこかにある",
  all_prefs: "47の県を、すべてまわる旅",
  four_corners: "日本の四つの端に、立ってみよう",
};
export const HINT_LEVEL = 7;

export const GROUP_LABEL = {
  HIDDEN: "隠れ実績", EXTREME_REACHED: "日本の端に到達", FIRST_PREF: "初めての都道府県", BORDER: "初めて越えた県境",
  MILESTONE: "節目", RECORD: "記録の更新", FIRST_CITY: "初めての市町村", EXTREME_NEAR: "日本の端まであと少し",
};

/**
 * 発見を画面の項目にする。初めての市町村は旅ごとに1件にまとめる。
 * names: { cityName(code), cityPref(code), prefName(code), extreme(id), tripoint(id), smallest, largest }
 * 返すのは [{ icon, title, note, extremeId, tripId, at, group }]。
 */
export function discoveryItems(found, names) {
  const out = [];
  const byTrip = new Map();
  for (const f of found) if (f.kind === "FIRST_CITY") { if (!byTrip.has(f.tripId)) byTrip.set(f.tripId, []); byTrip.get(f.tripId).push(f); }
  for (const [tripId, cs] of byTrip) {
    const ns = cs.map((c) => names.cityName(c.target)).filter(Boolean);
    const shown = ns.slice(0, 6).join("・") + (ns.length > 6 ? " ほか" : "");
    out.push({ icon: "first", title: `初めて訪れた市町村が ${cs.length} ありました`, note: shown, tripId, at: cs[0].at, group: "FIRST_CITY" });
  }
  for (const f of found) {
    if (f.kind === "FIRST_CITY") continue;
    const d = describe(f, names);
    if (d) out.push(d);
  }
  return out
    .map((d, i) => [d, i])
    .sort((a, b) => ORDER.indexOf(a[0].group) - ORDER.indexOf(b[0].group) || a[0].at - b[0].at || a[1] - b[1])
    .map(([d]) => d);
}

const km = (m) => (m < 100000 ? (m / 1000).toFixed(1) : Math.round(m / 1000).toLocaleString("ja-JP"));

function describe(f, n) {
  const d = (icon, title, note, extremeId = null) => ({ icon, title, note, extremeId, tripId: f.tripId, at: f.at, group: f.kind });
  switch (f.kind) {
    case "HIDDEN": {
      const nc = HIDDEN_NAMES[f.target];
      if (!nc) return null;
      const city = (c) => { const nm = n.cityName(c); return nm ? `${n.cityPref(c) ?? ""}${nm}` : null; };
      let detail = null;
      if (f.target === "tripoint") { const t = n.tripoint(f.extra); detail = t ? `${t.prefs.join("・")}の三県境` : null; }
      else if (f.target === "same_name") detail = f.extra.split(",").map((c) => { const nm = n.cityName(c); return nm ? `${nm}(${n.cityPref(c) ?? ""})` : null; }).filter(Boolean).join("と");
      else if (f.target === "north_south") detail = f.extra ? `${f.extra}年` : null;
      else if (f.target === "smallest") detail = n.smallest ? city(n.smallest) : null;
      else if (f.target === "largest") detail = n.largest ? city(n.largest) : null;
      return d("hidden", `隠れ実績「${nc[0]}」`, nc[1] + (detail ? `(${detail})` : ""));
    }
    case "EXTREME_REACHED": {
      const e = n.extreme(f.target);
      return e ? d("reached", `この旅で、${e.name}に到達していました`, `${X.extremeKind(e)} ・ ${X.extremeWhere(e)}(${X.distanceText(f.value)})`, e.id) : null;
    }
    case "EXTREME_NEAR": {
      const e = n.extreme(f.target);
      return e ? d("near", `${e.name}まで、あと ${km(f.value)} km でした`, `${X.extremeKind(e)} ・ ${X.extremeWhere(e)}`, e.id) : null;
    }
    case "FIRST_PREF": {
      const name = n.prefName(f.target);
      return name ? d("first", `この旅で、初めて${name}に入っていました`, "初めての都道府県") : null;
    }
    case "BORDER": {
      const parts = f.extra.split(">");
      const [a, b] = parts.length === 2 ? parts : f.target.split("-");
      const an = n.prefName(a), bn = n.prefName(b);
      return an && bn ? d("first", `この旅で、${an}→${bn}の県境を初めて越えていました`, "初めて越えた県境") : null;
    }
    case "MILESTONE": {
      const [what, num] = f.target.split(":");
      const v = Number(num);
      if (what === "cities") return d("milestone", `訪れた市町村が ${v} になりました`, "節目");
      if (what === "prefs") return d("milestone", `訪れた都道府県が ${v} になりました`, "節目");
      if (what === "km") return d("milestone", `旅の距離が累計 ${v.toLocaleString("ja-JP")} km を越えました`, "節目");
      return null;
    }
    case "RECORD": {
      const what = f.target.split(":")[0];
      if (what === "distance") return d("record", "1回の旅で、いちばん長い距離でした", `記録の更新(${km(f.value)} km)`);
      if (what === "prefsday") return d("record", "1日で、いちばん多くの都道府県を回っていました", `記録の更新(${Math.trunc(f.value)} 都道府県)`);
      if (what.startsWith("own-")) {
        const dir = what.slice(4);
        return d("record", `いままでで${X.ownLabel(dir)}の所に来ていました`, "記録の更新" + (f.extra ? `(${f.extra})` : ""), `own-${dir}`);
      }
      return null;
    }
    default:
      return null;
  }
}

