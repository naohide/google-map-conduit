# Google Map Conduit

Google Maps上にThree.jsで3Dガス導管を描画するChrome Extension

## 機能

- **座標取得**: Google MapsのURLから緯度・経度・ズームレベルを自動取得
- **パイプライン描画**: GeoJSON形式のガス導管データをThree.jsで3D描画
- **リアルタイム追従**: マップのスクロール・ズームに追従して描画を更新
- **圧力別カラーリング**: 高圧（赤）、中圧（オレンジ）、低圧（緑）で色分け

## アーキテクチャ

```
Google Maps (DOM)
   ↓ URL解析・座標取得
Content Script (content.js)
   ↓ メッセージ通信
Background Service Worker (background.js)
   ↓ JSONデータ読み込み
data/pipelines.json (GeoJSONデータ)
   ↓
Three.js Overlay (three-overlay.js)
   ↓ WebGL描画
Canvas上に3Dパイプライン表示
```

## セットアップ

### 1. 依存関係のインストール

```bash
npm install
```

### 2. ビルド

```bash
# 開発用（ウォッチモード）
npm run dev

# 本番用
npm run build
```

### 3. Chromeに拡張機能をロード

1. Chrome で `chrome://extensions/` を開く
2. 「デベロッパーモード」を有効にする
3. 「パッケージ化されていない拡張機能を読み込む」をクリック
4. `dist` フォルダを選択

## 使い方

1. Google Maps（https://www.google.com/maps または https://www.google.co.jp/maps）を開く
2. 拡張機能のアイコンをクリックしてポップアップを表示
3. マップ上にパイプラインが描画される
4. マップをスクロール・ズームすると描画も追従

## ファイル構成

```
google-map-conduit/
├── src/
│   ├── content.js       # コンテンツスクリプト（座標取得・オーバーレイ管理）
│   ├── three-overlay.js # Three.js描画モジュール
│   ├── background.js    # Service Worker（データ読み込み）
│   ├── popup.html       # ポップアップUI
│   ├── popup.js         # ポップアップロジック
│   └── content.css      # オーバーレイスタイル
├── data/
│   └── pipelines.json   # ガス導管GeoJSONデータ
├── icons/               # 拡張機能アイコン
├── manifest.json        # Chrome Extension設定
├── webpack.config.js    # Webpack設定
└── package.json
```

## GeoJSONデータ形式

```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "properties": {
        "pipeline_id": 1,
        "name": "Main Line A",
        "pipe_diameter_mm": 200,
        "pipe_material": "Steel",
        "pressure_class": "High"  // High, Medium, Low
      },
      "geometry": {
        "type": "LineString",
        "coordinates": [
          [経度, 緯度, 標高],
          [139.70000, 35.69000, 15.0],
          ...
        ]
      }
    }
  ]
}
```

### プロパティ

| プロパティ | 説明 | 値の例 |
|-----------|------|--------|
| `pipeline_id` | パイプラインID | `1` |
| `name` | パイプライン名 | `"Main Line A"` |
| `pipe_diameter_mm` | パイプ径（mm） | `200` |
| `pipe_material` | 材質 | `"Steel"`, `"PE"`, `"PVC"` |
| `pressure_class` | 圧力クラス | `"High"`, `"Medium"`, `"Low"` |

## 座標取得の仕組み

Google MapsのURLから座標を抽出：

```
https://www.google.com/maps/@35.6895,139.6917,14z
                              ↑       ↑      ↑
                              緯度    経度   ズーム
```

対応フォーマット：
- `@lat,lng,zoomz` - 2D表示
- `@lat,lng,altitudem` - 高度指定
- `@lat,lng,alt,tilt,heading` - 3D表示

## 開発

### 開発モード

```bash
npm run dev
```

ファイル変更を監視し、自動的に再ビルドします。

### クリーンビルド

```bash
npm run clean
npm run build
```

## 今後の拡張

- [ ] 外部APIからのデータ取得
- [ ] クリック時のパイプライン情報表示
- [ ] フィルタリング機能（圧力別・材質別）
- [ ] ヒートマップ表示
- [ ] 3Dビュー対応（tilt/heading連動）

## 技術スタック

- **Three.js**: 3Dグラフィックス描画
- **Webpack**: バンドラー
- **Chrome Extensions Manifest V3**: 拡張機能仕様

## ライセンス

MIT
