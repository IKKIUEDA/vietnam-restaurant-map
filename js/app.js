// 1. 地図を作る(最初は日本全体が見える位置に表示)
// ※ maxZoom(いちばん拡大できる段階)は、ここで決めておく。ピンをまとめる部品(markercluster)が、これが無いと動かないため
//   (前は、地図の画像の設定(maxZoom: 19)から自動で決まっていたが、データから描く地図ではそれが無い)
// ※ MapLibre と WebGL が使える端末では、地図を回転・傾けられる MapLibre の地図にする(js/gl-map.js)。
//   使えない古い端末では、これまでどおりの Leaflet の地図にする(どちらも、同じ呼び方で使える)
const MAP_ATTRIBUTION =
  '&copy; <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">OpenMapTiles</a>' +
  ' &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
const BASE_STYLE_URL = "https://tile.openstreetmap.jp/styles/maptiler-basic-ja/style.json";
const USE_GL_MAP = typeof canUseGLMap === "function" && canUseGLMap();
const map = USE_GL_MAP
  ? new GLMap("map", { style: BASE_STYLE_URL, center: [36.0, 137.0], zoom: 5, maxZoom: 19, attribution: MAP_ATTRIBUTION })
  : L.map("map", { maxZoom: 19 }).setView([36.0, 137.0], 5);

// スマホ(指で操作する画面): 地図を2回続けてタップすると、タップした場所を中心に1段階拡大する
//   ・ブラウザによっては、2回タップを地図に伝えてくれないので、このアプリで自分で判定する
//   ・お店のピン・数字の丸・ボタン・吹き出しの上の2回タップは対象外(それぞれの動きを優先する)
//   ・ブラウザ側の2回タップの拡大と二重にならないよう、指の画面では Leaflet の「ダブルクリックで拡大」は止める
function enableDoubleTapZoom(targetMap) {
  const container = targetMap.getContainer();
  const TAP_GAP_MS = 300; // 1回目と2回目のタップの間が、これより短いと「2回タップ」
  const TAP_MOVE_PX = 30; // 1回目と2回目の位置のずれが、これより小さいと「同じ場所」
  let lastTap = null; // { time, x, y }
  let start = null; // いまのタッチの始まり { x, y, moved }
  const ignore = (target) =>
    target && target.closest && target.closest(".leaflet-marker-icon, .leaflet-popup, .leaflet-control, .shop-cluster, button, a");
  container.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length !== 1) {
        start = null;
        lastTap = null; // 2本指(ピンチ)のときは、2回タップとして数えない
        return;
      }
      start = { x: ev.touches[0].clientX, y: ev.touches[0].clientY, moved: false };
    },
    { passive: true }
  );
  container.addEventListener(
    "touchmove",
    (ev) => {
      if (!start || ev.touches.length !== 1) return;
      const t = ev.touches[0];
      if (Math.abs(t.clientX - start.x) > 10 || Math.abs(t.clientY - start.y) > 10) start.moved = true; // 地図を動かしたときは、タップではない
    },
    { passive: true }
  );
  container.addEventListener("touchend", (ev) => {
    if (!start || start.moved || ev.touches.length !== 0 || ignore(ev.target)) {
      start = null;
      lastTap = null;
      return;
    }
    const now = Date.now();
    const x = start.x;
    const y = start.y;
    start = null;
    if (lastTap && now - lastTap.time < TAP_GAP_MS && Math.abs(x - lastTap.x) < TAP_MOVE_PX && Math.abs(y - lastTap.y) < TAP_MOVE_PX) {
      lastTap = null;
      ev.preventDefault(); // ブラウザ側の拡大(ページ全体の拡大)をさせない
      const rect = container.getBoundingClientRect();
      const point = L.point(x - rect.left, y - rect.top);
      targetMap.setZoomAround(point, Math.min(targetMap.getZoom() + 1, targetMap.getMaxZoom()));
    } else {
      lastTap = { time: now, x, y };
    }
  });
}
// (MapLibre の地図は、指の画面でも2回タップで拡大できるので、この仕組みは Leaflet の地図のときだけ使う)
if (!USE_GL_MAP && window.matchMedia && window.matchMedia("(pointer: coarse)").matches) {
  map.doubleClickZoom.disable();
  enableDoubleTapZoom(map);
}

// 2. 背景の地図
//   ・OpenStreetMap Japan(OSMFJ)の「MapTiler Basic(日本語)」を、画像ではなく「データ(ベクトルタイル)」で受け取り、
//     MapLibre でブラウザの中に描く。データで受け取ると、文字の種類ごとに、出す・出さない・大きさを決められる
//     (customizeBaseMap で、丁目・埋立地などの細かい地名や番地を消し、区・市の名前を大きく・英語つきにしている)
//   ・MapLibre を読み込めなかったとき・古い端末で使えないときは、これまでどおりの「画像」の地図にする
//   ・無料・APIキー不要。出典の表示だけ必要

const vectorMaps = []; // ベクトル地図(一覧の地図・詳細ページの地図)。言語を切り替えたときに、地名の書き方を変えるため

// 背景の地図を作る関数。一覧の地図と、詳細ページの地図で、同じものを使う
function createBaseLayer() {
  if (canUseVectorMap()) {
    try {
      const layer = L.maplibreGL({
        style: BASE_STYLE_URL,
        attribution: MAP_ATTRIBUTION,
        attributionControl: false, // 出典は、Leaflet の右下の表示に出す(上の attribution)
        // 描く細かさ: スマホの画面はきめが細かく(3倍など)、そのまま描くと重いので、パソコンと同じ2倍までにする
        pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      });
      layer.on("add", (event) => {
        // 出典(OpenMapTiles・OpenStreetMap)を、地図の右下に出す(このプラグインは自動では出さないため)
        const m = event.target._map;
        if (m && m.attributionControl) m.attributionControl.addAttribution(MAP_ATTRIBUTION);
        const gl = layer.getMaplibreMap();
        if (!gl) return;
        if (!vectorMaps.includes(gl)) vectorMaps.push(gl);
        if (gl.isStyleLoaded()) customizeBaseMap(gl);
        else gl.once("load", () => customizeBaseMap(gl));
      });
      return layer;
    } catch (e) {
      // うまく作れなかったときは、下の「画像」の地図にする
    }
  }
  return L.tileLayer("https://tile.openstreetmap.jp/styles/maptiler-basic-ja/{z}/{x}/{y}{r}.png", {
    maxZoom: 19,
    attribution: MAP_ATTRIBUTION,
  });
}

