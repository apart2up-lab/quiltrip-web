// 市町村の得点・滞在・泊・ランク。
// Android 版 core/CityScore.kt・Rank.kt・Geo.kt と app/data/CityTotals.kt を書き移したもの。
// 値と式を変えるときは Android 版と一緒に変える(test/verify-demo.mjs で同じ結果になるかを確かめる)。
//
// 日付は日本時間(Asia/Tokyo、+9時間で夏時間なし)で切る。日は「1970-01-01 からの日数」の整数で持つ。

export const MAX = 100;
export const DAY_CAP = 10;
const HOUR_MS = 3600000;
const FIRST_MS = 2 * HOUR_MS;
const LATE_SLOT_MS = 45 * 60000;
const DAY_MS = 86400000;
const TZ_MS = 9 * HOUR_MS;

export const STAGE_MIN = [0, 10, 30, 50, 70, 90];
export const STAGE_NAMES = ["通りすがり", "顔見知り", "知り合い", "なじみ", "ゆかり", "第二のふるさと"];

export const STAY_RADIUS_M = 500;
export const NIGHT_MIN_MS = 4 * HOUR_MS;
export const NIGHT_END_HOUR = 5;
export const NIGHT_OVERLAP_MS = HOUR_MS;

/** 日本時間の日(1970-01-01 からの日数)。 */
export const dayOf = (t) => Math.floor((t + TZ_MS) / DAY_MS);
/** その日の 0 時(日本時間)の epoch ミリ秒。 */
export const dayStart = (d) => d * DAY_MS - TZ_MS;
/** 日を "2026-05-02" の形に。 */
export const dayLabel = (d) => new Date(d * DAY_MS).toISOString().slice(0, 10);

