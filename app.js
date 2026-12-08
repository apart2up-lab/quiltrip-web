// Quiltrip の Web 版(iPhone の友達向け)。GPX を読み込んで旅を貯め、地図・市町村の得点・日本の端・発見を出す。
// 計算は core/(Android 版の書き移し)。画面は #/map・#/trips・#/trip/<id>・#/home・#/cities・#/extremes・#/extreme/<id>・#/log・#/settings。
import { AreaIndex } from "./core/area-index.js";
import { computeTotals, scoreOf, stageOf, STAGE_NAMES, RANKS, rankOf, nextRank, toNext, rankProgress, totalScore, dayOf, dayLabel } from "./core/score.js";
import { parseGpx } from "./core/gpx.js";
import { fillSpeeds } from "./core/track.js";
import * as X from "./core/extremes.js";
import * as D from "./core/discoveries.js";
import * as store from "./store.js";
import * as M from "./map.js";

const STAGE_BG = ["#F2F3EF", "#E3EFE5", "#CFE3D4", "#A9CFB2", "#6FA582", "#2F5A43"];
const STAGE_FG = ["#6E716B", "#2F5A43", "#2F5A43", "#2F5A43", "#FFFFFF", "#FFFFFF"];
const MAP_UNVISITED = "#E9EAE5";
const BACKUP_NAG_DAYS = 14;
/** 事実・端の作り直しの版(データか計算を変えたら上げる)。 */
const DERIVED_RULE = "web1";

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const svg = (paths, extra = "") => `<svg viewBox="0 0 24 24">${paths.map((d) => `<path d="${d}"/>`).join("")}${extra}</svg>`;
const ICON = {
  town: svg(["M3 20.5h18", "M4.5 20.5v-8l4-3.2 4 3.2v8", "M12.5 20.5V9.5h7v11", "M15 13h2M15 16.5h2", "M7 15.5h3"]),
  corners: svg(["M4 9V5h4", "M16 5h4v4", "M20 15v4h-4", "M8 19H4v-4"], '<circle cx="12" cy="12" r="1.6"/>'),
  sparkle: svg(["M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z", "M18.5 16.5v4M16.5 18.5h4"]),
  star: svg(["M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"]),
  flag: svg(["M6 21V4", "M6 4.5h11l-2.5 4 2.5 4H6"]),
  diamond: svg(["M12 4l7 8-7 8-7-8z"]),
  rings: svg([], '<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3.5"/>'),
  arrow: svg(["M5 19L19 5", "M10 5h9v9"]),
  dotted: svg([], '<circle cx="12" cy="12" r="7.5" stroke-dasharray="2 3"/>'),
  gear: svg(["M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z", "M19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.4 7.4 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7.4 7.4 0 0 1-2-1.2l-1.9.7-2-3.4 1.6-1.2a7.6 7.6 0 0 1 0-2.4L4.6 9.9l2-3.4 1.9.7a7.4 7.4 0 0 1 2-1.2L10.8 3h4l.3 2.4a7.4 7.4 0 0 1 2 1.2l1.9-.7 2 3.4-1.6 1.2a7.6 7.6 0 0 1 0 2.4z"]),
  back: svg(["M15 5l-7 7 7 7"]),
};
const DISC_ICON = {
  hidden: ["deep", ICON.star], reached: ["deep", ICON.flag], first: ["", ICON.diamond],
  milestone: ["", ICON.rings], record: ["plain", ICON.arrow], near: ["", ICON.dotted],
};

let index, japan, places, extremeList, prefNames;
/** 計算した結果(refresh で作り直す)。 */
let S = null;
let mapFitted = false;

// ---- 起動 ----
async function main() {
  const get = (u, f) => fetch(u).then((r) => r[f]());
  const [areasBuf, japanJson, placesJson, extremesJson] = await Promise.all([
    get("data/areas.bin", "arrayBuffer"), get("data/japan_map.json", "json"), get("data/places.json", "json"), get("data/extremes.json", "json"),
  ]);
  index = AreaIndex.load(areasBuf);
  japan = japanJson;
  places = D.parsePlaces(placesJson);
  extremeList = extremesJson.extremes.map((e) => ({ ...e, version: extremesJson.version }));
  prefNames = new Map();
  for (const a of index.areas) if (!prefNames.has(a.code.slice(0, 2))) prefNames.set(a.code.slice(0, 2), a.pref);
  bind();
  await refresh();
  if (!location.hash) location.replace("#/home");
  render();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
}

// ---- 計算 ----
const encodeFacts = (f) => ({
  ...f, cities: [...f.cities], tripoints: [...f.tripoints],
  prefsByYear: Object.fromEntries([...f.prefsByYear].map(([y, p]) => [y, [...p]])),
});
const decodeFacts = (o) => ({
  ...o, cities: new Set(o.cities), tripoints: new Set(o.tripoints),
  prefsByYear: new Map(Object.entries(o.prefsByYear).map(([y, p]) => [Number(y), new Set(p)])),
});