// MapLibre(と、Leaflet 用のプラグイン)が読み込めていて、端末が WebGL(地図を描く機能)に対応しているか
function canUseVectorMap() {
  if (typeof L.maplibreGL !== "function" || typeof maplibregl === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch (e) {
    return false;
  }
}

// 区・市の名前の書き方(日本語の画面: 英語(小さく)の下に日本語 / それ以外: 英語だけ)
function cityLabelField() {
  const en = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
  return currentLang === "ja"
    ? ["format", ["upcase", en], { "font-scale": 0.5 }, "\n", {}, ["get", "name"], {}]
    : ["format", en, {}];
}

// 周りのお店・施設と、町の名前の書き方
//   ・日本語の画面: 地図のデータの名前(日本語)のまま
//   ・英語・ベトナム語の画面: 英語の名前(name:en)があれば英語、無ければローマ字(name:ja-Latn)、それも無ければ元の名前
//     ※ name:latin は、漢字を中国語の読み(ピンイン)で書き換えたものが入っていることがあるので使わない
function localNameField() {
  if (currentLang === "ja") return ["get", "name"];
  return ["coalesce", ["get", "name:en"], ["get", "name:ja-Latn"], ["get", "name"]];
}

// 駅の名前の書き方(日本語の画面: 英語(小さく)の下に「〇〇駅」 / それ以外: 英語だけ)
function stationLabelField() {
  const en = ["case", ["!=", ["get", "en"], ""], ["get", "en"], ["get", "name"]];
  return currentLang === "ja"
    ? ["format", en, { "font-scale": 0.75 }, "\n", {}, ["concat", ["get", "name"], "駅"], {}] // 日本語は「〇〇駅」と書く(駅だと分かりやすいように)
    : ["format", en, {}];
}

// 周りのお店・施設の種類分け(地図のデータの class / subclass で分ける)
//   アイコン付き: 🍜 レストラン / ☕ カフェ / 🛒 食材・スーパー / 💇 美容・サロン /
//                行政・公共施設(市役所・郵便局・警察など)はマーク無しで名前だけ / 🌏 海外・エスニック料理(いちばん優先)
//   それ以外のお店は青い小さな丸、そのほかの施設(病院・学校・図書館・銀行なども)は灰色の小さな丸
// 海外の料理・エスニック料理らしいお店の名前に含まれる言葉(地図のデータには「何料理か」が入っていないため、名前で見分ける)
//   ・このサイトは外国から来た人の利用が多いので、こうしたお店を、ほかの施設より優先して地図に出す
const WORLD_FOOD_WORDS = [
  "ベトナム", "フォー", "バインミー", "タイ料理", "タイ屋台", "タイ国", "ガパオ", "インド", "ネパール", "スリランカ", "パキスタン",
  "バングラ", "ビリヤニ", "カレー", "ハラル", "ハラール", "ケバブ", "トルコ", "韓国", "サムギョプサル", "ビビンバ", "中華", "台湾",
  "四川", "上海", "香港", "広東", "火鍋", "麻辣", "ミャンマー", "インドネシア", "マレーシア", "シンガポール", "フィリピン", "モンゴル",
  "イタリア", "トラットリア", "ピッツェリア", "ピザ", "フレンチ", "ビストロ", "スペイン", "パエリア", "メキシ", "タコス", "ブラジル",
  "ペルー", "ギリシャ", "レバノン", "アラビア", "ペルシャ", "アフリカ", "エチオピア", "ロシア", "ドイツ",
  "vietnam", "pho", "banh mi", "thai", "india", "nepal", "sri lanka", "pakistan", "biryani", "curry", "halal", "kebab", "turk",
  "korea", "chinese", "taiwan", "sichuan", "dim sum", "burma", "myanmar", "indonesia", "malaysia", "singapore", "filipino",
  "mongol", "italia", "trattoria", "pizzeria", "pizza", "bistro", "french", "spanish", "mexic", "taco", "brazil", "peru",
  "greek", "lebanese", "arab", "persian", "african", "ethiopia", "russian", "german",
];
const POI_CATEGORIES = [
  // 🌏 海外・エスニック料理(飲食店のうち、名前で見分けたもの)。いちばん優先して出す
  { key: "world", emoji: "🌏", color: "#c62828", class: ["restaurant", "fast_food", "bar", "beer", "pub", "food_court", "cafe"], words: WORLD_FOOD_WORDS },
  { key: "beauty", emoji: "💇", color: "#c2185b", subclass: ["hairdresser", "beauty", "massage", "nail_salon", "nails", "barber"] },
  { key: "cafe", emoji: "☕", color: "#8d5524", class: ["cafe", "ice_cream"], subclass: ["bakery", "confectionery", "pastry", "tea", "coffee"] },
  { key: "food", emoji: "🍜", color: "#e8710a", class: ["restaurant", "fast_food", "bar", "beer", "pub", "food_court"] },
  { key: "grocery", emoji: "🛒", color: "#2e7d32", class: ["grocery"], subclass: ["supermarket", "convenience", "greengrocer", "butcher", "seafood"], exclude: ["department_store"] },
  // 🏢 行政・公共施設: マークは出さず、名前だけ(noIcon)
  { key: "public", emoji: "", noIcon: true, color: "#3949ab", class: ["town_hall", "post", "police", "fire_station"], subclass: ["townhall", "post_office", "police", "fire_station", "courthouse", "community_centre"] },
];
const POI_SHOP_CLASSES = ["shop", "clothing_store", "alcohol_shop", "department_store", "mall", "grocery"];

// どのアイコンを使うか(上の POI_CATEGORIES の順に調べて、最初に当てはまったもの)
function poiCategoryExpression(field) {
  const expr = ["case"];
  POI_CATEGORIES.forEach((c) => {
    const conds = [];
    if (c.subclass) conds.push(["in", ["get", "subclass"], ["literal", c.subclass]]);
    if (c.class) conds.push(["in", ["get", "class"], ["literal", c.class]]);
    let cond = conds.length > 1 ? ["any", ...conds] : conds[0];
    // exclude: この subclass は、この種類に入れない(例: デパートは「食材・スーパー」ではなく、ふつうのお店)
    if (c.exclude) cond = ["all", cond, ["!", ["in", ["get", "subclass"], ["literal", c.exclude]]]];
    if (c.words) cond = ["all", cond, worldFoodNameCondition(c.words)];
    expr.push(cond, field === "icon" ? (c.noIcon ? "app-poi-blank" : `app-poi-${c.key}`) : c.color);
  });
  expr.push(["in", ["get", "class"], ["literal", POI_SHOP_CLASSES]], field === "icon" ? "app-poi-shop" : "#1558b0");
  expr.push(field === "icon" ? "app-poi-other" : "#5f6368");
  return expr;
}
// 名前(日本語・英語)に、どれかの言葉が入っているか(大文字・小文字は区別しない)
function worldFoodNameCondition(words) {
  const names = ["downcase", ["concat", ["coalesce", ["get", "name"], ""], " ", ["coalesce", ["get", "name:en"], ""]]];
  return ["any", ...words.map((w) => ["in", w, names])];
}
// 地図に出す順番(数が小さいほど先に場所を取る。重なったときに残る)
//   海外・エスニック料理 → ほかの飲食店 → カフェ → 食材・スーパー → そのほか。同じ種類の中では、有名な施設が先
function poiSortKeyExpression() {
  const isCat = (key) => {
    const c = POI_CATEGORIES.find((x) => x.key === key);
    const conds = [];
    if (c.subclass) conds.push(["in", ["get", "subclass"], ["literal", c.subclass]]);
    if (c.class) conds.push(["in", ["get", "class"], ["literal", c.class]]);
    let cond = conds.length > 1 ? ["any", ...conds] : conds[0];
    if (c.words) cond = ["all", cond, worldFoodNameCondition(c.words)];
    return cond;
  };
  return [
    "+",
    ["case", isCat("world"), 0, isCat("food"), 1000, isCat("cafe"), 2000, isCat("grocery"), 3000, 5000],
    ["coalesce", ["to-number", ["get", "rank"]], 100],
  ];
}
// 名前だけの施設(マーク無し)かどうか
function poiNoIconCondition() {
  const c = POI_CATEGORIES.find((x) => x.key === "public");
  return ["any", ["in", ["get", "subclass"], ["literal", c.subclass]], ["in", ["get", "class"], ["literal", c.class]]];
}
function poiIconExpression() {
  return poiCategoryExpression("icon");
}
function poiColorExpression() {
  return poiCategoryExpression("color");
}

// 周りのお店・施設のマークを、地図に登録する
//   ・アイコン付きの種類は「白い丸に、色のふち + 絵文字」。それ以外は、色つきの小さな丸
function addPoiIcons(gl) {
  const draw = (name, size, paint) => {
    if (gl.hasImage(name)) return;
    try {
      const c = document.createElement("canvas");
      c.width = size;
      c.height = size;
      const ctx = c.getContext("2d");
      paint(ctx, size);
      gl.addImage(name, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
    } catch (e) {
      // マークを描けなかったときは、文字だけで出す
    }
  };
  draw("app-poi-blank", 2, () => {}); // マークを出さない施設用(透明)
  POI_CATEGORIES.filter((cat) => !cat.noIcon).forEach((cat) =>
    draw(`app-poi-${cat.key}`, 48, (ctx, size) => {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = cat.color;
      ctx.stroke();
      ctx.font = `${Math.round(size * 0.55)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(cat.emoji, size / 2, size / 2 + 2);
    })
  );
  [
    ["app-poi-shop", "#1a73e8"],
    ["app-poi-other", "#70757a"],
  ].forEach(([name, color]) =>
    draw(name, 28, (ctx, size) => {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#ffffff";
      ctx.stroke();
    })
  );
}

// 駅のマーク(色つきの丸に、白い電車の絵)を、地図に登録する
//   ・電車の絵は、目印(js/landmarks.js)の駅と同じ、一般的な電車の形。鉄道会社のロゴではありません
function addStationIcons(gl) {
  const TRAIN = "M12 2c-4 0-8 .5-8 4v9.5C4 17.43 5.57 19 7.5 19L6 20.5v.5h2.23l2-2H14l2 2h2v-.5L16.5 19c1.93 0 3.5-1.57 3.5-3.5V6c0-3.5-3.58-4-8-4zM7.5 17c-.83 0-1.5-.67-1.5-1.5S6.67 14 7.5 14s1.5.67 1.5 1.5S8.33 17 7.5 17zm3.5-7H6V6h5v4zm2 0V6h5v4h-5zm3.5 7c-.83 0-1.5-.67-1.5-1.5s.67-1.5 1.5-1.5 1.5.67 1.5 1.5-.67 1.5-1.5 1.5z";
  const make = (name, color) => {
    if (gl.hasImage(name)) return;
    const size = 48; // 高解像度の画面でもきれいに見えるよう、2倍の大きさで描いて pixelRatio: 2 で登録する
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const ctx = c.getContext("2d");
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#ffffff";
    ctx.stroke();
    ctx.save();
    ctx.translate(size * 0.2, size * 0.2);
    ctx.scale((size * 0.6) / 24, (size * 0.6) / 24);
    ctx.fillStyle = "#ffffff";
    ctx.fill(new Path2D(TRAIN));
    ctx.restore();
    gl.addImage(name, ctx.getImageData(0, 0, size, size), { pixelRatio: 2 });
  };
  try {
    make("app-train", "#1a5fc8");
    make("app-subway", "#2f3e8f");
  } catch (e) {
    // マークを描けなかったときは、文字だけで出す
  }
}

// 全国の駅のデータ(data/stations-jp.json)。1回だけ読み込んで、一覧の地図と詳細ページの地図で使い回す
//   形: { ops: [{ ja, en }, ...](鉄道会社), st: [[緯度, 経度, 駅名, 英語名, 地下鉄なら1, 鉄道会社の番号...], ...] }
//   ・OpenStreetMap の駅(railway=station / halt)から作ったデータです(© OpenStreetMap contributors)
let appStationsPromise = null;
function loadAppStations() {
  if (!appStationsPromise) {
    appStationsPromise = fetch("data/stations-jp.json?v=20261006i")
      .then((r) => r.json())
      .then((d) => {
        window.appStationOps = d.ops; // 鉄道会社の名前(js/station-lines.js の札で使う)
        return {
          type: "FeatureCollection",
          features: d.st.map((s) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [s[1], s[0]] },
            properties: {
              name: s[2],
              en: s[3] || "",
              subway: s[4] === 1,
              ops: s.slice(5).join(","), // 鉄道会社の番号(カンマ区切り)
              rank: -s.slice(5).length, // 乗り入れる会社が多い駅ほど、先に場所を取る(重なったときに残る)
            },
          })),
        };
      });
  }
  return appStationsPromise;
}

// 駅のマークと名前を、地図に描く
//   ・駅のデータ(約400KB)は、駅名が出る少し手前まで拡大したときに、初めて読み込む(最初の表示を軽くするため)
const APP_STATIONS_LOAD_GL_ZOOM = 12; // この地図のズーム12 = 一覧の地図のズーム13(駅名は、その次の段階から出る)
function addAppStations(gl) {
  if (gl.getZoom() < APP_STATIONS_LOAD_GL_ZOOM) {
    const onZoom = () => {
      if (gl.getZoom() < APP_STATIONS_LOAD_GL_ZOOM) return;
      gl.off("zoomend", onZoom);
      addAppStations(gl);
    };
    gl.on("zoomend", onZoom);
    return;
  }
  loadAppStations()
    .then((geojson) => {
      if (gl.getSource("app-stations")) return;
      gl.addSource("app-stations", { type: "geojson", data: geojson });
      gl.addLayer({
        id: "app-stations",
        type: "symbol",
        source: "app-stations",
        minzoom: 13, // 一覧の地図のズーム14から(この地図の数字は、Leaflet より1小さい)。引いた地図では駅名を出さない
        layout: {
          "symbol-sort-key": ["get", "rank"],
          "icon-image": ["case", ["get", "subway"], "app-subway", "app-train"],
          "icon-size": ["interpolate", ["linear"], ["zoom"], 13, 0.75, 15, 0.9],
          "text-field": stationLabelField(),
          "text-font": ["migu1c-bold"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 13, 13, 15, 15],
          "text-anchor": "left",
          "text-justify": "left",
          "text-offset": [0.9, 0],
          "text-optional": false, // 駅名が出せないところは、マークも出さない
          "text-padding": 4,
        },
        paint: {
          "text-color": ["case", ["get", "subway"], "#2f3e8f", "#1a5fc8"],
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.5,
        },
      },
      // 区・市の名前(place_label_city)より下に置く = 区・市の名前を先に場所取りさせる(区・市の名前が、駅名に押されて消えないように)。
      // 町の名前(place_label_other)よりは上 = 駅名を、町の名前より優先する
      gl.getLayer("place_label_city") ? "place_label_city" : undefined);
    })
    .catch(() => {
      // 駅のデータを読み込めなかったときは、地図のデータの駅を出す(引いた地図では一部だけになる)
      try {
        gl.setFilter("poi_label", ["all", ["==", "$type", "Point"], ["has", "name"]]);
        gl.setLayoutProperty("poi_label", "visibility", "visible");
      } catch (e) {
        // 何もしない
      }
    });
}

// 周りのお店・施設(poi_label)のうち、地図に出すものの条件
//   ・バス停・駐車場・駐輪場・トイレ・出入口などは、お店ではないので出さない
//   ・hiddenAreas: この範囲の中の施設は出さない(大きな名前を出しているショッピングモールなどの敷地。js/landmarks.js から指定)
const POI_EXCLUDED_CLASSES = ["railway", "bus", "parking", "bicycle_parking", "bicycle_rental", "toilets", "entrance", "information", "aerialway"];
function poiFilter(hiddenAreas) {
  const filter = [
    "all",
    ["==", ["geometry-type"], "Point"],
    ["has", "name"],
    ["!", ["in", ["get", "class"], ["literal", POI_EXCLUDED_CLASSES]]],
  ];
  // 英語・ベトナム語の画面では、英語(またはローマ字)の名前が分からない施設は出さない
  //   (英語の名前がある / ローマ字の読みがある / 名前がもともとアルファベット(name と name:latin が同じ)のどれか)
  if (currentLang !== "ja") {
    filter.push([
      "any",
      ["has", "name:en"],
      ["has", "name:ja-Latn"],
      ["==", ["get", "name"], ["coalesce", ["get", "name:latin"], ""]],
    ]);
  }
  const polygons = (hiddenAreas || [])
    .filter((ring) => Array.isArray(ring) && ring.length >= 3)
    .map((ring) => {
      const coords = ring.map(([lat, lng]) => [lng, lat]); // 地図のデータは「経度, 緯度」の順
      const first = coords[0];
      const last = coords[coords.length - 1];
      if (first[0] !== last[0] || first[1] !== last[1]) coords.push(first); // 輪を閉じる
      return [coords];
    });
  if (polygons.length) filter.push(["!", ["within", { type: "MultiPolygon", coordinates: polygons }]]);
  return filter;
}
let poiHiddenAreas = []; // いま、施設の名前を出さないようにしている敷地(言語を切り替えたときに使う)
function setPoiHiddenAreas(gl, areas) {
  poiHiddenAreas = areas || [];
  try {
    if (gl.getLayer("poi_label")) gl.setFilter("poi_label", poiFilter(areas));
  } catch (e) {
    // うまく指定できなかったときは、ふつうの条件に戻す
    try {
      gl.setFilter("poi_label", poiFilter([]));
    } catch (e2) {
      // 何もしない
    }
  }
}

// 背景の地図の見た目を、このアプリ向けに変える(地図のデザインが変わってレイヤーが無くなっても、壊れないようにする)
function customizeBaseMap(gl) {
  const set = (fn) => {
    try {
      fn();
    } catch (e) {
      // そのレイヤーが無いときは、何もしない
    }
  };
  // ① 丁目・埋立地・島などの細かい地名を消す(町・村などの名前だけ残す)
  set(() => gl.setFilter("place_label_other", ["all", ["==", "$type", "Point"], ["in", "class", "town", "village", "suburb"]]));
  set(() => gl.setLayoutProperty("place_label_other", "text-field", localNameField()));
  // ② 区・市の名前を、大きく・太く(拡大するほど大きい)。「東京都」の文字は出さない
  set(() => gl.setFilter("place_label_city", ["all", ["==", "$type", "Point"], ["==", "class", "city"], ["!=", "name", "東京都"]]));
  set(() => gl.setLayoutProperty("place_label_city", "text-field", cityLabelField()));
  set(() => gl.setLayoutProperty("place_label_city", "text-font", ["migu1c-bold"]));
  set(() => gl.setLayoutProperty("place_label_city", "text-size", ["interpolate", ["linear"], ["zoom"], 9, 13, 11, 18, 13, 24, 15, 28]));
  set(() => gl.setPaintProperty("place_label_city", "text-color", "#4a5562"));
  set(() => gl.setPaintProperty("place_label_city", "text-halo-color", "#ffffff"));
  set(() => gl.setPaintProperty("place_label_city", "text-halo-width", 2));
  // ③ 番地と、お店・施設の名前を消す(駅の名前だけ残す)
  set(() => gl.setLayoutProperty("housenumber", "visibility", "none"));
  set(() => gl.setFilter("poi_label", ["all", ["==", "$type", "Point"], ["==", "class", "railway"]]));
  // ③' 駅: 地図のデータの駅は、引いた地図では一部しか入っていないので使わず(非表示)、
  //    全国の駅のデータ(data/stations-jp.json、約8,700駅)から、このアプリで駅のマークと名前を描く(addAppStations)
  addStationIcons(gl);
  addAppStations(gl);
  // ③'' 周りのお店・施設(飲食店・コンビニ・スーパー・病院など): 大きく拡大したとき(一覧の地図のズーム16以上)だけ出す
  //    ・地図のデータの「施設」(poi_label)を使う。駅は、上の全国の駅のデータで描くので、ここでは出さない
  //    ・種類ごとのアイコン(🌏 🍜 ☕ 🛒 💇。くわしくは POI_CATEGORIES)。それ以外は小さな丸
  addPoiIcons(gl);
  //    (バス停・駐車場・駐輪場・トイレ・出入口などは、お店ではないので出さない)
  set(() => gl.setFilter("poi_label", poiFilter([])));
  set(() => gl.setLayerZoomRange("poi_label", 15, 24)); // この地図のズーム15 = 一覧の地図のズーム16
  set(() => gl.setLayoutProperty("poi_label", "text-field", localNameField())); // 英語の画面では、英語の名前
  set(() => gl.setLayoutProperty("poi_label", "icon-image", poiIconExpression()));
  set(() => gl.setLayoutProperty("poi_label", "icon-size", 1));
  // マークの無い施設(市役所など)は、名前をその場所の真ん中に。それ以外は、マークの右に
  set(() => gl.setLayoutProperty("poi_label", "text-anchor", ["case", poiNoIconCondition(), "center", "left"]));
  set(() => gl.setLayoutProperty("poi_label", "text-justify", ["case", poiNoIconCondition(), "center", "left"]));
  set(() => gl.setLayoutProperty("poi_label", "text-offset", ["case", poiNoIconCondition(), ["literal", [0, 0]], ["literal", [0.8, 0]]]));
  set(() => gl.setLayoutProperty("poi_label", "text-size", ["interpolate", ["linear"], ["zoom"], 15, 11, 18, 13]));
  set(() => gl.setLayoutProperty("poi_label", "text-optional", false));
  set(() => gl.setLayoutProperty("poi_label", "text-padding", 4)); // 文字どうしの間を少し空けて、込み合わないようにする
  set(() => gl.setLayoutProperty("poi_label", "symbol-sort-key", poiSortKeyExpression())); // 海外・エスニック料理 → 飲食店 → … の順に、先に場所を取る
  set(() => gl.setPaintProperty("poi_label", "text-color", poiColorExpression()));
  set(() => gl.setPaintProperty("poi_label", "text-halo-color", "#ffffff"));
  set(() => gl.setPaintProperty("poi_label", "text-halo-width", 1.2));
  set(() => gl.setLayoutProperty("poi_label", "visibility", "visible"));
  // ④ 道路の名前は、少し薄く(お店のピンや目印を目立たせる)
  set(() => gl.setPaintProperty("road_major_label", "text-color", "#8a8f96"));
}

// 言語を切り替えたら、区・市の名前の書き方も変える
//   (currentLang は、このあと別の処理で書き換わるので、少し待ってから反映する)
document.getElementById("lang-select").addEventListener("change", () => {
  setTimeout(() => {
    vectorMaps.forEach((gl) => {
      try {
        gl.setLayoutProperty("place_label_city", "text-field", cityLabelField());
        gl.setLayoutProperty("place_label_other", "text-field", localNameField());
        gl.setLayoutProperty("poi_label", "text-field", localNameField());
        if (gl.getLayer("poi_label")) gl.setFilter("poi_label", poiFilter(poiHiddenAreas)); // 英語名の無い施設を出す・出さない
        if (gl.getLayer("app-stations")) gl.setLayoutProperty("app-stations", "text-field", stationLabelField());
      } catch (e) {
        // 地図の準備ができていないときは、何もしない(準備ができたときに customizeBaseMap が反映する)
      }
    });
  }, 0);
});

if (USE_GL_MAP) {
  // MapLibre の地図: 背景の地図は、地図を作ったときに読み込み始めている。読み込めたら、文字の出し方を整える
  const gl = map.gl;
  vectorMaps.push(gl);
  if (gl.isStyleLoaded()) customizeBaseMap(gl);
  else gl.once("load", () => customizeBaseMap(gl));
} else {
  createBaseLayer().addTo(map);
}

// お店のピン(しずく形。料理店 = 赤に 🍽️、食材店(type: "grocery")= 青に白い 🛒、カフェ(type: "cafe")= 茶色に白い ☕)。
// 一覧の地図と、詳細ページの地図で、同じものを使う
//   ・まとめ表示(クラスター)の丸い数字アイコンは、これとは別(.shop-cluster)で、変更していない
//   ・現在地・起点の目印(.user-location の青い点)とも、別の見た目(形)にして、見分けられるようにしている
// ※ 地図の周りの施設(🍜 ☕ などの白い丸)と見分けやすいよう、このアプリのお店は「しずく形のピン」にしている
//   ・ピンの先が、お店の場所(緯度・経度)を指す
const SHOP_PIN_STYLES = {
  restaurant: { className: "shop-marker", icon: "🍽️" },
  grocery: { className: "shop-marker shop-marker-grocery", icon: "🛒" },
  // カフェは、絵文字(☕)を白くぬると形が分かりにくいので、白いコーヒーカップの絵(SVG)にする
  cafe: {
    className: "shop-marker shop-marker-cafe",
    icon:
      '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="#fff" d="M20 3H4v10c0 2.21 1.79 4 4 4h6c2.21 0 4-1.79 4-4v-3h2c1.11 0 2-.9 2-2V5c0-1.11-.89-2-2-2zm0 5h-2V5h2v3zM4 19h16v2H4z"/></svg>',
  },
};
// トップ画像が登録されているお店だけ、ピンの上に「写真+店名」の小さな札を出す(一覧の地図。withPhoto = true)
//   ・トップ画像は、管理者が確認して選んだ投稿写真(window.shopCovers)。それ以外のお店は、今までどおりのピンだけ
function shopPhotoLabelHtml(shop) {
  const cover = window.shopCovers && window.shopCovers.get(shop.id);
  if (!cover || !cover.secure_url) return "";
  const thumb = String(cover.secure_url).replace("/image/upload/", "/image/upload/c_fill,w_132,h_132,q_auto,f_auto/");
  return `<span class="shop-photo-label"><img src="${esc(thumb)}" alt="" width="44" height="44" loading="lazy"><span>${esc(pick(shop.name))}</span></span>`;
}
// お気に入りに登録したお店のピン: 右上に小さな金色の★(ロゴの星と同じ色)を付ける
//   ・ログインしてお気に入りに登録した人だけに見える(ほかの人には、今まで通りのピン)
//   ・近くのピンが数字の丸にまとまっている間(拡大レベル12より引いて見ているとき)は、丸の中に入る
const FAV_STAR_BADGE =
  '<span class="shop-fav-star" aria-hidden="true"><svg viewBox="0 0 24 24" width="11" height="11"><path fill="#fff" d="M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z"/></svg></span>';
function createShopIcon(shop, withPhoto) {
  const style = SHOP_PIN_STYLES[shopType(shop || {})] || SHOP_PIN_STYLES.restaurant;
  const label = withPhoto ? shopPhotoLabelHtml(shop) : "";
  const fav = shop && typeof isFavorite === "function" && isFavorite(shop);
  return L.divIcon({
    className: style.className + (label ? " has-photo-label" : "") + (fav ? " is-favorite" : ""),
    html: `${label}<span class="shop-pin"><span class="shop-pin-icon">${style.icon}</span></span>${fav ? FAV_STAR_BADGE : ""}`,
    iconSize: [36, 44],
    iconAnchor: [18, 38], // ピンの先が、実際の場所に来るようにする
    popupAnchor: [0, -36], // ポップアップは、ピンの上に開く
  });
}

// 一覧の地図に出す、現在地の青い点(ホームの「近く」で使う)
function createUserDotMarker(latlng) {
  if (USE_GL_MAP) {
    const el = document.createElement("div");
    el.className = "user-location";
    el.innerHTML = '<span class="user-dot"></span>';
    return new GLMarker(latlng, { element: el, interactive: false });
  }
  return L.circleMarker(latlng, { radius: 8, color: "#ffffff", weight: 3, fillColor: "#1a73e8", fillOpacity: 1 });
}

// 詳細ページへのリンクを作るための部品(詳細ページの表示は、detail.js)
const SHOP_PARAM = "shop";

// 詳細ページのURL(相対URL。サイトを置く場所が変わっても、そのまま動く)。例: ?shop=viet-nhat
// このサイトの入口のURL(ふつうは「/」)。お問い合わせ(「/contact」)・プライバシーポリシー(「/privacy」)・運営者情報(「/about」)を開いているときも、入口の「/」を返す
//   (ほかのページへのURLは、すべてこれを元に作る。「/contact?view=map」のようにならないように)
function appBase() {
  return location.pathname.replace(/(contact|privacy|about)\/?$/i, "") || "/";
}
function shopUrl(id) {
  return `${appBase()}?${SHOP_PARAM}=${encodeURIComponent(id)}`;
}

// 利用規約・プライバシーポリシー・運営者情報、固定ページへのリンクを作るための部品(表示は、detail.js)
const PAGE_PARAM = "page";

// 固定ページのURL。例: ?page=terms
function contentPageUrl(page) {
  return `${appBase()}?${PAGE_PARAM}=${page}`;
}
function termsUrl() {
  return contentPageUrl("terms");
}
// プライバシーポリシーのURL: 「https://vietnamfoodie.compass-story.net/privacy」
//   (直接開いたとき・再読み込みしたときは、privacy.html が「/?page=privacy」に送り、js/detail.js で「/privacy」の表示に戻す)
function privacyUrl() {
  return appBase() + "privacy";
}
// 運営者情報のURL: 「https://vietnamfoodie.compass-story.net/about」(しくみは privacyUrl と同じ。about.html)
function aboutUrl() {
  return appBase() + "about";
}

// data.js の文字を、HTMLに埋め込んでも安全な形にする(< や & などを、ただの文字にする)
function esc(text) {
  return String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

// 「Cmd + クリック」など、新しいタブで開く操作か(そのときは、ブラウザの普通のリンクの動きに任せる)
function isNewTabClick(event) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

// 3. data.js のお店を1件ずつ、「ピン」と「一覧の1行」にして表示する
const listElement = document.getElementById("shop-list-items");

// 保存したお店(お気に入り): お店の名前を目印にして、アカウントごとに保存する(Firestore の savedShops/{ユーザーID})
//   ・ログインしていないときは、何も保存されていない状態。保存マークを押すと、ログインを求める
//   ・前の版で、この端末(localStorage「vietnamFoodie.favorites」)に保存していたお店は、
//     はじめてログインしたときに、そのアカウントへ移して、端末からは消す
//   ※ 目印は、今までどおり「店名」のまま(id に変えると、すでに保存したお店が分からなくなるため)
const FAVORITES_KEY = "vietnamFoodie.favorites"; // 前の版の保存場所(移すときだけ使う)
let favoritesOnly = false; // 「♥ お気に入りのみ表示」がオンか

function favoriteKey(shop) {
  return typeof shop.name === "string" ? shop.name : shop.name.ja;
}

// 前の版で、この端末に保存していたお店
function legacyLocalFavorites() {
  try {
    const list = JSON.parse(localStorage.getItem(FAVORITES_KEY) || "[]");
    return Array.isArray(list) ? list.filter((x) => typeof x === "string") : [];
  } catch (error) {
    return [];
  }
}

const favorites = new Set();
const isFavorite = (shop) => favorites.has(favoriteKey(shop));

// いま詳細ページで表示しているお店の id(一覧を表示しているときは null)。detail.js が更新する
let currentShopId = null;

// 近い場所のピンを、数字つきの丸い1つのアイコンにまとめる(Leaflet.markercluster)
//   ・丸をクリックすると、その地域が拡大されて、個別のピンが出る
//   ・お店のピンは、地図(map)ではなく、このグループ(clusterGroup)に出し入れする
const CLUSTER_OPTIONS = {
  maxClusterRadius: 60, // この距離(画面上のpx)より近いピンを、1つにまとめる
  showCoverageOnHover: false, // マウスを乗せたときの、範囲の線は出さない
  spiderfyOnMaxZoom: true, // それ以上ズームできないほど重なっているピンは、放射状に広げる
  disableClusteringAtZoom: 12, // ここまで拡大したら(最初の表示から2段階ほど)、まとめずに、すべてのピンを個別に出す(一度分かれたピンが、またまとまらないように)
  iconCreateFunction: (cluster) => {
    const count = cluster.getChildCount();
    const size = count >= 30 ? "large" : count >= 10 ? "medium" : "small";
    const px = { small: 40, medium: 48, large: 56 }[size];
    return L.divIcon({
      html: `<span>📍${count}</span>`,
      className: `shop-cluster shop-cluster-${size}`,
      iconSize: L.point(px, px),
    });
  },
};
const clusterGroup = USE_GL_MAP ? new GLClusterGroup(map, CLUSTER_OPTIONS) : L.markerClusterGroup(CLUSTER_OPTIONS);
if (!USE_GL_MAP) map.addLayer(clusterGroup);

// 選択中のお店(地図のポップアップが開いているお店)。一覧の行を強調表示する
let selectedEntry = null;
//   toTop が true(ピンを選んだとき)は、そのお店のカードが一覧の一番上に来るまでスクロールする。
//   false(詳細ページから戻ったときなど)は、画面外にあるときだけ、見える位置までスクロールする
// アクセス解析(index.html の Google アナリティクス)に、出来事を送る。アクセス解析が無いときは、何もしない
function trackEvent(name, params) {
  try {
    if (typeof window.gtag === "function") window.gtag("event", name, params || {});
  } catch (e) {
    // アクセス解析の失敗で、サイトの動きを止めない
  }
}

function setSelected(entry, toTop = false) {
  if (selectedEntry === entry) return;
  // どのお店がよく見られているか(地図のピン・一覧から選ばれたとき)
  if (entry) trackEvent("select_shop", { shop_id: entry.shop.id, shop_name: pick(entry.shop.name), shop_type: shopType(entry.shop) });
  if (selectedEntry) selectedEntry.item.classList.remove("selected"); // 前の選択を解除
  if (!entry) markPcListSelected(null, false);
  selectedEntry = entry;
  if (entry) {
    expandToEntry(entry); // 階層(アコーディオン)表示のときは、そのお店の都道府県・エリアを開く
    entry.item.classList.add("selected");
    markPcListSelected(entry, true);
    if (toTop) {
      // 一覧の中だけをスクロールする(ページ全体は動かさない)
      const panel = document.getElementById("shop-list");
      const offset = entry.item.getBoundingClientRect().top - panel.getBoundingClientRect().top;
      panel.scrollTo({ top: Math.max(0, panel.scrollTop + offset - 4), behavior: "smooth" }); // 4px: 枠と影が切れないように
    } else {
      entry.item.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }
}

// そのお店へ地図をなめらかに移動して、ポップアップを開く
//   ピンがクラスターの中にあるときは、ズームインして展開し、個別のピンを出してから開く
function showShop(entry) {
  const latlng = L.latLng(entry.shop.lat, entry.shop.lng);
  const openPopup = () => clusterGroup.zoomToShowLayer(entry.marker, () => entry.marker.openPopup());
  if (map.getZoom() >= 16 && map.getCenter().distanceTo(latlng) < 1) {
    openPopup(); // すでに、そのお店の真上にいるとき
    return;
  }
  map.once("moveend", openPopup); // 移動が終わってから開く
  map.flyTo(latlng, 16);
}

// ポップアップが、地図上部に浮かんでいる「🔍スキャンする」ボタン(と、「周辺のお店を検索中」の表示)に
// 重ならないようにする。Leaflet は、ポップアップが地図の外にはみ出しそうなとき、自動で地図を少しずらして
// 全体が見えるようにする(autoPan)。その「ここまでは、ポップアップを近づけない」という余白を、上側だけ、
// #scan-panel の実際の高さ(状態表示が出た場合の分も、少し多めに)に合わせて広げておく。
//   ・スマホ(画面が縦長で、ボタンが目立つ)・PC、どちらでも同じしくみを使う(#scan-panel の大きさは、画面幅で変わらないため)
const scanPanelEl = document.getElementById("scan-panel");
function popupAutoPanOptions() {
  const panelHeight = scanPanelEl.getBoundingClientRect().height || 40; // 測れなければ、念のため既定値を使う
  const topPadding = Math.ceil(panelHeight) + 10 /* #scan-panel の top */ + 40; // 「検索中」表示が出る分の余裕
  return {
    // ピンを選んだときは、centerOnSelectedShop で「ピン + ポップアップ」を地図の真ん中に動かすので、
    // Leaflet の自動の移動(autoPan)は使わない(2回動いて、ガタつかないように)
    autoPan: false,
    autoPanPaddingTopLeft: L.point(24, topPadding),
    autoPanPaddingBottomRight: L.point(24, 24),
  };
}
const POPUP_OPTIONS = popupAutoPanOptions();

// ピン(お店)を選んだら、地図を動かして、そのお店を画面の真ん中に持ってくる(PC・スマホ共通)
//   ・ピンとポップアップをひとまとまりにして、地図の見えている部分(上の「🔍スキャンする」ボタンの下)の真ん中に置く
//   ・ポップアップが大きくて入りきらないときは、ポップアップの上が切れないように、上をそろえる
function centerOnSelectedShop(marker, popup) {
  const box = popup && popup.getElement();
  if (!box) return;
  const size = map.getSize();
  const topSpace = POPUP_OPTIONS.autoPanPaddingTopLeft.y; // 上のボタンの分
  const markerPt = map.latLngToContainerPoint(marker.getLatLng());
  const pinHeight = 40;
  const popupHeight = box.offsetHeight;
  const groupTop = markerPt.y - pinHeight - popupHeight; // ポップアップの上
  const groupCenter = markerPt.y - (pinHeight + popupHeight) / 2;
  const viewCenter = topSpace + (size.y - topSpace) / 2; // 見えている部分の真ん中
  let dy = groupCenter - viewCenter;
  if (groupTop - dy < topSpace + 8) dy = groupTop - (topSpace + 8); // 入りきらないときは、上をそろえる
  const dx = markerPt.x - size.x / 2;
  if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return; // すでに真ん中
  map.panBy([dx, dy], { animate: true, duration: 0.4 });
}

// 緯度・経度がまったく同じお店(同じビルに2軒ある、など)は、ピンが完全に重なって、どれだけ拡大しても分かれない。
// そこで、2軒目以降のピンだけ、地図の上で少し(十数メートル)ずらして立てる。
//   ・ずらすのは、地図のピンの位置だけ。お店のデータ(shop.lat / shop.lng)は変えないので、ルート・距離は、元の位置で計算される
const samePlaceCount = {}; // 「緯度,経度」ごとに、これまでに何軒あったか
function markerLatLng(shop) {
  const key = `${shop.lat},${shop.lng}`;
  const n = samePlaceCount[key] || 0; // この場所の、何軒目か(0 = 1軒目)
  samePlaceCount[key] = n + 1;
  if (n === 0) return [shop.lat, shop.lng];
  const angle = (n - 1) * (Math.PI / 2); // 2軒目は東、3軒目は北…と、90度ずつ向きを変える
  const meters = 15;
  const dLat = (meters / 111320) * Math.sin(angle);
  const dLng = (meters / (111320 * Math.cos((shop.lat * Math.PI) / 180))) * Math.cos(angle);
  return [shop.lat + dLat, shop.lng + dLng];
}

// ピンと一覧の行を、お店ごとにしまっておく(言語を切り替えたときに文字を差し替えるため)
const entries = restaurants.map((shop) => {
  // 地図に出すピン(ポップアップの中身は、あとで showTexts が入れる)
  const marker = (USE_GL_MAP
    ? new GLMarker(markerLatLng(shop), { icon: createShopIcon(shop, true) })
    : L.marker(markerLatLng(shop), { icon: createShopIcon(shop, true) })
  ).bindPopup("", POPUP_OPTIONS);

  // 一覧に1行追加する(中身は、あとで showTexts が入れる)
  //   shop-item: 店舗カードの目印(都道府県・エリアの見出しの <li> と、見た目のCSSを分けるため)
  const item = document.createElement("li");
  item.className = "shop-item";

  // visible: 絞り込みの条件に合って、いま表示されているか
  const entry = { shop, marker, item, visible: true };

  // 一覧のカードをクリックしたら、そのお店の詳細ページを開く(URLが「?shop=店舗ID」に変わる)
  //   ・♡(お気に入り)・📍(地図で見る)・ルートを見る は、それぞれ別の動きなので、ここでは何もしない
  //   ・「Cmd + クリック」など、新しいタブで開く操作は、店名のリンクの普通の動きに任せる
  item.addEventListener("click", (event) => {
    if (event.target.closest(".fav-btn, .map-btn, .route-link")) return;
    if (event.target.closest("a.shop-link") && isNewTabClick(event)) return;
    event.preventDefault();
    openShop(entry);
  });

  // ポップアップが開いたお店(ピンをクリックした場合も含む)を「選択中」にする。閉じたら解除する
  //   ポップアップが開いている間だけ、一覧に has-selection を付けて、選択中でないカードを薄くする(CSS)
  marker.on("popupopen", (event) => {
    // スマホの地図で、下にお店のカードが出ているとき(js/map-cards.js)は、吹き出しの代わりに、そのお店のカードへ移る
    if (typeof window.mapCardsHandlePin === "function" && window.mapCardsHandlePin(entry)) {
      marker.closePopup();
      return;
    }
    // 選んだお店を、地図の真ん中に動かす(ポップアップの大きさが決まってから)
    requestAnimationFrame(() => centerOnSelectedShop(marker, event.popup));
    if (typeof recordRecentShop === "function") recordRecentShop(shop.id); // ホームの「あなたへのおすすめ」のため(このブラウザの中だけ)
    listElement.classList.add("has-selection"); // 先に付ける(末尾に余白が入り、最後のお店も一番上まで動かせる)
    setSelected(entry, true);
    renderFavorites(); // 開いたポップアップの ♡ / ♥ を、いまの登録状態に合わせる
    loadPopupTipsCount(entry); // ポップアップの「💡 Tips ○件」を、最新の件数にする
    loadPopupReviewCount(entry); // ポップアップの「⭐ レビュー ○件」を、最新の件数にする
    const box = event.popup.getElement();
    if (box && !box.dataset.favBound) {
      box.dataset.favBound = "1";
      box.addEventListener("click", (e) => {
        if (e.target.closest(".fav-btn")) toggleFavorite(entry);
        // 「詳細を見る」: 詳細ページを開く(Cmd + クリックなら、新しいタブで開く)
        if (e.target.closest("a.detail-link") && !isNewTabClick(e)) {
          e.preventDefault();
          openShop(entry);
        }
      });
    }
  });
  marker.on("popupclose", () => {
    if (selectedEntry === entry) setSelected(null);
    listElement.classList.remove("has-selection"); // 別のピンに移るときは、すぐあとの popupopen で付け直される
  });

  listElement.appendChild(item);
  return entry;
});

// 一覧の並び順(通常は data.js に書いた順。現在地周辺モードでは、近い順に入れ替える)
//   entries 自体の順は変えず、表示の順だけを、ここで持つ
let listOrder = entries.slice();

// 一覧のカードの ♡ のクリック(カードは作り直されるので、外側の一覧で受ける)
listElement.addEventListener("click", (event) => {
  const btn = event.target.closest(".fav-btn");
  if (btn) toggleFavorite(entries[Number(btn.dataset.idx)]);
  // 📍: 今までどおり、地図をそのお店へ移動して、ポップアップを開く(一覧と地図の連動)
  const mapBtn = event.target.closest(".map-btn");
  if (mapBtn) showShop(entries[Number(mapBtn.dataset.idx)]);
});

// 一覧のカードの「📍(地図で見る)」ボタンのHTML
function mapButtonHtml(idx) {
  const label = ui[currentLang].mapBtn;
  return `<button type="button" class="map-btn" data-idx="${idx}" aria-label="${esc(label)}" title="${esc(label)}">📍</button>`;
}

// 保存(ブックマーク)のアイコン: 枠だけ(+)= まだ保存していない / 塗りつぶし(✓)= 保存済み
//   店舗ページ(js/detail.js)・地図の一覧・ホームのカードで、同じ形を使う
const SAVE_ICON_OFF =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 3h12v18l-6-4.5L6 21z"></path><path d="M12 7.5v5M9.5 10h5"></path></svg>';
const SAVE_ICON_ON =
  '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M6 3h12v18l-6-4.5L6 21z"></path><path d="M9.3 10.2l1.9 1.9 3.5-3.7" fill="none" stroke="#ffffff"></path></svg>';

// 保存ボタンの HTML(idx は entries の番号。地図の一覧のカード・地図のポップアップで使う)
function favButtonHtml(entry, idx) {
  const on = isFavorite(entry.shop);
  const t = ui[currentLang];
  return (
    `<button type="button" class="fav-btn${on ? " active" : ""}" data-idx="${idx}" ` +
    `aria-pressed="${on}" aria-label="${on ? t.favRemove : t.favAdd}" title="${on ? t.favRemove : t.favAdd}">` +
    `${on ? SAVE_ICON_ON : SAVE_ICON_OFF}</button>`
  );
}

// ホームのカード(あなたへのおすすめ・トラベル・リスト・特集のお店の一覧)の、写真の右上の保存ボタン
//   カード(リンク)の中にボタンを入れられないので、カードの外(li の中)に置いて、写真の上に重ねる
function cardSaveButtonHtml(shop) {
  const on = isFavorite(shop);
  const t = ui[currentLang];
  return (
    `<button type="button" class="card-save${on ? " is-on" : ""}" data-card-save="${esc(shop.id)}" ` +
    `aria-pressed="${on}" aria-label="${esc(on ? t.favRemove : t.favAdd)}" title="${esc(on ? t.favRemove : t.favAdd)}">` +
    `${on ? SAVE_ICON_ON : SAVE_ICON_OFF}</button>`
  );
}
document.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-card-save]");
  if (!btn) return;
  event.preventDefault();
  event.stopPropagation();
  const entry = entries.find((e) => e.shop.id === btn.dataset.cardSave);
  if (entry) toggleFavorite(entry);
});

// 画面にあるすべての ♡ / ♥(一覧のカード・開いているポップアップ)と、「お気に入りのみ表示」ボタンを、いまの状態に合わせる
// 地図のピンを、いまのお気に入りの状態に合わせる(★が変わったお店のピンだけ、作り直す)
function updateFavoritePins() {
  entries.forEach((entry) => {
    const fav = isFavorite(entry.shop);
    if (Boolean(entry.favPin) === fav) return;
    entry.favPin = fav;
    if (entry.marker && typeof entry.marker.setIcon === "function") entry.marker.setIcon(createShopIcon(entry.shop, true));
  });
}
function renderFavorites() {
  updateFavoritePins();
  const t = ui[currentLang];
  document.querySelectorAll(".fav-btn").forEach((btn) => {
    const on = isFavorite(entries[Number(btn.dataset.idx)].shop);
    btn.classList.toggle("active", on);
    btn.innerHTML = on ? SAVE_ICON_ON : SAVE_ICON_OFF;
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? t.favRemove : t.favAdd);
    btn.title = on ? t.favRemove : t.favAdd;
  });
  // ホームのカードの保存ボタンも、いまの状態に合わせる
  document.querySelectorAll("[data-card-save]").forEach((btn) => {
    const entry = entries.find((e) => e.shop.id === btn.dataset.cardSave);
    if (!entry) return;
    const on = isFavorite(entry.shop);
    btn.classList.toggle("is-on", on);
    btn.innerHTML = on ? SAVE_ICON_ON : SAVE_ICON_OFF;
    btn.setAttribute("aria-pressed", String(on));
    btn.setAttribute("aria-label", on ? t.favRemove : t.favAdd);
    btn.title = on ? t.favRemove : t.favAdd;
  });
  const only = document.getElementById("fav-only");
  only.textContent = t.favOnly;
  only.classList.toggle("active", favoritesOnly);
  only.setAttribute("aria-pressed", String(favoritesOnly));
}

// お気に入りの登録/解除。ログインしていないときは、ログインを求めて false を返す
//   (ログインできたら、押したお店を保存する)
function toggleFavorite(entry) {
  const key = favoriteKey(entry.shop);
  if (!authUser || favoritesReadyUid !== authUser.uid) {
    if (!authUser) {
      pendingFavoriteKey = key;
      if (typeof openAuthModal === "function") openAuthModal();
    }
    return false;
  }
  const added = !favorites.has(key);
  if (added) favorites.add(key);
  else favorites.delete(key);
  persistFavorites();
  showSaveToast(added);
  renderFavorites();
  // 「お気に入りのみ表示」中に解除したお店は、地図とリストから外す(地図は動かさない)
  if (favoritesOnly) applyFilters(false, true);
  return true;
}

// 保存した・外したときに、画面の上に緑の小さなお知らせを出す(約2秒で消える。続けて押したときは、出し直す)
const SAVE_TOAST_TEXT = {
  ja: { add: "保存しました", remove: "保存を外しました" },
  en: { add: "Saved", remove: "Removed from saved" },
  vi: { add: "Đã lưu", remove: "Đã bỏ lưu" },
};
let saveToastTimer = null;
function showSaveToast(added) {
  const x = SAVE_TOAST_TEXT[currentLang] || SAVE_TOAST_TEXT.ja;
  let el = document.getElementById("save-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "save-toast";
    el.className = "save-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.innerHTML =
    `<svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#ffffff"/>` +
    `<path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#2e7d32" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>` +
    `<span>${esc(added ? x.add : x.remove)}</span>`;
  el.classList.remove("is-show");
  void el.offsetWidth; // アニメーションを、はじめからやり直す
  el.classList.add("is-show");
  clearTimeout(saveToastTimer);
  saveToastTimer = setTimeout(() => el.classList.remove("is-show"), 2000);
}

let favoritesReadyUid = null; // 保存したお店を読み込み済みのアカウント
let pendingFavoriteKey = null; // ログインする前に、保存マークを押したお店
let favoritesSaveTimer = null;
// アカウントに書き込む(続けて押したときは、まとめて1回)
function persistFavorites(onDone) {
  if (!authUser || favoritesReadyUid !== authUser.uid) return;
  clearTimeout(favoritesSaveTimer);
  favoritesSaveTimer = setTimeout(() => {
    getProfileApi()
      .then((api) => api.saveSavedShops([...favorites]))
      .then(() => onDone && onDone())
      .catch((error) => console.warn("保存したお店の書き込みに失敗:", error));
  }, 400);
}
// 保存マークなど、画面の表示を、いまの保存の状態に合わせる
function refreshFavoriteViews() {
  renderFavorites();
  if (favoritesOnly) applyFilters(false, true);
  if (document.body.classList.contains("view-home") && typeof renderHomeMode === "function") renderHomeMode();
  if (typeof refreshDetailBookmark === "function") refreshDetailBookmark();
}
// ログイン・ログアウトしたら、そのアカウントの保存したお店を読み込む
function syncFavoritesWithAccount() {
  const user = authUser;
  favorites.clear();
  favoritesReadyUid = null;
  if (!user) {
    refreshFavoriteViews();
    return;
  }
  const uid = user.uid;
  getProfileApi()
    .then((api) => api.fetchSavedShops())
    .then((list) => {
      if (!authUser || authUser.uid !== uid) return;
      const saved = Array.isArray(list) ? list : [];
      const merged = new Set(saved);
      const legacy = legacyLocalFavorites();
      legacy.forEach((k) => merged.add(k));
      if (pendingFavoriteKey) merged.add(pendingFavoriteKey);
      pendingFavoriteKey = null;
      merged.forEach((k) => favorites.add(k));
      favoritesReadyUid = uid;
      if (merged.size !== saved.length) {
        // 端末に残っていたお店(前の版)を、アカウントに移せたら、端末からは消す
        persistFavorites(() => {
          try {
            localStorage.removeItem(FAVORITES_KEY);
          } catch (e) {
            // 消せなくても、次にログインしたときに、もう一度まとめるだけ
          }
        });
      }
      refreshFavoriteViews();
    })
    .catch((error) => console.warn("保存したお店の読み込みに失敗:", error));
}
window.addEventListener("auth-changed", syncFavoritesWithAccount);
clusterGroup.addLayers(entries.map((entry) => entry.marker));

// 店舗の画像
//   ・data.js の image に書かれた画像を使う。空・省略・使えない書き方のときは、デフォルト画像(イラスト)を使う
//   ・画像は、自分のフォルダ(images/...)か、https:// で始まるURLだけを使う(javascript: などは使わない)
//   ・外部のサイトから、画像を自動で集める処理は、このアプリにはありません
const DEFAULT_IMAGE = "images/default-shop.svg?v=2"; // 一覧のカード用(正方形)
const DEFAULT_HERO_IMAGE = "images/default-hero.svg?v=2"; // 詳細ページ用(横長)

// お店の画像:
//   1. 管理者が確認して選んだ、投稿写真(トップ画像。index.html の fetchCovers → window.shopCovers)
//      値段・人物・個人情報が写った写真は、選ばない。投稿写真が自動でトップになることは無い
//   2. data.js の image
//   3. デフォルト画像
//   size: "card"(一覧のカード)/ "hero"(お店のページの大きな画像)
function getShopImage(shop, size = "card") {
  const cover = window.shopCovers && window.shopCovers.get(shop.id);
  if (cover && cover.secure_url) {
    const t = size === "hero" ? "c_fill,w_1200,h_675,q_auto,f_auto" : "c_fill,w_480,h_336,q_auto,f_auto";
    return { src: String(cover.secure_url).replace("/image/upload/", `/image/upload/${t}/`), isDefault: false, cover };
  }
  const value = typeof shop.image === "string" ? shop.image.trim() : "";
  const safe = /^https?:\/\//i.test(value) || (value !== "" && !value.includes(":") && !value.startsWith("//"));
  return safe ? { src: value, isDefault: false } : { src: DEFAULT_IMAGE, isDefault: true };
}

// 画像が読み込めなかったとき(ファイル名の間違いなど)は、デフォルト画像に切り替える(1回だけ)
//   ※ 画像の読み込みエラーは、上に伝わらないので、一覧全体で受け取る(第3引数 true)
listElement.addEventListener(
  "error",
  (event) => {
    const img = event.target;
    if (!img.classList || !img.classList.contains("shop-thumb") || img.dataset.fallback === "1") return;
    img.dataset.fallback = "1";
    img.src = DEFAULT_IMAGE;
    img.alt = ui[currentLang].noPhoto;
    const credit = img.parentElement.querySelector(".thumb-credit");
    if (credit) credit.remove(); // 表示できていない画像のクレジットは、出さない
  },
  true
);

// Google マップのURLを返す
//   - data.js に googleMapsUrl が書かれていれば、それを使う
//   - 無ければ、店名と住所で Google マップを検索するURLを作る
function getGoogleMapsUrl(shop) {
  if (shop.googleMapsUrl && /^https?:\/\//.test(shop.googleMapsUrl)) {
    return shop.googleMapsUrl;
  }
  // 検索には、日本語の住所がいちばん正確なので、言語に関係なく日本語を使う
  const jaAddress = typeof shop.address === "string" ? shop.address : shop.address.ja;
  const query = `${pick(shop.name)} ${jaAddress}`;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(query);
}

// 4. スキャン: いまの地図の表示範囲(四隅の緯度経度)に映っているお店だけに絞り込む
//   ・位置情報(現在地)は使わない。ボタンを押した瞬間の、地図の表示範囲(map.getBounds())だけで判定する
//   ・都道府県 → エリア → 店舗の階層表示は維持したまま、各階層を、範囲内のお店だけに絞り込む
//     (絞り込みのやり方は、料理カテゴリーの絞り込みと同じ考え方。matchesFilter に含めている)
//   ・「× 条件をリセット」で、この絞り込みも解除される(resetFilters を参照)
let nearbyOrigin = null; // 店舗詳細ページの「現在地からの距離」が使う起点(このファイルでは、もう設定しない。常に null)

// 位置情報の取得(店舗詳細ページの「現在地からの距離」が使う設定)
//   enableHighAccuracy を true(GPS優先)にすると、GPS の無いパソコンでは時間切れになりやすい。
//   お店探しには、Wi-Fi・携帯電波による位置(数十〜数百m の誤差)で十分なので false にしている。
//   maximumAge: 0 は「ブラウザが覚えている古い位置を使わず、毎回、新しく取得する」という意味
//   (位置情報を、使い回さない・残さないための設定)。
const GEO_OPTIONS = { enableHighAccuracy: false, timeout: 20000, maximumAge: 0 };
function requestCurrentPosition(onSuccess, onError) {
  navigator.geolocation.getCurrentPosition(onSuccess, onError, GEO_OPTIONS);
}

const scanButton = document.getElementById("scan-button");
const scanStatus = document.getElementById("scan-status");
const SCAN_STATUS_MS = 700; // 一瞬で終わる処理でも、「検索中」だと伝わるように、この長さは表示しておく
let scanStatusTimer = null;
let scanBounds = null; // スキャンした時点の、地図の表示範囲(L.LatLngBounds)。null なら、スキャンによる絞り込みはしていない

// 2点間の直線距離(km)を返す(ハーサイン公式。地球は半径 6371km の球として計算)
function distanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// 距離を「0.5km」の形にする(10km以上は小数なし、0.1km未満は「<0.1km」)
function formatDistance(km) {
  if (km < 0.1) return "&lt;0.1km";
  if (km < 10) return km.toFixed(1) + "km";
  return Math.round(km) + "km";
}

// レビューの件数を返す(お店の id を渡す)。店舗詳細ページの件数エリアと、地図のポップアップの、両方で使う
//   Firestore(index.html の window.reviewsApi)から、件数だけを軽く数える(レビュー本文は読み込まない)
//   window.reviewsApi が、まだ読み込まれていない(detail.js より前に、この関数が呼ばれた)ときは、少し待つ
async function fetchReviewCount(shopId) {
  const api = await new Promise((resolve, reject) => {
    if (window.reviewsApi) return resolve(window.reviewsApi);
    if (window.reviewsApiFailed) return reject(new Error("reviews api failed"));
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("reviews-api-ready", onReady);
      window.removeEventListener("reviews-api-failed", onFailed);
    };
    const onReady = () => {
      cleanup();
      resolve(window.reviewsApi);
    };
    const onFailed = () => {
      cleanup();
      reject(new Error("reviews api failed"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("reviews api timeout"));
    }, 8000);
    window.addEventListener("reviews-api-ready", onReady);
    window.addEventListener("reviews-api-failed", onFailed);
  });
  return api.fetchCount(shopId);
}

// 地図のポップアップの「⭐ レビュー ○件」: ポップアップが開くたびに、件数を取得して、開いているポップアップに反映する
//   entry.reviewCount: undefined = まだ取得していない(「…」) / null = 取得できなかった(「–」) / 数 = 件数
function reviewCountText(entry) {
  if (entry.reviewCount === undefined) return "…";
  if (entry.reviewCount === null) return "–";
  return ui[currentLang].statCount(entry.reviewCount);
}

function updatePopupReviewCount(entry) {
  const popup = entry.marker.getPopup();
  const box = popup && popup.isOpen() ? popup.getElement() : null;
  const target = box && box.querySelector(".popup-reviews strong");
  if (target) target.textContent = reviewCountText(entry);
}

// 地図のポップアップの「💡 Tips ○件」: 店舗詳細ページの件数エリアと、同じ仕組み(detail.js の
//   getTipsApi・cleanTipCounts)を再利用して、各Tipsの人数を合計する。detail.js より先に読み込まれるため、
//   関数が無ければ(読み込み順が変わった、など)、件数を取れなかった扱いにする
//   entry.tipsCount: undefined = まだ取得していない(「…」) / null = 取得できなかった(「–」) / 数 = 件数
function tipsCountText(entry) {
  if (entry.tipsCount === undefined) return "…";
  if (entry.tipsCount === null) return "–";
  return ui[currentLang].statCount(entry.tipsCount);
}

function updatePopupTipsCount(entry) {
  const popup = entry.marker.getPopup();
  const box = popup && popup.isOpen() ? popup.getElement() : null;
  const target = box && box.querySelector(".popup-tips strong");
  if (target) target.textContent = tipsCountText(entry);
}

function loadPopupTipsCount(entry) {
  if (typeof getTipsApi !== "function" || typeof cleanTipCounts !== "function") {
    entry.tipsCount = null;
    updatePopupTipsCount(entry);
    return;
  }
  getTipsApi()
    .then((api) => api.fetchCounts(entry.shop.id))
    .then((data) => {
      const counts = cleanTipCounts(data);
      entry.tipsCount = Object.values(counts).reduce((sum, n) => sum + n, 0);
    })
    .catch((error) => {
      console.warn("Tips件数の取得に失敗:", error);
      entry.tipsCount = null;
    })
    .then(() => {
      updatePopupTipsCount(entry);
      updateScanOverlayCard(entry, "tips"); // スキャン結果オーバーレイのカードにも、同じ件数を反映する(開いていなければ何もしない)
    });
}

function loadPopupReviewCount(entry) {
  fetchReviewCount(entry.shop.id)
    .then((count) => {
      entry.reviewCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    })
    .catch((error) => {
      console.warn("レビュー件数の取得に失敗:", error);
      entry.reviewCount = null;
    })
    .then(() => {
      updatePopupReviewCount(entry);
      updateScanOverlayCard(entry, "reviews"); // スキャン結果オーバーレイのカードにも、同じ件数を反映する(開いていなければ何もしない)
    });
}

// お店が、スキャンした範囲の中にあるか(スキャンしていなければ、いつも true)
function matchesScan(shop) {
  return !scanBounds || scanBounds.contains([shop.lat, shop.lng]);
}

// 「🔍スキャンする」を押したときの処理
//   ・押した、その瞬間の地図の表示範囲(map.getBounds())を覚える(位置情報は使わない)
//   ・一瞬で終わる処理だが、「検索中」だと伝わるように、SCAN_STATUS_MS の間は、状態表示を出しておく
//   ・連続で押せないよう、その間はボタンを押せなくする
function runScan() {
  const bounds = map.getBounds(); // いま押した瞬間の範囲を、先に覚えておく
  scanButton.disabled = true;
  scanStatus.hidden = false;
  clearTimeout(scanStatusTimer);
  scanStatusTimer = setTimeout(() => {
    scanBounds = bounds;
    expandScannedGroups(); // 該当する都道府県・エリアを、タップしなくても見える状態にする(スキャンのときだけ。階層表示に戻したときのため)
    applyFilters(); // これが、entry.visible を更新する(一覧オーバーレイは、この結果を使う)
    openScanOverlay("scan"); // 結果を、フルスクリーンに近い一覧オーバーレイで見せる(すでに開いていれば、中身だけ作り直す)。PC・スマホ、どちらでも開く
    scanStatus.hidden = true;
    scanButton.disabled = false;
  }, SCAN_STATUS_MS);
}

function renderScanTexts() {
  const t = ui[currentLang];
  scanButton.textContent = t.scanButton;
  scanStatus.textContent = t.scanStatus;
}

scanButton.addEventListener("click", runScan);

// ---------------------------------------------------------------------
// スキャン結果の一覧オーバーレイ(都道府県・エリアの階層を使わない、フラットな一覧。#content いっぱいに重ねて出す)
// ---------------------------------------------------------------------
//   ・カードの並びは、いま表示条件に合っている(entry.visible な)お店を、listOrder の順のまま使う
//   ・一覧の下には、いま使っている本物の地図(#map-wrap)を、そのまま移動させて置く(コピーではない)。
//     閉じるときは、#content の元の場所(#shop-list の次)へ戻す
//   ・写真(投稿された写真の1枚目)・Tips件数・レビュー件数は、カードを出したあとに読み込んで、あとから差し込む
//     (地図のポップアップの「💡 Tips」「⭐ レビュー」と、同じ考え方)
//   ・スキャンだけでなく、スマホ(幅の狭い画面)での検索・お気に入り・料理の絞り込み、「リストで見る」ボタンでも、
//     この同じオーバーレイを開く(syncMobileListOverlay を参照)。見出しの文字だけ、開いた理由(scanOverlayReason)で変える
const contentEl = document.getElementById("content");
const mapWrapEl = document.getElementById("map-wrap");
const scanOverlay = document.getElementById("scan-overlay");
const scanOverlayBackBtn = document.getElementById("scan-overlay-back");
const scanOverlayTitleEl = document.getElementById("scan-overlay-title");
const scanOverlayScrollEl = document.getElementById("scan-overlay-scroll");
const scanOverlayList = document.getElementById("scan-overlay-list");
const scanOverlayMapSlot = document.getElementById("scan-overlay-map-slot");
const listOverlayPanel = document.getElementById("list-overlay-panel");
const listOverlayButton = document.getElementById("list-overlay-button");
let scanOverlayOpen = false;
let scanOverlayReason = "scan"; // "scan"(🔍スキャンする) / "list"(検索・絞り込み・「リストで見る」ボタン)

function renderScanOverlayTexts() {
  const t = ui[currentLang];
  scanOverlayBackBtn.textContent = t.scanOverlayBack;
  scanOverlayTitleEl.textContent = scanOverlayReason === "scan" ? t.scanOverlayTitle : resultHeadingText();
  listOverlayButton.textContent = t.listOverlayButton(entries.filter((entry) => entry.visible).length);
}

// カードの画像を設定する: 一覧のカードと同じ画像(管理者が選んだトップ画像 → いつもの画像)
//   投稿された写真を、確認なしで自動的にカードに出すことはしない(値段・人物などが写っていることがあるため)
function setScanOverlayImage(img, entry) {
  if (!img) return;
  const name = pick(entry.shop.name);
  const image = getShopImage(entry.shop);
  img.src = image.src;
  img.alt = image.isDefault ? ui[currentLang].noPhoto : name;
}

// 投稿された写真を、あとから読み込む(detail.js の getPhotosApi。読み込まれていなければ、いつもの画像のままにする)
//   entry.scanPhotoUrl: undefined = まだ取得していない / null = 写真が無い(か、取得できなかった) / 文字列 = 写真のURL
function loadScanOverlayPhoto(entry) {
  // 投稿写真の1枚目を自動で出すのは、やめた(トップ画像は、管理者が確認して選ぶ。getShopImage)
  return;
  // eslint-disable-next-line no-unreachable
  if (entry.scanPhotoUrl !== undefined || typeof getPhotosApi !== "function") return;
  entry.scanPhotoUrl = null; // 取得中も「まだ無い」扱いにして、二重に取得しないようにする
  getPhotosApi()
    .then((api) => api.fetchPhotos(entry.shop.id))
    .then((photos) => {
      const first = Array.isArray(photos) ? photos.find((p) => p && !p.hidden && p.secure_url) : null;
      entry.scanPhotoUrl = first ? first.secure_url : null;
    })
    .catch((error) => {
      console.warn("お店の写真の取得に失敗:", error);
      entry.scanPhotoUrl = null;
    })
    .then(() => updateScanOverlayCard(entry, "photo"));
}

// カード1件(その中の、いま分かっている情報)の見た目を作る。写真・件数は、あとから差し込むので、ここでは空のまま
function scanOverlayCardHtml(entry) {
  const t = ui[currentLang];
  const idx = entries.indexOf(entry);
  const shop = entry.shop;
  const name = pick(shop.name);
  const areaText = pick(shop.area);
  return (
    `<li class="scan-overlay-item" data-idx="${idx}">` +
    `<div class="scan-overlay-card">` +
    `<div class="scan-overlay-thumb-wrap"><img class="scan-overlay-thumb" width="72" height="72" loading="lazy" alt=""></div>` +
    `<div class="scan-overlay-body">` +
    `<div class="scan-overlay-name">${esc(name)}</div>` +
    (areaText ? `<div class="scan-overlay-line">📍 ${esc(areaText)}</div>` : "") +
    `<div class="scan-overlay-line scan-overlay-meta">` +
    `<span class="scan-overlay-tips">💡 ${esc(t.statTips)} <strong>${esc(tipsCountText(entry))}</strong></span>` +
    `<span class="scan-overlay-reviews">⭐ ${esc(t.reviewsTitle)} <strong>${esc(reviewCountText(entry))}</strong></span>` +
    `</div></div></div>` +
    // 保存ボタン(写真の左上に重ねる。押してもお店のページには移らない)
    cardSaveButtonHtml(shop) +
    `</li>`
  );
}

// カード1件の、写真・Tips件数・レビュー件数の表示だけを更新する(あとから読み込んだ結果を差し込む)
//   ・オーバーレイが閉じている、または、そのカードがいま出ていなければ、何もしない
function updateScanOverlayCard(entry, kind) {
  if (!scanOverlayOpen) return;
  const idx = entries.indexOf(entry);
  const li = scanOverlayList.querySelector(`.scan-overlay-item[data-idx="${idx}"]`);
  if (!li) return;
  if (kind === "photo") setScanOverlayImage(li.querySelector(".scan-overlay-thumb"), entry);
  else if (kind === "tips") li.querySelector(".scan-overlay-tips strong").textContent = tipsCountText(entry);
  else if (kind === "reviews") li.querySelector(".scan-overlay-reviews strong").textContent = reviewCountText(entry);
  if (kind === "tips" || kind === "reviews") resortScanOverlay();
}

// 一覧の並び順: Tips とレビューの合計が多いお店を上に(同じ件数なら、これまでの順のまま)
//   ・件数は、あとから1件ずつ読み込まれるので、届くたびに並べ直す(resortScanOverlay)
function activityScore(entry) {
  return (Number(entry.tipsCount) || 0) + (Number(entry.reviewCount) || 0);
}
function sortByActivity(list) {
  return list
    .map((entry, i) => ({ entry, i }))
    .sort((a, b) => activityScore(b.entry) - activityScore(a.entry) || a.i - b.i)
    .map((x) => x.entry);
}
// 件数が届いたら、いま出ているカードを並べ直す(カードは作り直さず、順番だけ入れ替える)
let scanResortTimer = null;
function resortScanOverlay() {
  clearTimeout(scanResortTimer);
  scanResortTimer = setTimeout(() => {
    if (!scanOverlayOpen) return;
    const items = [...scanOverlayList.querySelectorAll(".scan-overlay-item[data-idx]")];
    if (items.length < 2) return;
    const base = new Map(listOrder.map((e, i) => [e, i]));
    const sorted = items
      .map((li) => ({ li, e: entries[Number(li.dataset.idx)] }))
      .sort((a, b) => activityScore(b.e) - activityScore(a.e) || base.get(a.e) - base.get(b.e));
    if (sorted.every((x, i) => x.li === items[i])) return; // 順番が変わらなければ、何もしない
    sorted.forEach((x) => scanOverlayList.appendChild(x.li));
  }, 150);
}

// いまの表示条件(entry.visible)に合わせて、一覧オーバーレイの中身(カード一覧)を作り直す
function renderScanOverlay() {
  const t = ui[currentLang];
  renderScanOverlayTexts();
  let shown = sortByActivity(listOrder.filter((entry) => entry.visible));
  // PC の左の一覧: 地図にいま映っている範囲のお店だけを出す(地図を動かすと、一覧も変わる)
  let pcHead = "";
  if (isPcSideList()) {
    const bounds = map.getContainer().offsetWidth > 0 ? map.getBounds() : null;
    if (bounds) shown = shown.filter((entry) => bounds.contains([entry.shop.lat, entry.shop.lng]));
    const x = PC_LIST_TEXT[currentLang] || PC_LIST_TEXT.ja;
    pcHead = `<li class="pc-list-head" aria-live="polite">${x.head(shown.length)}</li>`;
  }
  scanOverlayList.innerHTML =
    pcHead +
    (shown.length
      ? shown.map((entry) => scanOverlayCardHtml(entry)).join("")
      : `<li class="scan-overlay-empty">${esc(scanOverlayEmptyText(t))}</li>`);
  if (selectedEntry) markPcListSelected(selectedEntry, false);
  shown.forEach((entry) => {
    updateScanOverlayCard(entry, "photo"); // まずは、いま分かっている画像(いつもの画像 or すでに取得済みの写真)を出す
    loadScanOverlayPhoto(entry); // まだ取得していなければ、投稿された写真を読み込みに行く
    if (entry.tipsCount === undefined) loadPopupTipsCount(entry);
    else updateScanOverlayCard(entry, "tips");
    if (entry.reviewCount === undefined) loadPopupReviewCount(entry);
    else updateScanOverlayCard(entry, "reviews");
  });
}

// ---------------------------------------------------------------------
// PC(画面の幅が 900px 以上)の地図の画面: 左にお店の一覧、右に地図
//   ・スマホの「一覧オーバーレイ」(#scan-overlay)を、PC では開いたままにして、CSS で「左に一覧・右に地図」に並べる
//   ・一覧には、地図にいま映っている範囲のお店を出す(地図を動かす・拡大すると、一覧も変わる)
//   ・地図のピンを押すと、一覧のそのお店が緑で強調され、見える位置までスクロールする
// ---------------------------------------------------------------------
const pcSideListMq = window.matchMedia("(min-width: 900px)");
function isPcSideList() {
  return pcSideListMq.matches;
}
const PC_LIST_TEXT = {
  ja: { head: (n) => `地図の範囲のお店 <b>${n}</b> 件`, empty: "この範囲にはお店がありません。地図を動かすか、縮小してみてください" },
  en: { head: (n) => `<b>${n}</b> spots in this map area`, empty: "No spots in this area. Try moving or zooming out the map" },
  vi: { head: (n) => `<b>${n}</b> địa điểm trong khu vực bản đồ`, empty: "Không có địa điểm trong khu vực này. Hãy di chuyển hoặc thu nhỏ bản đồ" },
};
// 一覧が空のときの文: 「保存したお店」を押したのに、まだ何も保存していないときは、保存のしかたを伝える
const SAVED_EMPTY_TEXT = {
  ja: "保存したお店はまだありません。お店のしおりマークを押して保存すると、ここに保存したリストが表示されます",
  en: "No saved spots yet. Tap the bookmark on a spot to save it, and your saved list will appear here",
  vi: "Chưa có địa điểm đã lưu. Nhấn dấu đánh dấu trên địa điểm để lưu, danh sách đã lưu sẽ hiện ở đây",
};
function scanOverlayEmptyText(t) {
  if (favoritesOnly && favorites.size === 0) return SAVED_EMPTY_TEXT[currentLang] || SAVED_EMPTY_TEXT.ja;
  return isPcSideList() ? (PC_LIST_TEXT[currentLang] || PC_LIST_TEXT.ja).empty : t.scanOverlayEmpty;
}
// 一覧の中の、選ばれたお店のカードを強調する(scroll: 見える位置までスクロールする)
function markPcListSelected(entry, scroll) {
  if (!isPcSideList()) return;
  scanOverlayList.querySelectorAll(".scan-overlay-item.is-selected").forEach((li) => li.classList.remove("is-selected"));
  if (!entry) return;
  const li = scanOverlayList.querySelector(`.scan-overlay-item[data-idx="${entries.indexOf(entry)}"]`);
  if (!li) return;
  li.classList.add("is-selected");
  if (scroll) li.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
// 地図の画面を出しているとき(PC)は、一覧を開いておく
function ensurePcSideList() {
  const c = document.body.classList;
  if (!isPcSideList() || c.contains("view-home") || c.contains("view-detail") || c.contains("view-content-page")) return;
  openScanOverlay(scanOverlayOpen ? scanOverlayReason : "list");
}
// 地図を動かし終わったら、一覧を作り直す(続けて動かしたときは、止まってから1回)
let pcListMoveTimer = null;
map.on("moveend", () => {
  if (!isPcSideList() || !scanOverlayOpen) return;
  clearTimeout(pcListMoveTimer);
  pcListMoveTimer = setTimeout(renderScanOverlay, 250);
});
// 画面の幅が変わったとき(PC ⇔ スマホの幅)
pcSideListMq.addEventListener("change", () => {
  if (isPcSideList()) ensurePcSideList();
  else if (scanOverlayOpen && !isFilterActive()) closeScanOverlay();
  else if (scanOverlayOpen) renderScanOverlay();
});

// オーバーレイを開く(まだ開いていなければ、本物の地図をこの中に移動する。すでに開いていれば、中身だけ作り直す)
//   reason: "scan"(🔍スキャンする) / "list"(検索・絞り込み・「リストで見る」ボタン)。見出しの文字を切り替えるだけで、中身の作り方は同じ
function openScanOverlay(reason) {
  scanOverlayReason = reason || "scan";
  if (!scanOverlayOpen) {
    scanOverlayOpen = true;
    scanOverlay.hidden = false;
    listOverlayButton.hidden = true; // オーバーレイが開いている間は、「リストで見る」ボタンは要らない
    scanOverlayMapSlot.appendChild(mapWrapEl); // 本物の地図(#map-wrap)を、オーバーレイの中へ、そのまま移動する
    scanOverlayScrollEl.scrollTop = 0;
    setSheetState("peek", false); // 一覧のシートは、画面の下に半分ほど出した状態から始める
    requestAnimationFrame(() => {
      map.invalidateSize(); // 大きさが変わったので、地図に測り直させる
      fitShownAboveSheet(); // お店のピンが、シートに隠れない位置に来るように合わせ直す
    });
  }
  renderScanOverlay();
}

// ---------------------------------------------------------------------
// 一覧のシート(画面の下から引き出す)
//   ・"mini"(取っ手だけ少し) / "peek"(半分ほど) / "full"(地図の上いっぱい) の3段階
//   ・取っ手を上下にドラッグ、または、タップ(半分 ⇔ いっぱい)で切り替える
//   ・半分の状態で一覧を上にスクロールしたら、自動でいっぱいに広げる
// ---------------------------------------------------------------------
const scanSheet = document.getElementById("scan-overlay-sheet");
const scanSheetHandle = document.getElementById("scan-sheet-handle");
let sheetState = "peek";
function sheetHeights() {
  const stageH = scanSheet.parentElement.clientHeight || window.innerHeight;
  return { mini: Math.min(120, stageH * 0.25), peek: Math.round(stageH * 0.45), full: Math.max(0, stageH - 8) };
}
function setSheetState(state, animate = true) {
  sheetState = state;
  scanSheet.classList.toggle("is-instant", !animate);
  scanSheet.dataset.state = state;
  scanSheet.style.height = state === "full" ? "calc(100% - 8px)" : state === "mini" ? "120px" : "45%";
  scanSheetHandle.setAttribute("aria-label", ui[currentLang].sheetToggle || "");
  scanSheetHandle.setAttribute("aria-expanded", String(state === "full"));
}
// 表示中のお店が、シートより上(地図が見えている部分)に収まるように、地図を合わせる
function fitShownAboveSheet() {
  if (isPcSideList()) return; // PC の左の一覧は、地図に重ならないので、地図は動かさない(見ていた場所のまま)
  const shown = entries.filter((entry) => entry.visible);
  if (!scanOverlayOpen || !shown.length || map.getContainer().offsetWidth === 0) return;
  const sheetH = sheetState === "full" ? 0 : scanSheet.offsetHeight;
  map.fitBounds(shown.map((entry) => [entry.shop.lat, entry.shop.lng]), {
    paddingTopLeft: [40, 60],
    paddingBottomRight: [40, sheetH + 30],
    maxZoom: 15,
  });
}
(function setupSheetDrag() {
  let startY = 0;
  let startH = 0;
  let moved = false;
  let dragging = false;
  scanSheetHandle.addEventListener("pointerdown", (event) => {
    dragging = true;
    moved = false;
    startY = event.clientY;
    startH = scanSheet.offsetHeight;
    scanSheet.classList.add("is-instant");
    scanSheetHandle.setPointerCapture(event.pointerId);
  });
  scanSheetHandle.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const dy = event.clientY - startY;
    if (Math.abs(dy) > 4) moved = true;
    const h = sheetHeights();
    scanSheet.style.height = Math.max(h.mini, Math.min(h.full, startH - dy)) + "px";
  });
  const end = () => {
    if (!dragging) return;
    dragging = false;
    if (!moved) {
      setSheetState(sheetState === "full" ? "peek" : "full"); // タップ: 半分 ⇔ いっぱい
      return;
    }
    // 離した位置に一番近い段階へ、吸い付くように合わせる
    const h = sheetHeights();
    const now = scanSheet.offsetHeight;
    const nearest = ["mini", "peek", "full"].reduce((a, b) => (Math.abs(h[b] - now) < Math.abs(h[a] - now) ? b : a));
    setSheetState(nearest);
  };
  scanSheetHandle.addEventListener("pointerup", end);
  scanSheetHandle.addEventListener("pointercancel", end);
  scanSheetHandle.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    setSheetState(sheetState === "full" ? "peek" : "full");
  });
  // 半分・小さい状態で、一覧を上にスクロールしたら、いっぱいに広げる(動画のように、指で上に送ると広がる)
  scanOverlayScrollEl.addEventListener(
    "scroll",
    () => {
      if (sheetState !== "full" && scanOverlayScrollEl.scrollTop > 8) setSheetState("full");
    },
    { passive: true }
  );
})();

// オーバーレイを閉じて、地図を元の場所(#content の中、#shop-list の次)へ戻す
function closeScanOverlay() {
  if (!scanOverlayOpen) return;
  scanOverlayOpen = false;
  scanOverlay.hidden = true;
  listOverlayButton.hidden = false; // 閉じたら、また「リストで見る」ボタンを出す(スマホでは、CSSで見えるようになる)
  contentEl.appendChild(mapWrapEl); // 元の場所へ戻す(#shop-list の次 = #content の最後の子)
  requestAnimationFrame(() => map.invalidateSize());
}

scanOverlayBackBtn.addEventListener("click", closeScanOverlay);

// 「リストで見る」ボタン(スマホだけ): 絞り込み条件に関わらず、いまの一覧をオーバーレイで見せる
listOverlayButton.addEventListener("click", () => openScanOverlay("list"));

// スマホ(幅の狭い画面)では、検索・お気に入り・料理の絞り込みが1つでも効いていれば、一覧オーバーレイを自動的に開く
//   (無ければ閉じて、「リストで見る」ボタンだけの状態に戻す)。PC では、これまで通り #shop-list にその場で表示するので、何もしない
//   ・スキャンは、これとは別に runScan が openScanOverlay("scan") を直接呼ぶ(PC・スマホ、どちらでも、これまで通り開く)
function syncMobileListOverlay() {
  if (!narrowScreen.matches) return;
  if (isFilterActive()) openScanOverlay(scanBounds !== null ? "scan" : "list");
  else closeScanOverlay();
}

// カードをタップしたら、これまで通り店舗詳細ページへ移動する(♡・📍 のようなボタンは、このカードには無い)
scanOverlayList.addEventListener("click", (event) => {
  if (event.target.closest("[data-card-save]")) return; // 保存ボタンは、下の document の処理で保存する
  const li = event.target.closest(".scan-overlay-item[data-idx]");
  if (!li) return;
  const entry = entries[Number(li.dataset.idx)];
  if (entry) openShop(entry); // detail.js の openShop が、移動する前にオーバーレイを閉じる(navigate の中で)
});

// 写真が読み込めなかったとき(投稿された写真が、あとで削除されていた場合など)は、いつもの画像に切り替える
scanOverlayList.addEventListener(
  "error",
  (event) => {
    const img = event.target;
    if (!img.classList || !img.classList.contains("scan-overlay-thumb") || img.dataset.fallback === "1") return;
    img.dataset.fallback = "1";
    img.src = DEFAULT_IMAGE;
    img.alt = ui[currentLang].noPhoto;
  },
  true
);

// 5. 絞り込み(料理・お気に入り・検索・スキャン): 条件に合うお店だけを、地図とリストに表示する
//   都道府県・エリアは、絞り込みボタンではなく、一覧の階層(アコーディオン。下のほう)で選びます
const dishChips = document.getElementById("dish-chips");
const typeChips = document.getElementById("type-chips");
const filterCount = document.getElementById("filter-count");
const filterReset = document.getElementById("filter-reset");

const ALL = "all"; // 「すべて」が選ばれている状態
let selectedDish = ALL; // 選択中の料理(dishTypes の key)
let selectedType = ALL; // 選択中のお店の種類("restaurant" / "grocery" / "cafe")

// お店の種類("restaurant" 料理店 / "grocery" 食材店 / "cafe" カフェ)。data.js で type を書いていないお店は、料理店として扱う
function shopType(shop) {
  return shop.type === "grocery" || shop.type === "cafe" ? shop.type : "restaurant";
}
let searchTerms = []; // 検索ボックスに入力された言葉(スペース区切り。整えたもの)
let lastFitKey = entries.map((_, i) => i).join(","); // 前回、地図を合わせたときの「表示中のお店」

// エリアを見分けるための名前(日本語)。area は文字列でも { ja, en, vi } でもOK
function areaKey(area) {
  return (typeof area === "string" ? area : area && area.ja) || "";
}

// 検索用に文字を整える(検索する言葉も、お店の文字も、同じ整え方をして比べる)
//   ・全角/半角、大文字/小文字の違いをなくす(ＰＨＯ → pho)
//   ・ベトナム語の声調記号を取る(Phở → pho、Đ → d)
//   ・ひらがなをカタカナにそろえる(ふぉー → フォー)
function normalizeText(text) {
  return String(text)
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // 声調記号などの「くっつく記号」を取る
    .normalize("NFC") // 濁点つきのかなを元の形に戻す
    .replace(/đ/g, "d")
    .replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));
}