const EARTH_RADIUS_M = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
export function distanceMeters(lat1, lon1, lat2, lon2) {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

/** 1日の滞在の点。最初の2時間は1時間ごとに1点、そのあとは45分ごとに1点、1日10点まで。 */
export function dayPoints(ms) {
  const first = Math.floor(Math.min(ms, FIRST_MS) / HOUR_MS);
  const late = ms > FIRST_MS ? Math.floor((ms - FIRST_MS) / LATE_SLOT_MS) : 0;
  return Math.min(DAY_CAP, first + late);
}

/** 過ごし方 {days: Map<日, ms>, nights} の得点。 */
export function scoreOf(stay) {
  let s = 0;
  for (const ms of stay.days.values()) s += dayPoints(ms);
  return Math.min(MAX, s);
}

/** 0〜5。 */
export function stageOf(score) {
  let st = 0;
  for (let i = 0; i < STAGE_MIN.length; i++) if (score >= STAGE_MIN[i]) st = i;
  return st;
}

/**
 * 旅({id, points: [{lat, lon, t}]}、点は記録の順)の、市町村ごとの日ごとの滞在時間。
 * 隣り合う2点が同じ市町村にあれば、その間の時間を足す。日をまたぐ間は0時で分ける。
 */
export function stayDays(trip, cityOf) {
  const result = new Map();
  let prev = null, prevCity = null;
  for (const p of trip.points) {
    const city = cityOf(p);
    if (prev && city != null && city === prevCity && p.t > prev.t) {
      let days = result.get(city);
      if (!days) result.set(city, (days = new Map()));
      let from = prev.t;
      while (from < p.t) {
        const d = dayOf(from);
        const to = Math.min(p.t, dayStart(d + 1));
        days.set(d, (days.get(d) ?? 0) + (to - from));
        from = to;
      }
    }
    prev = p;
    prevCity = city;
  }
  return result;
}

/** [start, end] が、各日の 0〜5 時と重なる長さ。 */
function nightOverlaps(start, end) {
  const out = [];
  for (let d = dayOf(start); d <= dayOf(end); d++) {
    const ws = dayStart(d);
    const we = ws + NIGHT_END_HOUR * HOUR_MS;
    const overlap = Math.min(end, we) - Math.max(start, ws);
    if (overlap > 0) out.push([d, overlap]);
  }
  return out;
}

/** すべての旅(古い順)から泊を見つける。旅と旅のあいだも同じ場所にいたとみなす。 */
export function nights(trips, cityOf) {
  const all = [];
  for (const t of trips) for (const p of t.points) all.push([t.id, p]);
  all.sort((a, b) => a[1].t - b[1].t); // 安定ソート(Kotlin の sortedBy と同じ)
  const candidates = [];
  let i = 0;
  while (i < all.length) {
    const [tripId, anchor] = all[i];
    let j = i;
    while (j + 1 < all.length && distanceMeters(anchor.lat, anchor.lon, all[j + 1][1].lat, all[j + 1][1].lon) <= STAY_RADIUS_M) j++;
    const start = anchor.t;
    const end = all[j][1].t;
    if (end - start >= NIGHT_MIN_MS) {
      const city = cityOf(anchor);
      if (city != null) {
        for (const [date, overlap] of nightOverlaps(start, end)) {
          if (overlap >= NIGHT_OVERLAP_MS) candidates.push({ date, city, tripId, start, end, lat: anchor.lat, lon: anchor.lon });
        }
      }
    }
    i = j + 1;
  }
  // 1つの夜は、いちばん長くとどまった場所の1回だけ(同じ長さなら先のもの)
  const byDate = new Map();
  for (const c of candidates) {
    const cur = byDate.get(c.date);
    if (!cur || c.end - c.start > cur.end - cur.start) byDate.set(c.date, c);
  }
  return [...byDate.values()].sort((a, b) => a.date - b.date);
}

/**
 * すべての旅を合わせた、市町村ごとの過ごし方。
 * 返すのは { totals: Map<市町村コード, {days, nights}>, nights, stayByTrip: Map<旅ID, Map<市町村, Map<日, ms>>> }。
 */
export function computeTotals(trips, cityOf) {
  const sorted = [...trips].sort((a, b) => (a.points[0]?.t ?? Infinity) - (b.points[0]?.t ?? Infinity));
  const stayByTrip = new Map(sorted.map((t) => [t.id, stayDays(t, cityOf)]));
  const ns = nights(sorted, cityOf);
  const totals = new Map();
  const get = (code) => {
    let s = totals.get(code);
    if (!s) totals.set(code, (s = { days: new Map(), nights: 0 }));
    return s;
  };
  for (const stays of stayByTrip.values()) {
    for (const [code, days] of stays) {
      const s = get(code);
      for (const [d, ms] of days) s.days.set(d, (s.days.get(d) ?? 0) + ms);
    }
  }
  for (const n of ns) get(n.city).nights++;
  return { totals, nights: ns, stayByTrip };
}

// ---- ランク(名前と点数は Android 版と同じ仮の値) ----
export const RANKS = [
  [1, "はじめの一歩", 0], [2, "おさんぽ", 20], [3, "旅びと", 60], [4, "道ゆく人", 150], [5, "地図あるき", 300],
  [6, "日本めぐり", 600], [7, "街道の達人", 1000], [8, "日本通", 2000], [9, "日本の旅人", 4000], [10, "日本を知る人", 8000],
].map(([level, name, min]) => ({ level, name, min, label: `Lv.${level} ${name}` }));

export function rankOf(total) {
  let r = RANKS[0];
  for (const x of RANKS) if (total >= x.min) r = x;
  return r;
}
export function nextRank(total) {
  return RANKS[RANKS.indexOf(rankOf(total)) + 1] ?? null;
}
export function toNext(total) {
  const n = nextRank(total);
  return n ? Math.max(0, n.min - total) : 0;
}
export function rankProgress(total) {
  const now = rankOf(total), n = nextRank(total);
  if (!n) return 1;
  return Math.min(1, Math.max(0, (total - now.min) / (n.min - now.min)));
}
export function totalScore(totals) {
  let s = 0;
  for (const st of totals.values()) s += scoreOf(st);
  return s;
}