async function refresh() {
  const trips = (await store.allTrips()).sort((a, b) => a.startedAt - b.startedAt);
  const tracks = trips.map((t) => ({ id: t.id, trip: t, points: fillSpeeds(store.pointsOf(t)) }));
  const cache = new Map();
  const areaOf = (p) => {
    const k = `${p.lat},${p.lon}`;
    if (cache.has(k)) return cache.get(k);
    const a = index.find(p.lat, p.lon);
    cache.set(k, a);
    return a;
  };
  const cityOf = (p) => areaOf(p)?.code ?? null;
  const cityName = (p) => areaOf(p)?.name ?? null;
  const { totals, stayByTrip, nights } = computeTotals(tracks, cityOf);

  // 旅ごとの事実と端への距離(作るのに時間がかかるので、端末に残しておく)
  const want = `${places.version}#${extremeList[0]?.version}#${DERIVED_RULE}`;
  const derived = new Map((await store.allDerived()).map((d) => [d.id, d]));
  const fresh = [];
  for (const t of tracks) {
    const d = derived.get(t.id);
    if (d?.v === want) continue;
    const f = D.facts(t.id, t.trip.startedAt, t.trip.endedAt, t.points, cityOf, cityName, places.tripoints);
    const nd = { id: t.id, v: want, facts: encodeFacts(f), ext: Array.from(X.closest(t.points, extremeList)) };
    derived.set(t.id, nd);
    fresh.push(nd);
  }
  if (fresh.length) await store.putDerived(fresh);
  const facts = tracks.map((t) => decodeFacts(derived.get(t.id).facts));
  const extremes = new Map(tracks.map((t) => [t.id, Float64Array.from(derived.get(t.id).ext, (v) => (v == null ? Infinity : v))]));
  const found = D.replay(facts, places, extremeList, extremes);
  let best = new Float64Array(extremeList.length).fill(Infinity);
  for (const e of extremes.values()) best = X.minOf(best, e);
  const allPoints = tracks.flatMap((t) => t.points);
  const own = X.own(allPoints);
  const ownCity = Object.fromEntries(X.DIRS.map((d) => [d, own[d] ? X.ownCity(allPoints, d, cityName) : null]));

  S = {
    trips, tracks, totals, stayByTrip, nights, total: totalScore(totals),
    facts: new Map(facts.map((f) => [f.tripId, f])), found, best, own, ownCity,
    cityShapes: [...totals].map(([code, stay]) => ({ code, stage: stageOf(scoreOf(stay)), polygons: index.polygons(code) })),
  };
  mapFitted = false;
  if (mapReady) updateMapData();
}

const names = () => ({
  cityName: (c) => index.area(c)?.name, cityPref: (c) => index.area(c)?.pref, prefName: (p) => prefNames.get(p),
  extreme: (id) => extremeList.find((e) => e.id === id), tripoint: (id) => places.tripoints.find((t) => t.id === id),
  smallest: places.smallest, largest: places.largest,
});
const tripById = (id) => S.trips.find((t) => t.id === id);
const trackById = (id) => S.tracks.find((t) => t.id === id);

// ---- 地図 ----
let mapReady = false;
function updateMapData() {
  M.setCities(S.cityShapes);
  M.setTracks(S.tracks);
}
async function showMap(host, { focus = null, markers = [], fitTo = null, jump = null, onTrack = null, onMarker = null } = {}) {
  await M.mount(host);
  if (!mapReady) { mapReady = true; updateMapData(); }
  M.setFocus(focus);
  M.setMarkers(markers);
  M.setHandlers({ track: onTrack, marker: onMarker });
  if (jump) M.jump(...jump);
  else if (fitTo) M.fit(fitTo);
}
const extremeColor = (m) => (X.stage(m) === "reached" ? "#2F5A43" : X.stage(m) === "near" ? "#6FA582" : "#AEB6C4");

// ---- 画面 ----
function render() {
  const [, root, arg] = (location.hash || "#/home").split("/");
  document.querySelectorAll(".tabbar button").forEach((b) => {
    const r = b.dataset.go.slice(2);
    b.classList.toggle("on", r === root || (r === "trips" && root === "trip") || (r === "home" && ["cities", "extremes", "extreme", "log"].includes(root)));
  });
  const view = $("#view");
  const id = arg ? decodeURIComponent(arg) : null;
  const pages = { map: viewMap, trips: viewTrips, trip: viewTrip, home: viewHome, cities: viewCities, extremes: viewExtremes, extreme: viewExtreme, log: viewLog, settings: viewSettings, guide: viewGuide };
  (pages[root] ?? viewHome)(view, id);
  if (root !== "map") scrollTo(0, 0);
}

const backBtn = (to) => `<button class="float round tl" data-back="${to}" aria-label="戻る">${ICON.back}</button>`;
const page = (html) => `<div class="page">${html}</div>`;

function viewMap(view) {
  const prefs = new Set([...S.totals.keys()].map((c) => c.slice(0, 2))).size;
  view.innerHTML = `<div class="map-full" id="map-host"></div>
    <div class="map-summary"><b>${Math.round(S.total)}</b>点 ・ ${S.totals.size}市町村 ・ ${prefs}都道府県</div>
    <button class="float round tr" data-go="#/settings" aria-label="設定">${ICON.gear}</button>`;
  const fit = mapFitted ? null : S.tracks.flatMap((t) => t.points);
  mapFitted = true;
  showMap($("#map-host"), { fitTo: fit, onTrack: (id) => (location.hash = `#/trip/${encodeURIComponent(id)}`) });
}