// { ja, en, vi } でも普通の文字列でも、中の文字をすべて取り出す
function allTexts(value) {
  if (!value) return [];
  return typeof value === "string" ? [value] : Object.values(value);
}

// お店ごとの検索用の文字(店名・都道府県・住所・エリア・料理名を、日本語/英語/ベトナム語ぜんぶ)。最初の1回だけ作る
const searchTextCache = new Map();
function getSearchText(shop) {
  if (!searchTextCache.has(shop)) {
    const parts = [...allTexts(shop.name), ...allTexts(shop.address), ...allTexts(shop.area)];
    // 都道府県: 「東京都」と、ボタンの名前(「東京」「Tokyo」など)の両方で探せるようにする
    if (shop.prefecture) {
      parts.push(shop.prefecture);
      const pref = prefectures.find((p) => p.key === shop.prefecture);
      if (pref) parts.push(...allTexts(pref.label));
    }
    (shop.dishes || []).forEach((key) => {
      parts.push(key);
      const type = dishTypes.find((d) => d.key === key);
      if (type) parts.push(...allTexts(type.label), ...(type.aliases || [])); // 別名(aliases)でも探せる(いまは、別名を使う分類は、ありません)
    });
    searchTextCache.set(shop, parts.map(normalizeText).join("\n")); // 改行でつなぐと、項目をまたいだ一致が起きない
  }
  return searchTextCache.get(shop);
}

