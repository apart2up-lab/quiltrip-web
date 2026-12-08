// GPX を読んで点の並び [{lat, lon, t, seg, acc, speed}] にする。時刻のない点は使わない(滞在の時間が数えられないため)。
// trk の点を優先し、なければ rte の点を使う。並びはファイルの順(記録の順)のまま。
// seg は trkseg の通し番号(線の切れ目)。speed は <speed> か拡張の中の speed[m/s](なければ null)。
// acc(精度[m])は GPX に決まった欄がないので null(Android 版が書き出した desc の accuracy_m= だけは読む)。

const local = (el) => el.localName || el.nodeName.replace(/^.*:/, "");

function speedOf(pt) {
  for (const el of pt.getElementsByTagName("*")) {
    if (local(el).toLowerCase() === "speed") {
      const v = Number(el.textContent.trim());
      if (Number.isFinite(v) && v >= 0) return v;
    }
  }
  return null;
}

function accOf(pt) {
  const desc = pt.getElementsByTagNameNS("*", "desc")[0]?.textContent ?? "";
  const m = /accuracy_m=([\d.]+)/.exec(desc);
  return m ? Number(m[1]) : null;
}

export function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("GPX として読めませんでした");
  const points = [];
  let noTime = 0;
  const read = (nodes, seg) => {
    for (const n of nodes) {
      const lat = Number(n.getAttribute("lat"));
      const lon = Number(n.getAttribute("lon"));
      const timeEl = n.getElementsByTagNameNS("*", "time")[0];
      const t = timeEl ? Date.parse(timeEl.textContent.trim()) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      if (!Number.isFinite(t)) { noTime++; continue; }
      // Android 版が書き出した、道路に沿って補った点は使わない(測った点ではないため)
      if ((n.getElementsByTagNameNS("*", "desc")[0]?.textContent ?? "").trim() === "estimated") continue;
      points.push({ lat, lon, t, seg, acc: accOf(n), speed: speedOf(n) });
    }
  };
  const segs = [...doc.getElementsByTagNameNS("*", "trkseg")];
  if (segs.length) segs.forEach((s, i) => read(s.getElementsByTagNameNS("*", "trkpt"), i));
  else read(doc.getElementsByTagNameNS("*", "rtept"), 0);
  const nameEl = doc.getElementsByTagNameNS("*", "trk")[0]?.getElementsByTagNameNS("*", "name")[0];
  return { points, noTime, name: nameEl?.textContent.trim() || null };
}