function viewTrips(view) {
  const list = [...S.trips].reverse();
  view.innerHTML = page(`<header><div class="eyebrow">TRIPS</div><h1>旅</h1></header>
    ${installBanner()}${backupBanner()}
    <button class="primary" data-act="import">GPX を読み込む</button>
    <p class="hint">記録アプリで書き出した GPX を選んでください。何回でも足せます。<br><button class="text" data-go="#/guide">記録アプリの選び方と使い方</button></p>
    <div class="list" style="margin-top:14px">${list.length ? list.map(tripRow).join("") : `<div class="empty">まだ旅がありません。<br>はじめての人は <button class="text" data-go="#/guide">使い方</button> を見てください。</div>`}</div>`);
}

function tripRow(t) {
  const f = S.facts.get(t.id);
  const days = dayOf(t.endedAt) - dayOf(t.startedAt);
  return `<button class="row" data-go="#/trip/${encodeURIComponent(t.id)}"><div class="main"><div class="name">${esc(t.name)}</div>
    <div class="meta">${dayLabel(dayOf(t.startedAt))}${days ? ` ・ ${days}泊${days + 1}日` : ""} ・ ${f ? `${X.kmText(f.distanceM)} km ・ ` : ""}市町村 ${S.stayByTrip.get(t.id)?.size ?? 0}</div></div></button>`;
}

function viewTrip(view, id) {
  const t = tripById(id), tr = trackById(id);
  if (!t) { location.replace("#/trips"); return; }
  const f = S.facts.get(id);
  const stays = [...(S.stayByTrip.get(id) ?? new Map())].map(([code, days]) => {
    let ms = 0;
    for (const v of days.values()) ms += v;
    return { code, ms, nights: S.nights.filter((n) => n.tripId === id && n.city === code).length };
  }).sort((a, b) => b.ms - a.ms);
  const items = D.discoveryItems(D.forSummary(S.found.filter((x) => x.tripId === id)), names());
  view.innerHTML = page(`<div class="hero"><div id="map-host" class="map"></div>${backBtn("#/trips")}</div>
    <header><div class="eyebrow">TRIP</div><h1>${esc(t.name)}</h1>
    <p class="sub">${new Date(t.startedAt).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })} 〜 ${new Date(t.endedAt).toLocaleString("ja-JP", { dateStyle: "medium", timeStyle: "short" })}</p></header>
    <div class="card stats"><div><b>${f ? X.kmText(f.distanceM) : "-"}</b><span>km</span></div><div><b>${shortHours(t.endedAt - t.startedAt)}</b><span>旅の時間</span></div><div><b>${stays.length}</b><span>市町村</span></div></div>
    ${items.length ? `<div class="eyebrow">DISCOVERIES</div>${discoveryCards(items, { more: true, noTrip: true })}` : ""}
    <div class="eyebrow">CITIES</div>
    <div class="list">${stays.map((s) => {
      const a = index.area(s.code);
      const st = stageOf(scoreOf(S.totals.get(s.code)));
      return `<div class="row"><div class="stage" style="background:${STAGE_BG[st]};color:${STAGE_FG[st]}">${st + 1}</div>
        <div class="main"><div class="name">${esc(a?.name)}</div><div class="meta">${esc(a?.pref)} ・ ${hours(s.ms)}${s.nights ? ` ・ ${s.nights}泊` : ""}</div></div>
        <div class="num">${Math.round(scoreOf(S.totals.get(s.code)))}</div></div>`;
    }).join("") || `<div class="empty">市町村の中の記録がありません。</div>`}</div>
    <p class="hint">${esc(t.fileName)}</p>
    <button class="danger" data-act="delete" data-id="${esc(id)}">この旅を消す</button>`);
  showMap($("#map-host"), { focus: tr, fitTo: tr.points });
}