// 検索の言葉が、店名・都道府県・住所・エリア・料理名のどれかに部分一致するか(スペースで区切った言葉は、すべて満たす必要がある)
//   ・駅の名前(「千葉駅」「千葉」など)の言葉は、文字が一致しなくても、その駅の近く(お店の位置 = 住所の場所から、
//     SEARCH_NEAR_STATION_M 以内)のお店も一致にする
function matchesSearch(shop) {
  const text = getSearchText(shop);
  return searchTerms.every((term) => {
    if (text.includes(term)) return true;
    const places = searchPlaces.get(term);
    return !!places && places.some(([lat, lng]) => distanceMeters(lat, lng, shop.lat, shop.lng) <= SEARCH_NEAR_STATION_M);
  });
}

// 駅の名前で検索したとき、「近く」とみなす距離(メートル)
const SEARCH_NEAR_STATION_M = 2000;
// 検索の言葉のうち、駅の名前だったもの → その駅の位置(緯度, 経度)のリスト(同じ名前の駅が何か所かあることがある)
let searchPlaces = new Map();

// 2点の間の距離(メートル)。近い距離なので、簡単な計算で十分
function distanceMeters(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const x = (lng2 - lng1) * toRad * Math.cos(((lat1 + lat2) / 2) * toRad);
  const y = (lat2 - lat1) * toRad;
  return Math.sqrt(x * x + y * y) * 6371000;
}

