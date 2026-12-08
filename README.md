# Quiltrip Web 版(iPhone の友達向け)

2026-12-08 に作り始めた。Android 版(`../Quiltrip`)を iPhone の人にも使ってもらうための Web 版(方針 B)。
記録は既存の GPX 記録アプリに任せ、このページで GPX を読み込んで、地図・市町村の得点・ランク・日本の端・発見を出す。

## 画面
- 下のタブは Android 版と同じ「地図・旅・あしあと」。設定は地図の右上の歯車。
- **地図**: Android 版と同じ下地(国土地理院最適化ベクトルタイル。ズーム9未満は白地図、9〜13は色つき、13以上は単色)、市町村の段階の緑、県境、海岸線(9未満)、市町村名(7.5から)、すべての旅の線。線を押すとその旅を開く。
- **旅**: GPX の読み込みと旅の一覧。旅の詳細は、その旅の線の地図・距離・時間・この旅の発見(3件と「ほか ○件」)・過ごした市町村・削除。
- **あしあと**: 日本地図のカード(得点・ランク(押すと一覧)・帯)、3つのタイル(市町村・日本の端・実績)、最近の発見3件。
  - 市町村: 点数の一覧。
  - 日本の端: 地図の上の208の印(到達は濃い緑、あと少しは中間の緑、まだは灰色)、本土の四端・島の四端・自分の端・都道府県の四端(県ごとに開く)。行を押すとその端の地図。
  - 発見の記録: 種類ごとの一覧(押すと旅を開く)。Lv.7 から「まだ見ぬ隠れ実績」のヒント。
- **使い方**(`#/guide`): おすすめの記録アプリ(ルートヒストリー・Open GPX Tracker。2026-12-08 に App Store の説明で確かめた。ウェイログは iOS 18 以降が要り、画面オフの記録が書かれていないので外した)と、記録 → 書き出し → 読み込みの手順。旅の一覧・あしあと・設定から開く。**どちらのアプリも、実機で GPX を書き出して読み込めるかはまだ試していない。**
- GPX を読み込むと、まとめのシート(得点の増え・ランクアップ・この旅の発見)を出す。
- ホーム画面への追加の案内(Safari で開いたとき)、14日書き出していないときの知らせ、`navigator.storage.persist()`。
- 通信がなくても開ける(Service Worker。https で開いたときだけ動く)。地図の絵だけは通信で取る。位置は外へ送らない。

## Android 版との関係
- 計算は Android 版の `core` を JavaScript に書き移したもの(`core/`):
  - `score.js` ← CityScore・StayCalculator・Rank・CityTotals・Geo
  - `track.js` ← TrackStats(距離)
  - `extremes.js` ← Extremes
  - `discoveries.js` ← Discoveries(DiscoveryEngine)と app の DiscoveryText(画面の文・隠れ実績の名前とヒント)
  - `area-index.js` ← AreaIndex
- Kotlin/JS にしなかったのは、`core` が java.time と java.io を使っていて、作り直しのほうが大きかったため。
- **Android 版の式・値・文を変えたら、ここも直す。** 同じ結果か確かめる:
  - `node test/verify-demo.mjs ../Quiltrip` — 得点・ランク(Android 版の `core/build/demo-report.txt` と比べる。先に Android 版で `gradlew :core:test`)
  - `node test/verify-discoveries.mjs ../Quiltrip` — 旅ごとの事実(市町村・県境・距離・自分の端・三県境)、208の端への距離、発見132件、発見の記録(答えは `test/fixtures/android-demo-discoveries.json`。2026-12-08 に Android 版のコードを一時的なテストで動かして作った。Android 版を変えたら作り直す)
- 2026-12-08 時点で、架空の旅7つですべて一致(266点・Lv.4・11県・88市町村、到達2・あと少し7、旅7は 501km で隠れ実績「海から海へ」)。
- `data/` は Android 版の assets の写し(areas.bin・japan_map.json・places.json・extremes.json・map_vector_layers.json・prefecture_borders.geojson・coastline.geojson・city_labels.geojson)。境界を作り直したら写し直し、`sw.js` の VERSION を上げる。
- 書体(Zen Maru Gothic・Outfit、OFL)とライセンス文も Android 版から写した。地図は MapLibre GL JS 5.24.1 と pmtiles 4.5.0(どちらも BSD-3-Clause、`vendor/`)。

## Android 版と違うところ
- 記録アプリが付ける点をそのまま使う(Android 版の点の取捨・空きの補いはしない)。
- GPX に速度がない点は、前の点からの速さを入れる(`track.js` の `fillSpeeds`)。Android 版は端末の速度で「止まっているときのぶれ」を見分けるが、GPX には速度も精度もないことが多く、そのままだと細かく記録した旅の距離が 0 に近くなるため。
- 線の切れ目は trkseg ごと。Android 版が書き出した GPX の推定点(desc が estimated)は読まない。
- 日付は日本時間で固定。
- 1つの GPX = 1つの旅。旅の名前は「日付 最初の市町村から」で、変えられない。
- ピース・1年のふりかえり・国道・鉄道・写真・ウィジェットはない。

## 手元で試す
```
node tools/serve.mjs 8080   → http://localhost:8080/
```
## 公開(2026-12-08)
- **https://apart2up-lab.github.io/quiltrip-web/**(GitHub Pages。リポジトリ apart2up-lab/quiltrip-web、公開。main の / をそのまま出す)。
- 更新は main に push するだけ(1分ほどで反映)。中身を変えたら `sw.js` の VERSION を上げる(上げないと、開いたことのある端末は古い部品のまま)。
- 公開版で、読み込み・得点(266点)・通信なしでの起動を確かめた(Chrome)。
**本物の iPhone(Safari)ではまだ試していない**(2026-12-08 は Chrome を iPhone の大きさにして試した)。