function viewHome(view) {
  const { totals, total } = S;
  const prefStage = new Map();
  for (const [code, stay] of totals) {
    const p = code.slice(0, 2), st = stageOf(scoreOf(stay));
    if (st > (prefStage.get(p) ?? -1)) prefStage.set(p, st);
  }
  const n = nextRank(total);
  const reached = [...S.best].filter((m) => X.stage(m) === "reached").length;
  const near = [...S.best].filter((m) => X.stage(m) === "near").length;
  const items = D.discoveryItems(D.forLog(S.found), names());
  const recent = [...items].sort((a, b) => b.at - a.at).slice(0, 3);
  view.innerHTML = page(`<header><div class="eyebrow">FOOTPRINTS</div><h1>あしあと帳</h1></header>
    ${installBanner()}${backupBanner()}
    <div class="card">
      <div class="map-head"><div><div class="label">ぜんぶの得点</div><div class="big">${Math.round(total).toLocaleString()}</div></div>
        <button class="tag" data-act="ranks">${esc(rankOf(total).label)}</button></div>
      ${japanSvg(prefStage)}
      <div class="bar"><div style="width:${rankProgress(total) * 100}%"></div></div>
      <p class="sub">${n ? `次の「${n.name}」(Lv.${n.level})まで あと ${Math.ceil(toNext(total))} 点` : "最高のランクです"} ・ 訪れた都道府県 ${prefStage.size} / 47</p>
    </div>
    <div class="tiles">
      <button class="tile" data-go="#/cities"><div class="ico">${ICON.town}</div><div class="t">市町村</div><div class="v">${totals.size}<small>か所</small></div><div class="s"></div></button>
      <button class="tile" data-go="#/extremes"><div class="ico">${ICON.corners}</div><div class="t">日本の端</div><div class="v">${reached}<small>/ ${extremeList.length}</small></div><div class="s">${near ? `あと少し ${near}` : ""}</div></button>
      <button class="tile" data-go="#/log"><div class="ico">${ICON.sparkle}</div><div class="t">実績</div><div class="v">${items.length}<small>件の発見</small></div><div class="s"></div></button>
    </div>
    ${recent.length ? `<div class="eyebrow">RECENT</div>${discoveryCards(recent)}<button class="text" data-go="#/log">発見の記録をすべて見る</button>` : ""}
    <button class="primary" data-act="import" style="margin-top:18px">GPX を読み込む</button>
    <p class="hint">記録アプリで書き出した GPX を選んでください。何回でも足せます。<br><button class="text" data-go="#/guide">記録アプリの選び方と使い方</button></p>`);
}

function japanSvg(prefStage) {
  const [x0, y0, x1, y1] = japan.box;
  const codes = Object.keys(japan.prefs).sort((a, b) => prefStage.has(a) - prefStage.has(b));
  const paths = codes.map((code) => {
    const c = prefStage.has(code) ? M.STAGE_GREEN[prefStage.get(code)] : MAP_UNVISITED;
    const d = japan.prefs[code].filter((r) => r.length >= 6)
      .map((r) => { let s = `M${r[0]} ${r[1]}`; for (let i = 2; i < r.length; i += 2) s += `L${r[i]} ${r[i + 1]}`; return s + "Z"; }).join("");
    return `<path d="${d}" fill="${c}" stroke="${c}" stroke-width="0.6" fill-rule="evenodd"/>`;
  }).join("");
  return `<svg class="japan" viewBox="${x0} ${y0} ${x1 - x0} ${y1 - y0}" role="img" aria-label="訪れた都道府県を塗った日本地図">${paths}</svg>`;
}

function viewCities(view) {
  const rows = [...S.totals].map(([code, stay]) => ({ code, stay, score: scoreOf(stay), area: index.area(code) }))
    .sort((a, b) => b.score - a.score || stayMs(b.stay) - stayMs(a.stay));
  view.innerHTML = page(`<header><div class="eyebrow">CITIES</div><h1>市町村</h1><p class="sub">${rows.length} か所。1つの町で100点まで。</p></header>
    <div class="list">${rows.map((r) => {
      const st = stageOf(r.score);
      return `<div class="row"><div class="stage" style="background:${STAGE_BG[st]};color:${STAGE_FG[st]}">${st + 1}</div>
        <div class="main"><div class="name">${esc(r.area?.name ?? r.code)}</div>
        <div class="meta">${esc(r.area?.pref)} ・ ${STAGE_NAMES[st]} ・ ${hours(stayMs(r.stay))}${r.stay.nights ? ` ・ ${r.stay.nights}泊` : ""}</div></div>
        <div class="num">${Math.round(r.score)}</div></div>`;
    }).join("") || `<div class="empty">まだ旅がありません。</div>`}</div>`);
}

const DIR_CHAR = { n: "北", e: "東", s: "南", w: "西" };
function extremeRow(e, i) {
  const m = S.best[i], st = X.stage(m);
  const cls = st === "reached" ? "deep" : st === "near" ? "" : "ring";
  const right = st === "reached" ? "到達" : st === "near" ? `あと少し<br>${X.distanceText(m)}` : Number.isFinite(m) ? `あと ${X.kmText(m)} km` : "まだ";
  return `<button class="row" data-go="#/extreme/${encodeURIComponent(e.id)}"><div class="ico ${cls}"><span class="dir">${DIR_CHAR[e.dir]}</span></div>
    <div class="main"><div class="name">${esc(e.name)}</div><div class="meta">${esc(X.extremeKind(e))} ・ ${esc(X.extremeWhere(e))}</div></div>
    <div class="right ${st === "far" ? "far" : ""}">${right}</div></button>`;
}