// 駅の名前 → 位置 の一覧(全国の駅のデータ data/stations-jp.json から作る。読み込みは、検索を使うときに1回だけ)
let stationIndex = null; // Map(整えた駅名 → [[緯度, 経度], ...])
let stationIndexLoading = false;
function ensureStationIndex() {
  if (stationIndex || stationIndexLoading) return;
  stationIndexLoading = true;
  loadAppStations()
    .then((geojson) => {
      const index = new Map();
      const add = (name, coords) => {
        const key = normalizeText(name).replace(/\s+/g, "");
        if (!key) return;
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(coords);
      };
      geojson.features.forEach((f) => {
        const [lng, lat] = f.geometry.coordinates;
        add(f.properties.name, [lat, lng]);
        if (f.properties.en) add(f.properties.en, [lat, lng]);
      });
      stationIndex = index;
      // 駅のデータが届く前に入力されていた言葉も、駅として探し直す
      if (searchInput.value.trim()) {
        searchTerms = buildSearchTerms(searchInput.value);
        applyFilters(true);
      }
    })
    .catch(() => {
      stationIndexLoading = false; // 読み込めなかったときは、次の入力のときにもう一度試す
    });
}

// 言葉が駅の名前なら、その駅の位置のリストを返す(駅ではないときは null)
//   ・「千葉駅」「千葉えき」「Chiba Station」のように、駅を表す言葉が付いていてもよい
function findStationPlaces(term) {
  if (!stationIndex) return null;
  const base = term.replace(/(駅|エキ|station|sta\.?)$/, "").trim();
  if (!base) return null;
  return stationIndex.get(base) || null;
}

