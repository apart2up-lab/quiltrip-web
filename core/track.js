// 旅の距離。Android 版 core/Geo.kt の TrackStats を書き移したもの(止まっているときのぶれ・とげを数えない)。
// 点は { lat, lon, t, seg, acc, speed }。acc と speed は分からなければ null。

import { distanceMeters } from "./score.js";

const STILL_SPEED_MPS = 0.5;
const STILL_JUMP_M = 200;
const CRUISE_SPEED_MPS = 8;
const TUNNEL_GAP_MAX_MS = 15 * 60000;
// Android 版は Float(32ビット)で持つので、比べる前に同じ丸めをする
const f32 = (v) => (v == null ? null : Math.fround(v));

function looksLikeTunnel(a, b) {
  const sa = f32(a.speed), sb = f32(b.speed);
  if (sa == null || sb == null) return false;
  if (sa < CRUISE_SPEED_MPS || sb < CRUISE_SPEED_MPS) return false;
  const dt = b.t - a.t;
  if (dt <= 0 || dt > TUNNEL_GAP_MAX_MS) return false;
  const v = distanceMeters(a.lat, a.lon, b.lat, b.lon) / (dt / 1000);
  return v >= 5 && v <= 45;
}

function stepMeters(a, b) {
  if (a.seg !== b.seg) return looksLikeTunnel(a, b) ? distanceMeters(a.lat, a.lon, b.lat, b.lon) : 0;
  const d = distanceMeters(a.lat, a.lon, b.lat, b.lon);
  const sa = f32(a.speed), sb = f32(b.speed);
  const jitter = sa != null && sb != null
    ? sa < STILL_SPEED_MPS && sb < STILL_SPEED_MPS && d < STILL_JUMP_M
    : d < f32((f32(a.acc) ?? 50) + (f32(b.acc) ?? 50));
  return jitter ? 0 : d;
}

function withoutSpikes(points) {
  if (points.length < 3) return points;
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1], p = points[i], b = points[i + 1];
    const spike = p.speed == null && a.seg === p.seg && p.seg === b.seg &&
      distanceMeters(a.lat, a.lon, p.lat, p.lon) + distanceMeters(p.lat, p.lon, b.lat, b.lon) >
      2 * distanceMeters(a.lat, a.lon, b.lat, b.lon) + 2 * (f32(p.acc) ?? 50);
    if (!spike) out.push(p);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** 旅の距離[m]。 */
export function trackDistance(points) {
  const kept = withoutSpikes(points);
  let sum = 0;
  for (let i = 1; i < kept.length; i++) sum += stepMeters(kept[i - 1], kept[i]);
  return sum;
}

/**
 * GPX の点に速度がないとき、前の点からの速さを入れる(Web 版だけ)。
 * Android 版は端末の速度で「止まっているときのぶれ」を見分けるが、GPX には速度も精度もないことが多い。
 * そのままだと 100m 未満の移動がすべてぶれとみなされ、細かく記録した旅の距離が 0 に近くなるため。
 */
export function fillSpeeds(points) {
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.speed != null) continue;
    const q = points[i - 1] ?? points[i + 1];
    if (!q) continue;
    const dt = Math.abs(p.t - q.t) / 1000;
    p.speed = dt > 0 ? distanceMeters(p.lat, p.lon, q.lat, q.lon) / dt : 0;
  }
  return points;
}