function viewExtremes(view) {
  const rows = (pred) => extremeList.map((e, i) => [e, i]).filter(([e]) => pred(e));
  const byPref = new Map();
  for (const [e, i] of rows((e) => e.layer === "pref")) { if (!byPref.has(e.pref)) byPref.set(e.pref, []); byPref.get(e.pref).push([e, i]); }
  const reached = [...S.best].filter((m) => X.stage(m) === "reached").length;
  const ownRows = X.DIRS.filter((d) => S.own[d]).map((d) => {
    const p = S.own[d];
    return `<button class="row" data-go="#/extreme/own-${d}"><div class="ico plain"><span class="dir">${DIR_CHAR[d]}</span></div>
      <div class="main"><div class="name">いちばん${X.ownLabel(d)}: ${esc(S.ownCity[d] ?? "市町村の外")}</div>
      <div class="meta">${d === "n" || d === "s" ? `北緯 ${p.lat.toFixed(4)}°` : `東経 ${p.lon.toFixed(4)}°`}</div></div></button>`;
  }).join("");
  view.innerHTML = page(`<div class="hero"><div id="map-host" class="map"></div>${backBtn("#/home")}</div>
    <header><div class="eyebrow">EXTREMES</div><h1>日本の端</h1><p class="sub">到達 ${reached} / ${extremeList.length}。1km 以内で到達、10km 以内で「あと少し」。行けない離島は入れていません。</p></header>
    <div class="eyebrow">本土の四端</div><div class="list">${rows((e) => e.layer === "mainland").map(([e, i]) => extremeRow(e, i)).join("")}</div>
    <div class="eyebrow">島の四端</div><div class="list">${rows((e) => e.layer === "island").map(([e, i]) => extremeRow(e, i)).join("")}</div>
    ${ownRows ? `<div class="eyebrow">自分の端</div><div class="list">${ownRows}</div>` : ""}
    <div class="eyebrow">都道府県の四端</div>
    ${[...byPref].map(([pref, list]) => {
      const r = list.filter(([, i]) => X.stage(S.best[i]) === "reached").length;
      return `<details class="pref-group"><summary>${esc(pref)}<span>${r} / ${list.length}</span></summary><div class="list">${list.map(([e, i]) => extremeRow(e, i)).join("")}</div></details>`;
    }).join("")}`);
  showMap($("#map-host"), {
    fitTo: [{ lat: 45.6, lon: 128.9 }, { lat: 30.9, lon: 146 }],
    markers: extremeList.map((e, i) => ({ id: e.id, lat: e.lat, lon: e.lon, color: extremeColor(S.best[i]) })),
    onMarker: (mid) => (location.hash = `#/extreme/${encodeURIComponent(mid)}`),
  });
}

function viewExtreme(view, id) {
  let lat, lon, title, sub, note, color = "#3B3F4A";
  if (id.startsWith("own-")) {
    const d = id.slice(4), p = S.own[d];
    if (!p) { location.replace("#/extremes"); return; }
    ({ lat, lon } = p);
    title = `いちばん${X.ownLabel(d)}の所`;
    sub = S.ownCity[d] ?? "市町村の外";
    note = "これまでの旅でいちばん端まで来た点です。";
  } else {
    const i = extremeList.findIndex((e) => e.id === id);
    if (i < 0) { location.replace("#/extremes"); return; }
    const e = extremeList[i], m = S.best[i], st = X.stage(m);
    ({ lat, lon } = e);
    color = extremeColor(m);
    title = e.name;
    sub = `${X.extremeKind(e)} ・ ${X.extremeWhere(e)}`;
    note = st === "reached" ? `到達しました(${X.distanceText(m)})` : st === "near" ? `あと少し(${X.distanceText(m)})` : Number.isFinite(m) ? `いちばん近づいたのは ${X.kmText(m)} km` : "まだ近づいていません";
  }
  view.innerHTML = page(`<div class="hero"><div id="map-host" class="map"></div>${backBtn("#/extremes")}</div>
    <header><div class="eyebrow">EXTREME</div><h1>${esc(title)}</h1><p class="sub">${esc(sub)}</p></header>
    <div class="card"><p class="sub" style="margin:0">${esc(note)}</p><p class="hint" style="text-align:left">北緯 ${lat.toFixed(5)}° ・ 東経 ${lon.toFixed(5)}°</p></div>`);
  showMap($("#map-host"), { jump: [lat, lon, 10.5], markers: [{ id, lat, lon, color, big: true, name: title }] });
}

function viewLog(view) {
  const items = D.discoveryItems(D.forLog(S.found), names());
  const groups = D.ORDER.filter((g) => g !== "BORDER").map((g) => [g, items.filter((x) => x.group === g)]).filter(([, l]) => l.length);
  const level = rankOf(S.total).level;
  const done = new Set(S.found.filter((f) => f.kind === "HIDDEN").map((f) => f.target));
  const hints = Object.entries(D.HIDDEN_HINTS).filter(([k]) => !done.has(k));
  view.innerHTML = page(`<header><div class="eyebrow">DISCOVERIES</div><h1>発見の記録</h1><p class="sub">旅のあとに見つかったことの記録です。押すとその旅を開きます。</p></header>
    ${groups.map(([g, l]) => `<div class="eyebrow">${esc(D.GROUP_LABEL[g])}</div>${discoveryCards(l)}`).join("") || `<div class="empty">まだ発見がありません。</div>`}
    ${level >= D.HINT_LEVEL && hints.length ? `<div class="eyebrow">まだ見ぬ隠れ実績</div><div class="list">${hints.map(([, h]) =>
      `<div class="row"><div class="ico plain"><span class="dir">?</span></div><div class="main"><div class="meta" style="font-size:13px;color:var(--sub)">${esc(h)}</div></div></div>`).join("")}</div>` : ""}`);
}