// 「東京」「新宿」「フォー」のように、検索でよく使う言葉の一覧(都道府県・エリア・料理。長い順)
let searchKeywords = null;
function getSearchKeywords() {
  if (!searchKeywords) {
    const words = [];
    prefectures.forEach((p) => words.push(p.key, ...allTexts(p.label)));
    restaurants.forEach((shop) => words.push(...allTexts(shop.area)));
    dishTypes.forEach((d) => words.push(d.key, ...allTexts(d.label), ...(d.aliases || [])));
    restaurants.forEach((shop) => (shop.dishes || []).forEach((key) => words.push(key)));
    searchKeywords = [...new Set(words.map(normalizeText).filter(Boolean))].sort((a, b) => b.length - a.length);
  }
  return searchKeywords;
}

// スペースなしでつなげて入力された言葉(「東京フォー」「船橋フォー」)を、「東京」「フォー」のように分ける。
//   ・そのままで、どれかのお店に一致する言葉(店名など)は、分けない
//   ・よく使う言葉(都道府県・エリア・料理)を見つけたら、そこで区切る。
//     間に残った文字(「船橋」のような市の名前や、入力の途中の「フォ」など)も、1つの言葉として使う
//   ・よく使う言葉が1つも無いときは、分けない
function splitByKeywords(term) {
  if (restaurants.some((shop) => getSearchText(shop).includes(term))) return [term];
  const keywords = getSearchKeywords();
  const parts = [];
  let unknown = ""; // よく使う言葉ではない部分(たまっている間の文字)
  let foundKeyword = false;
  let pos = 0;
  while (pos < term.length) {
    const word = keywords.find((w) => term.startsWith(w, pos));
    if (word) {
      if (unknown) parts.push(unknown);
      unknown = "";
      parts.push(word);
      foundKeyword = true;
      pos += word.length;
    } else {
      unknown += term[pos];
      pos += 1;
    }
  }
  if (unknown) parts.push(unknown);
  return foundKeyword ? parts : [term];
}

// 検索ボックスの文字から、検索する言葉のリストを作る(スペース区切り + スペースなしの連続入力の分割)
// 検索の言葉から、「探し方」を表すだけの言葉を取り除く(人が普段の言い方で入力しても探せるように)
//   例: 「千葉駅 周辺」「千葉駅の近く」「千葉駅周辺のお店」「新宿でおすすめ」「Chiba station near」→ 千葉駅 / 新宿 / chiba station
//   ・「〇〇駅前」「〇〇駅近」は「〇〇駅」として探す
//   ※ 文字は normalizeText で整えたあと(ひらがなはカタカナ)に比べるので、ここでも同じ整え方をした言葉を使う
const INTENT_AREA_WORDS = ["周辺", "付近", "近辺", "近く", "近所", "周り", "まわり", "あたり", "辺り", "界隈", "エリア", "nearby", "near", "around"];
const INTENT_EXTRA_WORDS = ["お店", "店舗", "おすすめ", "お勧め", "オススメ", "人気", "shop", "shops", "restaurant", "restaurants"];
const INTENT_PARTICLES = ["の", "で", "にある", "から"];
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
let intentPatterns = null;
function getIntentPatterns() {
  if (!intentPatterns) {
    const alt = (words) => [...new Set(words.map(normalizeText))].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
    const particles = alt(INTENT_PARTICLES);
    const area = alt(INTENT_AREA_WORDS);
    const extra = alt(INTENT_EXTRA_WORDS);
    intentPatterns = {
      // 「(の)周辺(の/で/にある)(お店)」などを、ひとかたまりで取り除く
      area: new RegExp(`(?:${particles})?(?:${area})(?:${particles})?(?:${extra})?`, "g"),
      // 単独の「お店」「おすすめ」など(前の「の」「で」も一緒に)
      extra: new RegExp(`(?:${particles})?(?:${extra})`, "g"),
      // 「〇〇駅前」「〇〇駅近」→「〇〇駅」
      stationFront: new RegExp(`${escapeRegExp(normalizeText("駅"))}(?:${escapeRegExp(normalizeText("前"))}|${escapeRegExp(normalizeText("近"))}(?!${escapeRegExp(normalizeText("く"))}))`, "g"), // 「駅近く」は、下の「近く」で取る
    };
  }
  return intentPatterns;
}
function stripIntentWords(normalized) {
  const p = getIntentPatterns();
  return normalized.replace(p.stationFront, normalizeText("駅")).replace(p.area, " ").replace(p.extra, " ");
}

function buildSearchTerms(text) {
  searchPlaces = new Map();
  // まず、そのままの言葉でお店に一致するときは、取り除かない(店名に「近く」などが入っている場合のため)
  const normalized = normalizeText(text);
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  const keepAsIs = rawTokens.length > 0 && restaurants.some((shop) => rawTokens.every((t) => getSearchText(shop).includes(t)));
  let tokens = (keepAsIs ? normalized : stripIntentWords(normalized)).split(/\s+/).filter(Boolean);
  // 「Chiba Station」「千葉 駅」のように、駅を表す言葉だけが離れているときは、前の言葉とつなげる
  tokens = tokens.reduce((list, tok) => {
    if (list.length && /^(駅|エキ|station|sta\.?)$/.test(tok)) list[list.length - 1] += tok;
    else list.push(tok);
    return list;
  }, []);
  return tokens.flatMap((tok) => {
    // 駅の名前は、分けずに1つの言葉として使う(「千葉駅」を「千葉」と「駅」に分けない)
    const places = findStationPlaces(tok);
    if (places) {
      searchPlaces.set(tok, places);
      return [tok];
    }
    return splitByKeywords(tok);
  });
}

// お店が、いま選ばれている条件(検索 × お気に入り × 料理 × スキャン)を、すべて満たすか
function matchesFilter(shop) {
  if (favoritesOnly && !isFavorite(shop)) return false;
  if (!matchesSearch(shop)) return false;
  if (selectedType !== ALL && shopType(shop) !== selectedType) return false;
  if (selectedDish !== ALL && !(shop.dishes || []).includes(selectedDish)) return false;
  if (!matchesScan(shop)) return false;
  return true;
}

// 料理の名前を、いまの言語で返す(dishTypes に無い料理は、書かれた名前のまま)
function dishLabel(key) {
  const type = dishTypes.find((d) => d.key === key);
  return type ? pick(type.label) : key;
}

// 料理の選択肢を、data.js のお店から自動で作る
// (お店の dishes に書かれた料理。並びは dishTypes の順で、dishTypes に無いものは最後)
function getDishOptions() {
  const used = new Set();
  restaurants.forEach((shop) => (shop.dishes || []).forEach((key) => used.add(key)));
  const order = dishTypes.map((d) => d.key);
  const rank = (key) => (order.includes(key) ? order.indexOf(key) : order.length);
  return [...used].sort((a, b) => rank(a) - rank(b)).map((key) => ({ key, label: dishLabel(key) }));
}

// 絞り込みボタン(1つ分)を作る
function makeChip(label, isActive, onClick) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "chip" + (isActive ? " active" : "");
  chip.textContent = label;
  chip.setAttribute("aria-pressed", String(isActive));
  chip.addEventListener("click", onClick);
  return chip;
}

// 絞り込みボタンと件数を、いまの状態・言語に合わせて作り直す
// 一覧の見出し: 「何が、どこに、何件あるのか」を一目で分かるように出す
//   例: 関東のベトナム料理・食材店 163件 / 新宿のベトナム料理 24件 / 千葉駅周辺のベトナム料理・食材店 6件
//   ・何が : 種類の絞り込み(すべて / 料理店 / 食材店)と、「♡ 保存した店」
//   ・どこに: 検索した言葉(「周辺」「お店」などの言葉は取り除く) / 🔍スキャンした範囲 / 何も無ければ「関東」
function cleanSearchDisplay(raw) {
  const alt = (words) =>
    [...new Set(words.flatMap((w) => [w, normalizeText(w)]))]
      .sort((a, b) => b.length - a.length)
      .map(escapeRegExp)
      .join("|");
  const particles = alt(INTENT_PARTICLES);
  const area = alt(INTENT_AREA_WORDS);
  const extra = alt(INTENT_EXTRA_WORDS);
  const re = new RegExp(`(?:${particles})?(?:${area})(?:${particles})?(?:${extra})?|(?:${particles})?(?:${extra})`, "gi");
  const cleaned = String(raw)
    .replace(/駅前|駅近(?!く)/g, "駅")
    .replace(re, " ")
    .replace(/[\s\u3000]+/g, " ")
    .trim();
  return cleaned || String(raw).trim();
}
let areaWordSet = null; // 都道府県・エリアの名前(整えたもの)。検索の言葉が「場所」かどうかを見分ける
function isAreaWord(term) {
  if (!areaWordSet) {
    const words = [];
    prefectures.forEach((p) => words.push(p.key, ...allTexts(p.label)));
    restaurants.forEach((shop) => words.push(...allTexts(shop.area)));
    areaWordSet = new Set(words.map(normalizeText).filter(Boolean));
  }
  return areaWordSet.has(term);
}
function resultHeadingParts() {
  const t = ui[currentLang];
  const what = t.resultWhat(selectedType === ALL ? null : selectedType, favoritesOnly);
  let where;
  if (searchTerms.length > 0) {
    const place = cleanSearchDisplay(searchInput.value);
    const one = searchTerms.length === 1 ? searchTerms[0] : null;
    if (one && isAreaWord(one)) where = t.resultWhere("place", place); // 都道府県・エリア → 「東京の」(駅の名前と同じでも、こちらを優先)
    else if (one && searchPlaces.has(one)) where = t.resultWhere("near", place); // 駅の名前 → 「千葉駅周辺の」
    else where = t.resultWhere("search", place); // それ以外(店名・料理名など)
  } else if (scanBounds !== null) {
    where = t.resultWhere("scan");
  } else {
    where = t.resultWhere("default");
  }
  const n = entries.filter((entry) => entry.visible).length;
  return { label: t.resultHeading(where, what), count: t.resultCount(n), n };
}
function resultHeadingText() {
  const { label, count } = resultHeadingParts();
  return `${label} ${count}`;
}
function renderResultHeading() {
  const { label, count, n } = resultHeadingParts();
  const el = document.getElementById("list-title");
  el.innerHTML = `<span class="result-label">${esc(label)}</span> <span class="result-count">${esc(count)}</span>`;
  // スマホの「リストで見る」ボタンと、開いているリストの見出しも、同じ件数にする
  listOverlayButton.textContent = ui[currentLang].listOverlayButton(n);
  if (scanOverlayOpen && scanOverlayReason !== "scan") scanOverlayTitleEl.textContent = `${label} ${count}`;
}

function renderFilters() {
  if (typeof schedulePhotoLabelLayout === "function") schedulePhotoLabelLayout(); // 絞り込みでピンが変わったら、写真つきの札を置き直す
  if (typeof renderMapQuick === "function") renderMapQuick(); // 地図の検索ボックスの下の「エリア・カテゴリ」(js/map-quick.js)
  if (typeof renderTabs === "function") renderTabs(); // 画面の下のタブ(スマホ)の「保存」の印も、いまの状態に合わせる
  const t = ui[currentLang];
  document.getElementById("dish-label").textContent = t.filterDish;
  document.getElementById("type-label").textContent = t.filterType;

  // 種類のボタン(すべて/料理店/食材店/カフェ)。カフェのボタンは、カフェが1件でも登録されているときだけ出す
  const typeButtons = [
    makeChip(t.filterAll, selectedType === ALL, () => selectType(ALL)),
    makeChip(t.typeRestaurant, selectedType === "restaurant", () => selectType("restaurant")),
    makeChip(t.typeGrocery, selectedType === "grocery", () => selectType("grocery")),
  ];
  if (restaurants.some((shop) => shopType(shop) === "cafe")) {
    typeButtons.push(makeChip(t.typeCafe, selectedType === "cafe", () => selectType("cafe")));
  }
  typeChips.replaceChildren(...typeButtons);
  // 食材店・カフェを選んでいるときは、料理の絞り込みは関係ないので隠す
  const hideDish = selectedType === "grocery" || selectedType === "cafe";
  document.getElementById("dish-label").hidden = hideDish;
  dishChips.hidden = hideDish;

  dishChips.replaceChildren(
    makeChip(t.filterAll, selectedDish === ALL, () => selectDish(ALL)),
    ...getDishOptions().map((o) =>
      makeChip(o.label, selectedDish === o.key, () => selectDish(o.key))
    )
  );

  const shown = entries.filter((entry) => entry.visible).length;
  const noFavorites = favoritesOnly && favorites.size === 0;
  // 件数は、上の見出し(「東京のベトナム料理 128件」)に出すので、ここは0件のときの案内だけ
  filterCount.textContent = shown > 0 ? "" : noFavorites ? t.filterEmptyFav : t.filterEmpty;
  filterCount.hidden = shown > 0;
  renderResultHeading();

  // 「× 条件をリセット」は、絞り込みが1つでも選ばれているときだけ表示する
  filterReset.textContent = t.filterReset;
  filterReset.hidden = !isFilterActive();
  renderFavorites(); // 「♥ お気に入りのみ表示」ボタンの色も、いまの状態に合わせる
  document.getElementById("filter-summary").textContent = t.filterSummary;
}