function discoveryCards(items, { more = false, noTrip = false } = {}) {
  const card = (d) => {
    const [cls, icon] = DISC_ICON[d.icon] ?? DISC_ICON.first;
    const t = tripById(d.tripId);
    const meta = noTrip ? d.note : `${d.note}${t ? ` ・ ${t.name}` : ""}`;
    const tag = noTrip ? "div" : "button";
    return `<${tag} class="row" ${noTrip ? "" : `data-go="#/trip/${encodeURIComponent(d.tripId)}"`}><div class="ico ${cls}">${icon}</div>
      <div class="main"><div class="name" style="white-space:normal">${esc(d.title)}</div><div class="meta">${esc(meta)}</div></div></${tag}>`;
  };
  if (!more || items.length <= 3) return `<div class="list">${items.map(card).join("")}</div>`;
  return `<div class="list">${items.slice(0, 3).map(card).join("")}</div>
    <details><summary class="more">ほか ${items.length - 3} 件</summary><div class="list">${items.slice(3).map(card).join("")}</div></details>`;
}

async function viewSettings(view) {
  const last = await store.getSetting("lastBackup");
  let storage = `旅 ${S.trips.length} つ ・ 点 ${S.trips.reduce((s, t) => s + t.count, 0).toLocaleString()}`;
  if (navigator.storage?.estimate) {
    const { usage } = await navigator.storage.estimate();
    if (usage != null) storage += ` ・ 使っている容量 約${(usage / 1048576).toFixed(1)}MB`;
  }
  const persisted = await navigator.storage?.persisted?.();
  storage += persisted ? " ・ 消されにくい保存になっています" : standalone() ? "" : " ・ ホーム画面に追加すると消されにくくなります";
  view.innerHTML = page(`<div style="position:relative;height:48px">${backBtn("#/map")}</div>
    <header><div class="eyebrow">SETTINGS</div><h1>設定</h1></header>
    <div class="card"><h3>記録の書き出し・読み込み</h3>
      <p class="sub">旅の記録はこの iPhone の中だけにあります。ときどき書き出して、iCloud Drive などに保存してください。</p>
      <p class="sub">${last ? `前回の書き出し: ${esc(new Date(last).toLocaleString("ja-JP"))}` : "まだ書き出していません。"}</p>
      <button class="primary" data-act="export">記録を書き出す</button>
      <button class="secondary" data-act="restore">書き出したファイルから戻す</button></div>
    <div class="card"><h3>保存の状態</h3><p class="sub">${esc(storage)}</p></div>
    <div class="card"><h3>使い方</h3><p class="sub">記録アプリのおすすめと、旅を足すまでの手順。</p><button class="secondary" data-go="#/guide">使い方を見る</button></div>
    <div class="card"><h3>出典</h3><p class="sub">
      地図: <a href="https://github.com/gsi-cyberjapan/optimal_bvmap" target="_blank" rel="noopener">国土地理院最適化ベクトルタイル</a>(国土地理院)<br>
      市町村の境界・日本の端・県庁所在地などの場所: 「国土数値情報(行政区域データ)」(国土交通省)を加工して作成(CC BY 4.0)<br>
      地図の表示: MapLibre GL JS(<a href="licenses/maplibre-gl-LICENSE.txt">BSD-3-Clause</a>)、PMTiles(<a href="licenses/pmtiles-LICENSE.txt">BSD-3-Clause</a>)<br>
      書体: Zen Maru Gothic、Outfit(SIL Open Font License。<a href="licenses/ZenMaruGothic-OFL.txt">全文</a>・<a href="licenses/Outfit-OFL.txt">全文</a>)</p></div>
    <button class="danger" data-act="wipe">すべての旅を消す</button>`);
}

// ---- 使い方(記録アプリの案内) ----
// アプリの情報は 2026-12-08 に App Store の説明から確かめた(値段・機能は変わることがある)。
const RECORDER_APPS = [
  {
    name: "ルートヒストリー", url: "https://apps.apple.com/jp/app/id1473949280", tag: "おすすめ",
    points: ["日本語", "無料(広告あり)。GPX の書き出しは無料の機能", "画面をロックしても、ほかのアプリを使っていても記録できる", "iOS 16.6 以降"],
  },
  {
    name: "Open GPX Tracker", url: "https://apps.apple.com/jp/app/id984503772", tag: "広告なし",
    points: ["英語だけ", "完全に無料(広告も課金もなし)", "画面を消したときの記録については説明がないので、はじめに短い散歩で試してください", "iOS 12 以降(古い iPhone でも使える)"],
  },
];