// スマホ(幅の狭い画面)では、絞り込みボタンを最初は閉じておく(店舗カードを見やすくするため)。PC では開いたまま
const filterDetails = document.getElementById("filter-details");
const narrowScreen = window.matchMedia("(max-width: 600px)");
function syncFilterDetails() {
  filterDetails.open = !narrowScreen.matches;
}
syncFilterDetails();
narrowScreen.addEventListener("change", () => {
  syncFilterDetails();
  // PC ⇔ スマホの境目をまたいだとき:
  //   ・PC 側になったときは、「list」(検索・絞り込み・ボタンで開いた)一覧オーバーレイなら閉じる(#shop-list に、その場で表示されるため)。
  //     「scan」(🔍スキャンする)で開いたものは、PC でも、これまで通り表示したままにする
  //   ・スマホ側になったときは、いまの絞り込み条件に合わせて、開くべきなら開く
  //   (PC でも左の一覧は出さなくなったので、PC 側になったときも、開いている一覧はそのままにする)
  if (narrowScreen.matches) {
    syncMobileListOverlay();
  }
});

// 絞り込み条件が、1つでも選ばれているか(検索の言葉の入力も含む)
//   都道府県・エリアは、絞り込みではなく、一覧の階層(アコーディオン)の開閉なので、ここには含めない
function isFilterActive() {
  return favoritesOnly || selectedType !== ALL || selectedDish !== ALL || searchTerms.length > 0 || scanBounds !== null;
}

// すべての絞り込み条件を解除する(料理は「すべて」に、検索ボックスは空にする。スキャンの絞り込みも解除する)
function resetFilters() {
  favoritesOnly = false;
  selectedType = ALL;
  selectedDish = ALL;
  searchInput.value = "";
  searchTerms = [];
  scanBounds = null;
  closeScanOverlay(); // スキャン結果の一覧オーバーレイも閉じて、通常の階層表示に戻す
  applyFilters();
}
filterReset.addEventListener("click", resetFilters);

// 「♥ お気に入りのみ表示」のオン/オフ
document.getElementById("fav-only").addEventListener("click", () => {
  favoritesOnly = !favoritesOnly;
  applyFilters();
});

// ---------------------------------------------------------------------
// 一覧の表示(階層(アコーディオン) or フラット)
// ---------------------------------------------------------------------
//   ・都道府県 → エリア → 店舗カード の3階層(アコーディオン)が、基本の表示。
//     料理の絞り込み・スキャンを使っているときも、階層表示は維持したまま、各階層を、条件に合うお店だけに絞り込む
//     (合うお店が1件も無い都道府県・エリアの見出しは、階層から消える)。
//   ・検索・「お気に入りのみ表示」を使っているときだけ、これまで通り、階層をやめて、
//     条件に合う店舗カードだけが、フラットに並ぶ一覧に切り替える。
//   ・地図のピンは、entry.visible だけで決まり、階層の開け閉めでは変わらない(この2つの関数は、
//     entry.visible にはいっさい触れない)。

// 開いている都道府県・エリアの見出し(一覧を作り直しても、開閉の状態は残る)
const expandedPrefectures = new Set(); // 都道府県の key(例: "東京都")
const expandedAreas = new Set(); // "都道府県|エリア" の形(同じエリア名が、別の都道府県にもありうるため)

function isHierarchicalMode() {
  return !favoritesOnly && searchTerms.length === 0;
}

// 都道府県の見出しに出す文字。日本語は、お店データの都道府県名(例: 「東京都」)をそのまま使う。
// 英語・ベトナム語は、data.js の prefectures の名前(例: "Tokyo")を使う(対応する訳が無ければ、都道府県名のまま)
function prefectureLabel(prefKey) {
  if (currentLang === "ja") return prefKey;
  const pref = prefectures.find((p) => p.key === prefKey);
  return pref ? pick(pref.label) : prefKey;
}

// listOrder(表示の順)を、都道府県 → エリアの木構造にまとめる
//   都道府県は、data.js の prefectures に書かれた順(無いものは、最後)。エリアは、その中で最初に出てきた順
//   ・entry.visible なお店だけを木に入れる(料理の絞り込みで合わないお店は、階層からも消える)。
//     合うお店が1件も無い都道府県・エリアは、Map に何も登録されないので、そのまま見出しごと出てこない
function buildShopTree() {
  const prefOrder = prefectures.map((p) => p.key);
  const byPref = new Map(); // prefKey -> Map(areaKey -> { areaLabel, entries: [] })
  listOrder.forEach((entry) => {
    if (!entry.visible) return;
    const shop = entry.shop;
    const prefKey = shop.prefecture || "";
    if (!byPref.has(prefKey)) byPref.set(prefKey, new Map());
    const areas = byPref.get(prefKey);
    const aKey = areaKey(shop.area);
    if (!areas.has(aKey)) areas.set(aKey, { areaKey: aKey, areaLabel: shop.area, entries: [] });
    areas.get(aKey).entries.push(entry);
  });
  const prefKeys = [...byPref.keys()].sort((a, b) => {
    const ia = prefOrder.indexOf(a);
    const ib = prefOrder.indexOf(b);
    return (ia === -1 ? prefOrder.length : ia) - (ib === -1 ? prefOrder.length : ib);
  });
  return prefKeys.map((prefKey) => {
    const areas = [...byPref.get(prefKey).values()];
    return { prefKey, areas, count: areas.reduce((sum, a) => sum + a.entries.length, 0) };
  });
}

// 店名が長いときに、見出しが長くなりすぎないよう、途中で省略する(「…」)
const AREA_PREVIEW_NAME_MAX = 12; // 店名1件あたりの、最大の文字数
function truncateName(name, max) {
  const chars = Array.from(name); // 絵文字・サロゲートペアも、1文字として正しく数える
  return chars.length > max ? chars.slice(0, max).join("") + "…" : name;
}

// エリアの見出しに出す、代表的な店舗名のプレビュー(例: 「サンプル店、Hasunamuほか」)
//   ・1件なら、その店名だけ。2件なら、両方。3件以上なら、先頭2件 + 「ほか」
//   ・エリアの中の並び順(listOrder。ふだんは data.js に書いた順)の、最初の1〜2件を使う
function areaPreviewText(t, areaEntries) {
  const names = areaEntries.slice(0, 2).map((entry) => truncateName(pick(entry.shop.name), AREA_PREVIEW_NAME_MAX));
  const joined = names.join(t.areaPreviewSeparator);
  return areaEntries.length > 2 ? joined + t.areaPreviewMore : joined;
}

// いまの状態(階層 or フラット)に合わせて、一覧のDOMを作り直す(entry.item は、作り直さず、移動するだけ)
function renderShopList() {
  listElement.classList.toggle("is-hierarchical", isHierarchicalMode());
  if (isHierarchicalMode()) renderHierarchicalList();
  else renderFlatList();
}

// フラット表示: 条件に合う(visible な)お店だけを、listOrder の順に並べる
function renderFlatList() {
  listElement.replaceChildren();
  listOrder.forEach((entry) => {
    if (entry.visible) listElement.appendChild(entry.item);
  });
}

// 階層(アコーディオン)表示: 都道府県 → エリア → 店舗カード
function renderHierarchicalList() {
  const t = ui[currentLang];
  listElement.replaceChildren();
  buildShopTree().forEach(({ prefKey, areas, count }) => {
    const prefLi = document.createElement("li");
    prefLi.className = "pref-group";

    const prefDetails = document.createElement("details");
    prefDetails.open = expandedPrefectures.has(prefKey);
    prefDetails.addEventListener("toggle", () => {
      if (prefDetails.open) expandedPrefectures.add(prefKey);
      else expandedPrefectures.delete(prefKey);
    });

    const prefSummary = document.createElement("summary");
    prefSummary.className = "pref-header";
    prefSummary.innerHTML = `${esc(prefectureLabel(prefKey))} <span class="group-count">${esc(ui[currentLang].resultCount(count))}</span>`;

    const areaUl = document.createElement("ul");
    areaUl.className = "area-list";
    areas.forEach(({ areaKey: aKey, areaLabel, entries: areaEntries }) => {
      const areaFullKey = `${prefKey}|${aKey}`;
      const areaLi = document.createElement("li");
      areaLi.className = "area-group";

      const areaDetails = document.createElement("details");
      areaDetails.open = expandedAreas.has(areaFullKey);
      areaDetails.addEventListener("toggle", () => {
        if (areaDetails.open) expandedAreas.add(areaFullKey);
        else expandedAreas.delete(areaFullKey);
      });

      const areaSummary = document.createElement("summary");
      areaSummary.className = "area-header";
      // area-name・group-count は縮めない(エリア名・件数は、いつも全部見える)。area-preview だけ、
      // 幅が足りないときに縮めて「…」で省略する(狭い画面でも、見出しの行がはみ出さないように)
      areaSummary.innerHTML =
        `<span class="area-name">${esc(pick(areaLabel))}</span>` +
        `<span class="group-count">${esc(t.resultCount(areaEntries.length))}</span>` +
        `<span class="area-preview">- ${esc(areaPreviewText(t, areaEntries))}</span>`;

      const shopUl = document.createElement("ul");
      shopUl.className = "shop-sublist";
      areaEntries.forEach((entry) => shopUl.appendChild(entry.item)); // 既存のカードを、そのまま移動する

      areaDetails.append(areaSummary, shopUl);
      areaLi.appendChild(areaDetails);
      areaUl.appendChild(areaLi);
    });

    prefDetails.append(prefSummary, areaUl);
    prefLi.appendChild(prefDetails);
    listElement.appendChild(prefLi);
  });
}

// 地図のピンをクリックしたときなど: 階層表示なら、そのお店の都道府県・エリアの見出しを開く
//   (フラット表示のときは、開く必要が無い。開いたことで一覧の並びが変わるので、変わったときだけ作り直す)
function expandToEntry(entry) {
  if (!isHierarchicalMode()) return;
  const shop = entry.shop;
  const prefKey = shop.prefecture || "";
  const areaFullKey = `${prefKey}|${areaKey(shop.area)}`;
  let changed = false;
  if (!expandedPrefectures.has(prefKey)) {
    expandedPrefectures.add(prefKey);
    changed = true;
  }
  if (!expandedAreas.has(areaFullKey)) {
    expandedAreas.add(areaFullKey);
    changed = true;
  }
  if (changed) renderHierarchicalList();
}

// スキャン(🔍スキャンする)の結果を、開いた状態で見せる: 該当する都道府県だけでなく、その中の該当エリアも、
// タップしなくても店舗カードが見えるように、自動的に開く(matchesFilter に合うお店を、直接調べて開く)。
//   ・entry.visible の更新(applyFilters)より前に呼んでよい(matchesFilter を、直接使っているため)
//   ・料理カテゴリーの絞り込み(selectDish)では、この関数を呼ばない。これまで通り、都道府県・エリアの
//     開閉は、ユーザーがタップした状態のままにする
function expandScannedGroups() {
  entries.forEach((entry) => {
    if (!matchesFilter(entry.shop)) return;
    const shop = entry.shop;
    const prefKey = shop.prefecture || "";
    expandedPrefectures.add(prefKey);
    expandedAreas.add(`${prefKey}|${areaKey(shop.area)}`);
  });
}

// 条件に合うお店だけ、ピンとリストに出す。合わないお店は隠す
//   onlyIfChanged が true のとき(検索の入力中)は、表示するお店が変わったときだけ地図を動かす
//   skipFit が true のとき(お気に入りの解除)は、地図を動かさない
function applyFilters(onlyIfChanged = false, skipFit = false) {
  const toShow = [];
  const toHide = [];
  entries.forEach((entry) => {
    entry.visible = matchesFilter(entry.shop); // スキャンの範囲も、matchesFilter の中で見ている
    if (entry.visible) {
      if (!clusterGroup.hasLayer(entry.marker)) toShow.push(entry.marker);
    } else {
      toHide.push(entry.marker);
    }
  });
  // 地図のピン: まとめて出し入れすると、クラスター(丸い数字)が自動で計算し直される
  clusterGroup.removeLayers(toHide);
  clusterGroup.addLayers(toShow);
  renderShopList(); // 一覧のDOM(階層 or フラット)を、いまの条件に合わせて作り直す
  // 選択中のお店が隠れたときは、選択を解除する
  if (selectedEntry && !selectedEntry.visible) {
    map.closePopup();
    setSelected(null);
  }
  renderFilters();

  // 表示中のお店がぜんぶ見える範囲に、地図を合わせる(1店だけのときは寄りすぎないよう制限)
  const shown = entries.filter((entry) => entry.visible);
  const fitKey = shown.map((entry) => entries.indexOf(entry)).join(",");
  const changed = fitKey !== lastFitKey;
  lastFitKey = fitKey;
  if (shown.length > 0 && !skipFit && (changed || !onlyIfChanged)) {
    if (map.getContainer().offsetWidth > 0) {
      map.fitBounds(shown.map((entry) => [entry.shop.lat, entry.shop.lng]), {
        padding: [40, 40],
        maxZoom: 15,
      });
    } else if (typeof listMapNeedsFit !== "undefined") {
      // 地図が隠れているとき(ホームなど)は、いま合わせず、地図を開いたときに合わせる(detail.js)
      listMapNeedsFit = true;
    }
  }
  syncMobileListOverlay(); // スマホでは、絞り込み条件に合わせて、一覧オーバーレイを自動で開閉する(PC では何もしない)
  if (isPcSideList() && scanOverlayOpen) renderScanOverlay(); // PC の左の一覧も、絞り込みに合わせて作り直す
}

// 種類を選ぶ(食材店・カフェを選んだときは、料理の絞り込みを「すべて」に戻す。料理の情報がないため)
function selectType(key) {
  selectedType = key;
  if (typeof recordTypePick === "function") recordTypePick(key); // ホームの「あなたへのおすすめ」のため(この端末の中だけ)
  if (key === "grocery" || key === "cafe") selectedDish = ALL;
  applyFilters();
}

function selectDish(key) {
  selectedDish = key;
  applyFilters();
}

// 検索ボックス: 入力するたびに絞り込む(日本語入力の変換中も、リアルタイムで反映される)
const searchInput = document.getElementById("search-input");
// どんな言葉で検索されているか(入力が1.5秒止まったときに1回だけ送る。打っている途中の文字は送らない)
let searchTrackTimer = null;
function scheduleSearchTracking() {
  clearTimeout(searchTrackTimer);
  searchTrackTimer = setTimeout(() => {
    const term = searchInput.value.trim();
    const results = entries.filter((e) => e.visible).length;
    if (term) trackEvent("search", { search_term: term.slice(0, 100), results });
    // ホームの「あなたへのおすすめ」のため、検索した言葉を、この端末の中だけに記録する(結果があったときだけ)
    if (term && results > 0 && typeof recordSearch === "function") {
      recordSearch(term, searchTerms, [...searchPlaces.values()].flat());
    }
  }, 1500);
}
searchInput.addEventListener("focus", ensureStationIndex); // 駅の名前で探せるよう、駅のデータを先に読み込んでおく
searchInput.addEventListener("input", () => {
  ensureStationIndex();
  scheduleSearchTracking();
  searchTerms = buildSearchTerms(searchInput.value);
  applyFilters(true);
});

// ブラウザのタブの題名: 一覧は「ベトナムフーディー - サブタイトル」、詳細ページ・固定ページは「見出し | ベトナムフーディー」
function applyDocumentTitle() {
  const t = ui[currentLang];
  const plainTitle = t.title.replace(/^[^\p{L}\p{N}]+/u, ""); // 先頭に絵文字があれば除く
  const entry = currentShopId !== null && entries.find((e) => e.shop.id === currentShopId);
  const contentMeta = typeof CONTENT_PAGES !== "undefined" && currentContentPage ? CONTENT_PAGES[currentContentPage] : null;
  if (entry) {
    document.title = `${pick(entry.shop.name)} | ${plainTitle}`;
  } else if (document.body.classList.contains("view-content-page") && contentMeta) {
    document.title = `${t[contentMeta.titleKey]} | ${plainTitle}`;
  } else {
    document.title = `${plainTitle} - ${t.tagline}`;
  }
}

// 6. 選ばれている言語で、すべての文字を書き換える
function showTexts() {
  document.documentElement.lang = currentLang;
  applyDocumentTitle();
  document.getElementById("app-title").textContent = ui[currentLang].title;
  document.getElementById("app-logo").alt = ui[currentLang].title; // ロゴの代替テキスト
  document.getElementById("app-tagline").textContent = ui[currentLang].tagline;
  renderResultHeading(); // 一覧の見出し(どこの・何が・何件)
  renderScanTexts();
  if (scanOverlayOpen) renderScanOverlay(); // 開いていれば、見出し・戻るボタン・カードの文字も、選ばれた言語で作り直す
  else renderScanOverlayTexts(); // 閉じていても、見出し・戻るボタンの文字だけは、次に開いたときのために整えておく
  renderFilters();
  renderFavorites();
  document.getElementById("search-placeholder-main").textContent = ui[currentLang].searchPlaceholder;
  document.getElementById("search-placeholder-example").textContent = ui[currentLang].searchExample;
  searchInput.setAttribute("aria-label", ui[currentLang].searchPlaceholder.replace("🔍 ", ""));

  entries.forEach((entry, idx) => {
    const { shop, marker, item } = entry;
    const name = pick(shop.name);
    const address = pick(shop.address);
    // 特徴(feature)が書かれているお店だけ、特徴の行を出す
    const feature = pick(shop.feature);
    // 取り扱い料理(dishes が書かれているお店だけ)。いまは、すべてのお店が「ベトナム料理」
    const dishText = (shop.dishes || []).map(dishLabel).join("・");

    // ポップアップ: 店名と ♡・Tips件数・レビュー件数・住所・(特徴)・「詳細を見る」ボタン
    //   料理カテゴリー(dishText)は、一覧のカードには出すが、ポップアップには出さない
    marker.setPopupContent(
      `<div class="popup-title"><strong>${name}</strong>${favButtonHtml(entry, idx)}</div>` +
        `<div class="popup-meta">` +
        `<span class="popup-tips">💡 ${ui[currentLang].statTips} <strong>${tipsCountText(entry)}</strong></span>` +
        `<span class="popup-reviews">⭐ ${ui[currentLang].reviewsTitle} <strong>${reviewCountText(entry)}</strong></span>` +
        `</div>${address}` +
        (feature ? `<br>${feature}` : "") +
        `<div class="popup-buttons"><a class="detail-link" href="${esc(shopUrl(shop.id))}">${ui[currentLang].detailLink}</a></div>`
    );

    // 一覧のカード: 左に画像、右に「店名・エリア・主な料理」(住所・価格帯・営業時間は、地図のポップアップに出る)
    const areaText = pick(shop.area);
    const credit = typeof shop.imageCredit === "string" ? shop.imageCredit.trim() : "";
    const image = getShopImage(shop);
    item.innerHTML =
      `<div class="shop-card">` +
      `<div class="shop-thumb-wrap"><img class="shop-thumb" width="88" height="88" loading="lazy" alt="">` +
      (credit && !image.isDefault ? `<span class="thumb-credit"></span>` : "") +
      `</div>` +
      `<div class="shop-body">` +
      `<div class="shop-head"><div class="shop-name"><a class="shop-link" href="${esc(shopUrl(shop.id))}">${name}</a></div>` +
      `<div class="card-actions">${mapButtonHtml(idx)}${favButtonHtml(entry, idx)}</div></div>` +
      (areaText ? `<div class="shop-line shop-area">📍 ${areaText}</div>` : "") +
      (dishText ? `<div class="shop-line shop-dishes">🍜 ${dishText}</div>` : "") +
      (feature ? `<div class="shop-line shop-feature">${feature}</div>` : "") +
      `</div></div>`;

    // 画像は、文字として埋め込まず、あとから設定する(画像の名前などに、変わった文字が入っても安全にするため)
    const img = item.querySelector(".shop-thumb");
    img.src = image.src;
    img.alt = image.isDefault ? ui[currentLang].noPhoto : name;
    if (!image.isDefault && credit) {
      item.querySelector(".thumb-credit").textContent = credit; // クレジット(画像の下に小さく出る)
      const source = typeof shop.imageSource === "string" ? shop.imageSource.trim() : "";
      item.querySelector(".shop-thumb-wrap").title = source ? `${credit} / ${source}` : credit;
    }
  });

  renderShopList(); // 都道府県・エリアの見出しの文字(と、店舗カードの並び)を、選ばれた言語で作り直す

  // 詳細ページを表示中なら、選ばれた言語で作り直す(detail.js の関数)
  if (currentShopId !== null && typeof renderDetail === "function") renderDetail();

  // 固定ページ(利用規約など)を表示中なら、選ばれた言語で作り直す(detail.js の関数)
  if (document.body.classList.contains("view-content-page") && typeof renderContentPage === "function") renderContentPage();

  // フッターの3つのリンクの文字も、選ばれた言語のものに書き換える
  document.getElementById("footer-link-terms").textContent = ui[currentLang].termsPageTitle;
  document.getElementById("footer-link-privacy").textContent = ui[currentLang].privacyPageTitle;
  document.getElementById("footer-link-about").textContent = ui[currentLang].aboutPageTitle;

  // ヘッダーのログイン表示も、選ばれた言語で書き換える(auth.js の関数。まだ読み込まれていなければ、何もしない)
  if (typeof renderAuth === "function") renderAuth();
}

// 言語の選択が変わったら、文字を書き換える
document.getElementById("lang-select").addEventListener("change", (event) => {
  currentLang = event.target.value;
  showTexts();
  updatePhotoLabels(); // 写真つきの札の店名も、選んだ言語に
});

showTexts();

// 7. 全部のお店のピンが見える範囲に、地図の表示を合わせる
//   ※ ホームから始まったとき(地図が隠れているとき)は、ここでは合わせない。隠れた地図で動き(アニメーション)を始めると、
//     終わらないまま止まってしまい、あとで地図を開いても位置を合わせられなくなるため(地図を開いたときに合わせる。detail.js)
if (map.getContainer().offsetWidth > 0) {
  map.fitBounds(restaurants.map((shop) => [shop.lat, shop.lng]), {
    padding: [40, 40],
  });
}


// トップ画像(管理者が選んだ投稿写真)を読み終えたら、いま出ている画像を差し替える
// 地図のピン: トップ画像が登録されたお店は、写真つきの札を出す(変わったお店だけ、作り直す。言語が変わったら店名も)
function updatePhotoLabels() {
  entries.forEach((entry) => {
    const cover = window.shopCovers && window.shopCovers.get(entry.shop.id);
    const key = cover ? cover.secure_url + "|" + currentLang : "";
    if ((entry.photoLabel || "") === key) return;
    entry.photoLabel = key;
    if (entry.marker && typeof entry.marker.setIcon === "function") entry.marker.setIcon(createShopIcon(entry.shop, true));
  });
}
function refreshShopImages() {
  updatePhotoLabels();
  entries.forEach((entry) => {
    const img = entry.item && entry.item.querySelector(".shop-thumb");
    if (!img) return;
    const image = getShopImage(entry.shop);
    if (img.getAttribute("src") !== image.src) {
      img.dataset.fallback = "";
      img.src = image.src;
      img.alt = image.isDefault ? ui[currentLang].noPhoto : pick(entry.shop.name);
    }
  });
  if (typeof scanOverlayList !== "undefined" && scanOverlayList) {
    scanOverlayList.querySelectorAll(".scan-overlay-item[data-idx]").forEach((li) => {
      const entry = entries[Number(li.dataset.idx)];
      if (entry) setScanOverlayImage(li.querySelector(".scan-overlay-thumb"), entry);
    });
  }
  if (document.body.classList.contains("view-home") && typeof renderHomeMode === "function") renderHomeMode();
  if (currentShopId !== null && typeof refreshDetailHero === "function") refreshDetailHero();
}
window.addEventListener("shop-covers-ready", refreshShopImages);

// 文字のコピー: 地図の吹き出し・一覧のカードの中で文字を選び始めたら、選ぶ範囲をその中だけにとどめる
//   (選択の端を引っぱったとき、ヘッダーや地図・ボタンの文字までコピーされてしまわないように)
(function keepSelectionInside() {
  const BOX = ".leaflet-popup-content, .scan-overlay-body, .shop-body";
  const boxOf = (node) => {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    return el ? el.closest(BOX) : null;
  };
  let fixing = false;
  document.addEventListener("selectionchange", () => {
    if (fixing) return;
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return;
    const box = boxOf(sel.anchorNode);
    if (!box || boxOf(sel.focusNode) === box) return;
    // 選択の向き(前へ広げたか、後ろへ広げたか)に合わせて、箱の最初 / 最後で止める
    const backward = sel.anchorNode.compareDocumentPosition(sel.focusNode) & Node.DOCUMENT_POSITION_PRECEDING;
    fixing = true;
    try {
      sel.setBaseAndExtent(sel.anchorNode, sel.anchorOffset, box, backward ? 0 : box.childNodes.length);
    } catch (e) {
      // 選択を直せないときは、そのままにする
    }
    setTimeout(() => (fixing = false), 0);
  });
})();

// 文字を入力している間(スマホでキーボードが出ている間)は、画面の下のタブ(ホーム・地図・アカウント)を隠す
//   (キーボードの上にタブが浮いて出てきて、入力のじゃまにならないように)
(function hideTabsWhileTyping() {
  const isTextField = (el) =>
    el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|file|range|color)$/i.test(el.type)));
  let timer = null;
  document.addEventListener("focusin", (event) => {
    if (!isTextField(event.target) || !window.matchMedia("(max-width: 600px)").matches) return;
    clearTimeout(timer);
    document.body.classList.add("is-typing");
  });
  document.addEventListener("focusout", () => {
    clearTimeout(timer);
    // 次の入力欄へ移るときに、タブが一瞬出てブレないよう、少し待ってから戻す
    timer = setTimeout(() => {
      if (!isTextField(document.activeElement)) document.body.classList.remove("is-typing");
    }, 150);
  });
})();

// スマホ: ホーム・アカウントなど(地図以外の、ホームの場所に出る画面)では、2本指で画面を拡大できないようにする
//   ・地図の画面・お店のページは、これまで通り(地図は、地図の中で拡大・縮小する)
//   ・iPhone は、ページの設定(viewport)だけでは指での拡大を止められないので、2本指の操作をここで止める
// スマホ(特に iPhone): 2回続けてタップしたときの「画面の拡大」を、地図以外では止める
//   ・CSS の touch-action: manipulation だけでは、iPhone で、まれに拡大されてしまうことがあるため、
//     「前のタップから 350ms 以内に、ほぼ同じ場所をもう一度タップした」ときだけ、2回目のタップの拡大を止める
//   ・地図(2回タップで地図が拡大する)・写真の拡大表示・入力欄の中は、対象外(今まで通り)
(function blockDoubleTapZoom() {
  const SKIP = "#map, #map-wrap, #detail-map, .pv, input, textarea, select, [contenteditable]";
  let last = { t: 0, x: 0, y: 0 };
  document.addEventListener(
    "touchend",
    (event) => {
      if (event.touches.length > 0 || event.changedTouches.length !== 1) return;
      const touch = event.changedTouches[0];
      const now = Date.now();
      const quick = now - last.t < 350 && Math.abs(touch.clientX - last.x) < 40 && Math.abs(touch.clientY - last.y) < 40;
      last = { t: now, x: touch.clientX, y: touch.clientY };
      if (!quick) return;
      const target = event.target && event.target.closest ? event.target : null;
      if (target && target.closest(SKIP)) return;
      event.preventDefault(); // 2回目のタップでの拡大を止める(1回目のタップは、いつも通り押せる)
      last.t = 0; // 3回続けてタップしたときに、3回目まで止めないように
    },
    { passive: false }
  );
})();

(function blockPinchOnHome() {
  const meta = document.querySelector('meta[name="viewport"]');
  const base = meta ? meta.getAttribute("content") : "";
  const inHome = () => document.body.classList.contains("view-home");
  // Android など: ホームにいる間だけ、ページの設定で拡大を止める
  const syncMeta = () => {
    if (!meta) return;
    const want = inHome() ? "width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" : base;
    if (meta.getAttribute("content") !== want) meta.setAttribute("content", want);
  };
  new MutationObserver(syncMeta).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  syncMeta();
  // iPhone(Safari): 2本指のつまむ操作を止める
  //   ・ただし、すでに拡大されてしまっているときは止めない(指で縮めて、元に戻せるように)
  const zoomed = () => !!(window.visualViewport && window.visualViewport.scale > 1.01);
  document.addEventListener(
    "touchmove",
    (event) => {
      if (event.touches.length > 1 && inHome() && !zoomed()) event.preventDefault();
    },
    { passive: false }
  );
  ["gesturestart", "gesturechange"].forEach((name) =>
    document.addEventListener(name, (event) => {
      if (inHome() && !zoomed()) event.preventDefault();
    })
  );
})();

// スマホ: ホーム・アカウントの画面で、画面が勝手に拡大されたままになったら、元の大きさ(等倍)に戻す
//   ・お店のページや地図などから拡大したまま戻ってきたとき、何かの拍子に拡大されたときなどに起きる
//   ・ページの設定(viewport)を一度書きかえると、ブラウザが拡大を元に戻す。ホーム・アカウント以外の画面は、何もしない
(function resetZoomOnHome() {
  const vv = window.visualViewport;
  const meta = document.querySelector('meta[name="viewport"]');
  if (!vv || !meta) return;
  const isTarget = () => {
    const c = document.body.classList;
    return c.contains("view-home") && (c.contains("is-home-top") || c.contains("is-account-view"));
  };
  let timer = null;
  const reset = () => {
    if (!isTarget() || vv.scale <= 1.01) return;
    const now = meta.getAttribute("content");
    // いったん別の内容にしてから、元に戻す(同じ内容のままだと、ブラウザが読み直さないため)
    meta.setAttribute("content", "width=device-width, initial-scale=1.0, maximum-scale=1.0, minimum-scale=1.0");
    requestAnimationFrame(() => requestAnimationFrame(() => meta.setAttribute("content", now)));
  };
  // 指を離してから少し待って確かめる(指で操作している途中には戻さない)
  const later = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(reset, ms);
  };
  vv.addEventListener("resize", () => later(400));
  document.addEventListener("touchend", (event) => {
    if (event.touches.length === 0) later(400);
  });
  new MutationObserver(() => later(50)).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("pageshow", () => later(50));
  window.addEventListener("orientationchange", () => later(400));
})();

// 地図を引いて(広い範囲を)見ているときは、写真つきの札を隠す(札どうしが重なって、見えにくくならないように)
//   一覧の地図のズーム14以上(駅のまわりが見えるくらい)で出す
const PHOTO_LABEL_MIN_ZOOM = 14;
function syncPhotoLabelZoom() {
  map.getContainer().classList.toggle("hide-photo-labels", map.getZoom() < PHOTO_LABEL_MIN_ZOOM);
}
map.on("zoomend", syncPhotoLabelZoom);
syncPhotoLabelZoom();

// 写真つきの札どうしが重ならないようにする
//   ・画面に出ている札を上から順に見て、すでに出した札と重なる札は隠す(ピンは、そのまま出す)
//   ・ほかのお店のピンが すぐ近くにあって札と重なるときは、隠す前に、札を少し上や横にずらして出せないか試す
//     (同じビル・となりのビルにお店が2つあるときも、写真の札が消えないように)
//   ・地図を動かす・拡大する・お店の絞り込みが変わるたびに、置き直す(拡大すると、隠れていた札も出てくる)
function layoutPhotoLabels() {
  const box = map.getContainer();
  if (box.classList.contains("hide-photo-labels")) return;
  const labels = [...box.querySelectorAll(".shop-photo-label")];
  labels.forEach((el) => {
    el.classList.remove("is-overlapped");
    el.style.removeProperty("--lbl-dx");
    el.style.removeProperty("--lbl-dy");
  });
  // お店のピンは、いつも見えるようにする(札がほかのお店のピンに重なるときも、札のほうをずらすか隠す)
  const pins = [...box.querySelectorAll(".shop-pin")].map((pin) => ({ pin, r: pin.getBoundingClientRect() })).filter((x) => x.r.width > 0);
  const shown = [];
  const PAD = 4; // 札と札のあいだに、少しすき間をあける
  const MAX_LIFT = 28; // 上にずらすのは、ここまで(離れすぎると、どのピンの札か分かりにくくなる)
  const meet = (r, s, pad) => r.left < s.right + pad && r.right + pad > s.left && r.top < s.bottom + pad && r.bottom + pad > s.top;
  labels
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter((x) => x.r.width > 0)
    .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
    .forEach(({ el, r }) => {
      const own = el.parentElement && el.parentElement.querySelector(".shop-pin");
      const others = pins.filter((x) => x.pin !== own);
      const hitAt = (dx, dy) => {
        const m = { left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy };
        return shown.some((s) => meet(m, s, PAD)) || others.some((x) => meet(m, x.r, 0));
      };
      // 試す位置: そのまま → 上へ → 右・左へ(札の端が、自分のピンの上に残るくらいまで) → 斜め上
      const lift = Math.ceil(Math.max(0, ...others.filter((x) => meet(r, x.r, 0)).map((x) => r.bottom - x.r.top + 3)));
      const side = Math.max(0, Math.floor(r.width / 2 - 24));
      const tries = [[0, 0]];
      if (lift > 0 && lift <= MAX_LIFT) tries.push([0, -lift]);
      if (side > 0) tries.push([side, 0], [-side, 0]);
      if (side > 0 && lift > 0 && lift <= MAX_LIFT) tries.push([side, -lift], [-side, -lift]);
      const ok = tries.find(([dx, dy]) => !hitAt(dx, dy));
      if (!ok) {
        el.classList.add("is-overlapped");
        return;
      }
      const [dx, dy] = ok;
      if (dx) el.style.setProperty("--lbl-dx", dx + "px");
      if (dy) el.style.setProperty("--lbl-dy", dy + "px");
      shown.push({ left: r.left + dx, right: r.right + dx, top: r.top + dy, bottom: r.bottom + dy });
    });
}
var photoLabelTimer = null; // var: 読み込みの途中(renderFilters)から呼ばれても、エラーにならないように
function schedulePhotoLabelLayout() {
  clearTimeout(photoLabelTimer);
  // ピン(まとめ表示)の出し入れが終わってから、置き直す
  photoLabelTimer = setTimeout(() => requestAnimationFrame(layoutPhotoLabels), 120);
}
map.on("moveend zoomend", schedulePhotoLabelLayout);
window.addEventListener("resize", schedulePhotoLabelLayout);
window.addEventListener("shop-covers-ready", schedulePhotoLabelLayout);