function viewGuide(view) {
  view.innerHTML = page(`<div style="position:relative;height:48px">${backBtn("#/home")}</div>
    <header><div class="eyebrow">GUIDE</div><h1>使い方</h1>
    <p class="sub">Quiltrip の Web 版は、旅の記録そのものは別の記録アプリにまかせます。記録アプリが書き出した GPX ファイルを読み込むと、通った市町村の得点・地図・日本の端・発見が出ます。</p></header>
    <div class="eyebrow">1. 記録アプリを入れる</div>
    <div class="list">${RECORDER_APPS.map((a) => `<div class="card" style="margin:0">
      <div class="map-head"><h3>${esc(a.name)}</h3><span class="tag">${esc(a.tag)}</span></div>
      <ul class="sub" style="padding-left:18px">${a.points.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      <a class="secondary" style="text-align:center;text-decoration:none" href="${a.url}" target="_blank" rel="noopener">App Store で見る</a></div>`).join("")}</div>
    <p class="hint" style="text-align:left">ほかのアプリでも、GPX を書き出せて、点ごとに時刻が入っていれば使えます。値段や機能は 2026年12月に確かめたもので、変わることがあります。</p>
    <div class="eyebrow">2. 旅を記録する</div>
    <div class="card"><ol class="sub" style="padding-left:18px;margin:0">
      <li>出かけるときに、記録アプリで記録を始める。</li>
      <li>位置情報は「常に」か「使用中のみ」を許可し、「正確な位置情報」をオンにする(オフだと町の判定がずれます)。</li>
      <li>泊まりの旅は、帰るまで記録したままでも、日ごとに分けてもかまいません。宿で止めて翌朝に始めても、同じ所にいれば泊として数えます。</li>
      <li>帰ったら記録を止める。</li></ol></div>
    <div class="eyebrow">3. GPX を書き出して読み込む</div>
    <div class="card"><ol class="sub" style="padding-left:18px;margin:0">
      <li>記録アプリでその旅のログを開き、GPX で書き出す(共有ボタンから)。</li>
      <li>共有の画面で「"ファイル" に保存」を選ぶ。</li>
      <li>Quiltrip の「GPX を読み込む」で、保存したファイルを選ぶ。何個かまとめて選べます。</li></ol>
      <p class="sub">1つの GPX が1つの旅になります。同じ GPX を2回入れても、二重には数えません。「時刻のない GPX」と出たら、点の時刻を書き出さないアプリなので、別のアプリを使ってください。</p></div>
    <div class="eyebrow">4. 記録を守る</div>
    <div class="card"><p class="sub" style="margin:0">旅の記録はこの iPhone の中だけにあります。Safari の共有ボタン →「ホーム画面に追加」で開くと消されにくくなります。ときどき設定の「記録を書き出す」で、iCloud Drive などに保存してください。</p></div>
    <button class="primary" data-act="import" style="margin-top:18px">GPX を読み込む</button>`);
}

// ---- 案内 ----
const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
function installBanner() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (!ios || standalone() || sessionStorage.getItem("hideInstall")) return "";
  return `<div class="banner"><b>ホーム画面に追加して使ってください</b>
    <p>Safari のままだと、7日間開かないと旅の記録が消されることがあります。下の <span class="share">共有</span> ボタン →「ホーム画面に追加」で、アプリのように開けます。</p>
    <button class="text" data-act="hide-install">あとで</button></div>`;
}
let lastBackup = null;
function backupBanner() {
  if (!S.trips.length) return "";
  const stale = !lastBackup || Date.now() - lastBackup > BACKUP_NAG_DAYS * 864e5;
  const newer = S.trips.some((t) => !lastBackup || t.importedAt > lastBackup);
  if (!(stale && newer)) return "";
  return `<div class="banner warn"><b>記録を書き出しておきましょう</b><p>${lastBackup ? `前回の書き出しから ${Math.floor((Date.now() - lastBackup) / 864e5)} 日たちました。` : "まだ一度も書き出していません。"}iPhone の中だけにあるので、消えたときに戻せるように。</p><button class="text" data-act="export">いま書き出す</button></div>`;
}

// ---- 読み込み ----
async function importFiles(files) {
  const existing = new Set(S.trips.map((t) => t.id));
  const added = [], skipped = [], failed = [];
  for (const f of files) {
    try {
      const { points, noTime } = parseGpx(await f.text());
      if (points.length < 2) { failed.push(`${f.name}(${noTime ? "時刻のない GPX" : "点がない"})`); continue; }
      points.sort((a, b) => a.t - b.t);
      const first = points.find((p) => index.find(p.lat, p.lon));
      const d = new Date(points[0].t + 9 * 3600000);
      const name = `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${first ? `${index.find(first.lat, first.lon).name}から` : "の旅"}`;
      const trip = store.makeTrip(points, { name, fileName: f.name });
      if (existing.has(trip.id)) { skipped.push(f.name); continue; }
      existing.add(trip.id);
      added.push(trip);
    } catch (e) {
      failed.push(`${f.name}(${e.message})`);
    }
  }
  const before = S.total;
  if (added.length) {
    await store.putTrips(added);
    await busy(refresh);
  }
  const msg = [];
  if (skipped.length) msg.push(`${skipped.length}つは読み込み済み`);
  if (failed.length) msg.push(`読めなかった: ${failed.join("、")}`);
  if (added.length) {
    store.askPersist();
    showImported(added, before);
    if (msg.length) toast(msg.join("。"));
  } else {
    toast(msg.join("。") || "何も読み込みませんでした");
  }
  render();
}

/** 読み込んだ旅のまとめ(得点・ランク・この旅の発見)。 */
function showImported(added, before) {
  const ids = new Set(added.map((t) => t.id));
  const items = D.discoveryItems(D.forSummary(S.found.filter((f) => ids.has(f.tripId))), names());
  const up = rankOf(S.total).level > rankOf(before).level ? rankOf(S.total) : null;
  const title = added.length === 1 ? esc(added[0].name) : `${added.length}つの旅`;
  openSheet(`<div class="eyebrow" style="margin-top:0">NEW TRIP</div><h3 style="font-size:20px">${title}を足しました</h3>
    <p class="sub">得点 +${Math.round(S.total - before)} 点(ぜんぶで ${Math.round(S.total)} 点)</p>
    ${up ? `<div class="banner" style="margin-top:10px"><b>ランクが「${esc(up.label)}」に上がりました</b></div>` : ""}
    ${items.length ? `<div class="eyebrow">${added.length === 1 ? "この旅の発見" : "発見"}</div>${discoveryCards(items, { more: true, noTrip: added.length === 1 })}` : ""}
    ${added.length === 1 ? `<button class="primary" data-act="close-sheet" data-go="#/trip/${encodeURIComponent(added[0].id)}">この旅を見る</button>` : ""}
    <button class="secondary" data-act="close-sheet">閉じる</button>`);
}

async function doExport() {
  const blob = await store.exportBackup();
  const d = new Date();
  const name = `quiltrip-backup-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
  const file = new File([blob], name, { type: "application/json" });
  // iPhone では共有シート(「ファイル」に保存など)を出す。使えなければダウンロード
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === "AbortError") return; throw e; }
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  lastBackup = Date.now();
  await store.setSetting("lastBackup", lastBackup);
  render();
  toast("書き出しました");
}

// ---- 共通 ----
const stayMs = (stay) => { let s = 0; for (const v of stay.days.values()) s += v; return s; };
function hours(ms) {
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ""}`;
}
/** 狭い所に出す時間(10時間以上は時間だけ)。 */
function shortHours(ms) {
  const h = ms / 3600000;
  return h >= 10 ? `${Math.round(h)}時間` : hours(ms);
}
function openSheet(html) { $("#sheet .sheet-body").innerHTML = html; $("#sheet").hidden = false; }
function closeSheet() { $("#sheet").hidden = true; }
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4500);
}
async function busy(fn) {
  $("#busy").hidden = false;
  await new Promise((r) => setTimeout(r, 30)); // 表示してから計算する
  try { return await fn(); } finally { $("#busy").hidden = true; }
}
function showRanks() {
  const now = rankOf(S.total);
  openSheet(`<h3>ランク</h3><p class="sub">市町村の得点(1つの町で100点まで)を合わせた点数で上がります。</p>`
    + RANKS.map((r) => `<div class="rank-row ${r === now ? "on" : ""}"><span>${esc(r.label)}</span><span class="pts">${r.min.toLocaleString()}点〜</span></div>`).join("")
    + `<button class="secondary" data-act="close-sheet">閉じる</button>`);
}

function bind() {
  window.addEventListener("hashchange", render);
  document.addEventListener("click", async (e) => {
    if (e.target.id === "sheet") return closeSheet();
    const el = e.target.closest("[data-act], [data-go], [data-back]");
    if (!el) return;
    if (el.dataset.back) {
      // アプリの中から来たなら戻る。リンクから直接開いたときは親の画面へ
      if (history.length > 1 && sessionStorage.getItem("navigated")) history.back(); else location.hash = el.dataset.back;
      return;
    }
    const act = el.dataset.act;
    try {
      if (act === "import") $("#file-gpx").click();
      else if (act === "ranks") showRanks();
      else if (act === "close-sheet") closeSheet();
      else if (act === "hide-install") { sessionStorage.setItem("hideInstall", "1"); render(); }
      else if (act === "export") await doExport();
      else if (act === "restore") $("#file-backup").click();
      else if (act === "delete") {
        const t = tripById(el.dataset.id);
        if (t && confirm(`「${t.name}」を消しますか?\nこの旅の得点と発見もなくなります。`)) {
          await store.deleteTrip(t.id);
          await busy(refresh);
          location.hash = "#/trips";
        }
      } else if (act === "wipe") {
        if (confirm("すべての旅を消しますか?\n書き出したファイルがなければ、元に戻せません。")) { await store.clearTrips(); await refresh(); render(); toast("すべての旅を消しました"); }
      }
      if (el.dataset.go) { sessionStorage.setItem("navigated", "1"); location.hash = el.dataset.go; }
    } catch (err) {
      toast(`うまくいきませんでした: ${err.message}`);
    }
  });
  $("#file-gpx").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    if (files.length) await importFiles(files);
  });
  $("#file-backup").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    try {
      const n = await store.importBackup(await f.text());
      await busy(refresh);
      render();
      toast(`${n}つの旅を戻しました`);
    } catch (err) {
      toast(`戻せませんでした: ${err.message}`);
    }
  });
}

store.getSetting("lastBackup").then((v) => (lastBackup = v ?? null));
main().catch((e) => { document.body.insertAdjacentHTML("afterbegin", `<p style="padding:20px;color:#B4532A">読み込めませんでした: ${esc(e.message)}</p>`); });
