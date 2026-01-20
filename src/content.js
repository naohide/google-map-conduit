/**
 * Content Script - Google Maps上でThree.jsオーバーレイを初期化
 * - マップの座標・ズーム取得
 * - パイプラインデータの描画
 */

import { ThreeOverlay } from './three-overlay';

class GoogleMapConduit {
  constructor() {
    this.overlay = null;
    this.isEnabled = true;
    this.mapCanvas = null;
    this.mapContainer = null;
    this.observer = null;
    this.retryCount = 0;
    this.maxRetries = 10;

    // マップの状態
    this.mapState = {
      center: null,
      zoom: null,
      bounds: null,
      tilt: 0,
      heading: 0
    };

    // Street Viewの状態
    this.streetViewState = {
      isActive: false,
      position: null,
      heading: 0,      // 向いている方向 (0-360度, 0=北)
      pitch: 0,        // 上下の角度 (-90〜90度)
      fov: 75,         // 視野角
      // 変更検出用
      _lastHeading: null,
      _lastPitch: null,
      _lastFov: null
    };

    // パイプラインデータ
    this.pipelineData = null;

    // 座標取得のインターバル
    this.coordUpdateInterval = null;
  }

  /**
   * 初期化
   */
  init() {
    console.log('[GoogleMapConduit] Initializing...');

    // メッセージリスナー設定（先に設定）
    this.setupMessageListener();

    // URL監視（マップ座標はURLに含まれることが多い）
    this.startCoordinateTracking();

    // Google Mapsのキャンバス/コンテナを探す
    this.findMapContainer();

    // DOMの変更を監視（SPAナビゲーション対応）
    this.observeDOM();
  }

  /**
   * Google Mapsのマップコンテナを検索
   */
  findMapContainer() {
    // キャンバスを探す（複数のセレクタを試す）
    const canvasSelectors = [
      'canvas.widget-scene-canvas',
      '#scene canvas',
      '.widget-scene canvas',
      'canvas[data-show="true"]',
      '#scene-canvas',
      'canvas[style*="cursor"]',
      '#pane canvas',
      'div[role="presentation"] canvas'
    ];

    for (const selector of canvasSelectors) {
      const canvas = document.querySelector(selector);
      if (canvas) {
        this.mapCanvas = canvas;
        this.mapContainer = canvas.parentElement;
        console.log('[GoogleMapConduit] Found map canvas:', selector);
        this.initOverlay();
        return;
      }
    }

    // キャンバスが見つからない場合、マップコンテナを探す
    const containerSelectors = [
      '#scene',
      '.widget-scene',
      '#pane',
      'div[aria-label*="Map"]',
      'div[aria-label*="地図"]',
      '#content-container',
      '#omnibox-singlebox'
    ];

    for (const selector of containerSelectors) {
      const container = document.querySelector(selector);
      if (container) {
        // コンテナ内のキャンバスを探す
        const canvas = container.querySelector('canvas');
        if (canvas) {
          this.mapCanvas = canvas;
          this.mapContainer = container;
          console.log('[GoogleMapConduit] Found canvas in container:', selector);
          this.initOverlay();
          return;
        }
      }
    }

    // 最後の手段: 全てのキャンバスをチェック
    const allCanvases = document.querySelectorAll('canvas');
    for (const canvas of allCanvases) {
      // 大きなキャンバス（マップらしいもの）を探す
      if (canvas.width > 300 && canvas.height > 200) {
        this.mapCanvas = canvas;
        this.mapContainer = canvas.parentElement;
        console.log('[GoogleMapConduit] Found large canvas:', canvas.width, 'x', canvas.height);
        this.initOverlay();
        return;
      }
    }

    // フォールバック: #content または body を使用
    this.retryCount++;
    if (this.retryCount >= this.maxRetries) {
      console.log('[GoogleMapConduit] Using fallback container');
      this.mapContainer = document.querySelector('#content') || document.body;
      // ダミーのキャンバス情報を設定
      this.mapCanvas = {
        clientWidth: window.innerWidth,
        clientHeight: window.innerHeight,
        parentElement: this.mapContainer
      };
      this.initOverlay();
      return;
    }

    console.log('[GoogleMapConduit] Container not found, retry', this.retryCount, '/', this.maxRetries);
    setTimeout(() => this.findMapContainer(), 1000);
  }

  /**
   * Three.jsオーバーレイを初期化
   */
  async initOverlay() {
    if (this.overlay) {
      this.overlay.dispose();
    }

    const container = this.createOverlayContainer();
    this.overlay = new ThreeOverlay(container, this.mapCanvas);

    // 初回の座標取得を確実に行う
    this.updateMapCoordinates();

    // 座標が取得できていない場合、少し待ってからリトライ
    if (!this.mapState.center) {
      console.log('[GoogleMapConduit] Waiting for coordinates...');
      await new Promise(resolve => setTimeout(resolve, 500));
      this.updateMapCoordinates();
    }

    // それでも取得できない場合、デフォルト座標を使用（東京・新宿付近）
    if (!this.mapState.center) {
      console.log('[GoogleMapConduit] Using default coordinates');
      this.mapState.center = { lat: 35.6850, lng: 139.7000 };
      this.mapState.zoom = 15;
      this.mapState.bounds = this.calculateBounds({ lat: 35.6850, lng: 139.7000, zoom: 15 });
    }

    // オーバーレイに現在のマップ状態を設定
    this.overlay.updateMapState(this.mapState);

    // パイプラインデータを読み込んで描画
    await this.loadAndDrawPipelines();

    this.overlay.start();
    console.log('[GoogleMapConduit] Overlay initialized with state:', this.mapState);
  }

  /**
   * オーバーレイ用のコンテナ要素を作成
   */
  createOverlayContainer() {
    const existing = document.getElementById('three-overlay-container');
    if (existing) {
      existing.remove();
    }

    const container = document.createElement('div');
    container.id = 'three-overlay-container';

    // マップコンテナまたはbodyに挿入
    const parent = this.mapContainer || this.mapCanvas?.parentElement || document.body;

    // parentがbodyの場合は固定位置で表示
    if (parent === document.body) {
      container.style.position = 'fixed';
      container.style.top = '0';
      container.style.left = '0';
      container.style.width = '100vw';
      container.style.height = '100vh';
    }

    parent.appendChild(container);

    return container;
  }

  /**
   * 座標追跡を開始
   */
  startCoordinateTracking() {
    // 初回取得
    this.updateMapCoordinates();

    // 定期的に座標を更新（100ms間隔）
    this.coordUpdateInterval = setInterval(() => {
      this.updateMapCoordinates();
    }, 100);

    // URLの変更を監視
    this.observeUrlChanges();
  }

  /**
   * マップ座標を更新
   */
  updateMapCoordinates() {
    const coords = this.extractCoordinatesFromUrl();

    if (coords) {
      // マップ位置の変更チェック
      const mapPositionChanged =
        this.mapState.center?.lat !== coords.lat ||
        this.mapState.center?.lng !== coords.lng ||
        this.mapState.zoom !== coords.zoom;

      // Street View状態の変更チェック（heading/pitch/fovも含む）
      const streetViewChanged = this.streetViewState.isActive && (
        this.streetViewState.heading !== this.streetViewState._lastHeading ||
        this.streetViewState.pitch !== this.streetViewState._lastPitch ||
        this.streetViewState.fov !== this.streetViewState._lastFov
      );

      // 前回の値を記録
      if (this.streetViewState.isActive) {
        this.streetViewState._lastHeading = this.streetViewState.heading;
        this.streetViewState._lastPitch = this.streetViewState.pitch;
        this.streetViewState._lastFov = this.streetViewState.fov;
      }

      const hasChanged = mapPositionChanged || streetViewChanged;

      if (hasChanged) {
        this.mapState.center = { lat: coords.lat, lng: coords.lng };
        this.mapState.zoom = coords.zoom;
        this.mapState.tilt = coords.tilt || 0;
        this.mapState.heading = coords.heading || 0;

        // bounds を計算
        this.mapState.bounds = this.calculateBounds(coords);

        // オーバーレイに通知
        if (this.overlay) {
          if (this.streetViewState.isActive) {
            // Street Viewモード：カメラの向きを更新
            this.overlay.updateStreetViewState(this.streetViewState);
          } else {
            // マップモード
            this.overlay.updateMapState(this.mapState);
          }
        }

        // Background に通知（デバッグ用ログは削減）
        if (mapPositionChanged) {
          console.log('[GoogleMapConduit] Map state updated:', this.mapState);
          chrome.runtime.sendMessage({
            type: 'MAP_VIEW_CHANGED',
            center: this.mapState.center,
            zoom: this.mapState.zoom,
            bounds: this.mapState.bounds
          }).catch(() => {}); // エラー無視
        }
      }
    }
  }

  /**
   * URLから座標を抽出
   * Google Maps URLフォーマット: @lat,lng,zoom(z|m)
   * 例: @35.6895,139.6917,14z または @35.6895,139.6917,1000m
   * Street View: @35.6895,139.6917,3a,75y,90h,90t
   */
  extractCoordinatesFromUrl() {
    const url = window.location.href;

    // Street View パターンを先にチェック
    // @lat,lng,3a,FOVy,HEADINGh,PITCHt
    const streetViewPattern = /@(-?\d+\.?\d*),(-?\d+\.?\d*),3a,(\d+\.?\d*)y,(-?\d+\.?\d*)h,(\d+\.?\d*)t/;
    const streetViewMatch = url.match(streetViewPattern);

    if (streetViewMatch) {
      const lat = parseFloat(streetViewMatch[1]);
      const lng = parseFloat(streetViewMatch[2]);
      const fov = parseFloat(streetViewMatch[3]);
      const heading = parseFloat(streetViewMatch[4]);
      // Google Street View の t 値: 90=水平, >90=上を見る, <90=下を見る
      // pitch: 正=上を見る, 負=下を見る
      const tValue = parseFloat(streetViewMatch[5]);
      const pitch = tValue - 90;

      // Street View状態を更新
      this.streetViewState = {
        isActive: true,
        position: { lat, lng },
        heading: heading,
        pitch: pitch,
        fov: fov
      };

      console.log('[GoogleMapConduit] Street View detected:', this.streetViewState);

      return {
        lat: lat,
        lng: lng,
        zoom: 21, // Street Viewは最大ズーム相当
        isStreetView: true
      };
    }

    // Street Viewでない場合はフラグをリセット
    this.streetViewState.isActive = false;

    // @lat,lng,zoomz または @lat,lng,zoom(a|m),tilt,heading のパターン
    const patterns = [
      // 標準の2D表示: @35.6895,139.6917,14z
      /@(-?\d+\.?\d*),(-?\d+\.?\d*),(\d+\.?\d*)z/,
      // 3D表示: @35.6895,139.6917,1000a,45y,90h
      /@(-?\d+\.?\d*),(-?\d+\.?\d*),(\d+\.?\d*)a,(\d+\.?\d*)y,(-?\d+\.?\d*)h/,
      // 別のフォーマット
      /@(-?\d+\.?\d*),(-?\d+\.?\d*),(\d+\.?\d*)m/
    ];

    for (const pattern of patterns) {
      const match = url.match(pattern);
      if (match) {
        const result = {
          lat: parseFloat(match[1]),
          lng: parseFloat(match[2]),
          zoom: this.altitudeToZoom(parseFloat(match[3]), url),
          isStreetView: false
        };

        // 3Dビューの場合
        if (match.length > 4) {
          result.tilt = parseFloat(match[4]) || 0;
          result.heading = parseFloat(match[5]) || 0;
        }

        return result;
      }
    }

    return null;
  }

  /**
   * 高度/メートルからズームレベルを推定
   */
  altitudeToZoom(value, url) {
    if (url.includes('z')) {
      return value; // すでにズームレベル
    }
    // メートルや高度からズームを推定
    // 概算: zoom ≈ 20 - log2(altitude / 500)
    if (value > 100) {
      return Math.max(1, Math.min(21, 20 - Math.log2(value / 500)));
    }
    return value;
  }

  /**
   * center と zoom から bounds を計算
   */
  calculateBounds(coords) {
    const { lat, lng, zoom } = coords;

    // ズームレベルから表示範囲を推定（概算）
    // 1ピクセルあたりの度数 ≈ 360 / (256 * 2^zoom)
    const degreesPerPixel = 360 / (256 * Math.pow(2, zoom));

    // 画面サイズを取得
    const width = this.mapCanvas?.clientWidth || window.innerWidth;
    const height = this.mapCanvas?.clientHeight || window.innerHeight;

    const latSpan = degreesPerPixel * height;
    const lngSpan = degreesPerPixel * width;

    return {
      north: lat + latSpan / 2,
      south: lat - latSpan / 2,
      east: lng + lngSpan / 2,
      west: lng - lngSpan / 2
    };
  }

  /**
   * URL変更を監視
   */
  observeUrlChanges() {
    // pushState/replaceStateをフック
    const originalPushState = history.pushState;
    const originalReplaceState = history.replaceState;

    history.pushState = (...args) => {
      originalPushState.apply(history, args);
      this.handleUrlChange();
    };

    history.replaceState = (...args) => {
      originalReplaceState.apply(history, args);
      this.handleUrlChange();
    };

    // popstateイベント
    window.addEventListener('popstate', () => {
      this.handleUrlChange();
    });
  }

  /**
   * URL変更時の処理
   */
  handleUrlChange() {
    this.updateMapCoordinates();
  }

  /**
   * パイプラインデータを読み込んで描画
   */
  async loadAndDrawPipelines() {
    try {
      // Background からパイプラインデータを取得
      const response = await chrome.runtime.sendMessage({
        type: 'GET_PIPELINE_DATA',
        bounds: this.mapState.bounds
      });

      if (response && response.success) {
        this.pipelineData = response.data;
        console.log('[GoogleMapConduit] Pipeline data loaded:', this.pipelineData.features.length, 'features');

        // Three.js で描画
        if (this.overlay) {
          this.overlay.drawPipelines(this.pipelineData);
        }
      } else {
        console.error('[GoogleMapConduit] Failed to load pipeline data:', response?.error);
      }
    } catch (error) {
      console.error('[GoogleMapConduit] Error loading pipeline data:', error);
    }
  }

  /**
   * DOM変更の監視
   */
  observeDOM() {
    this.observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'childList') {
          const addedCanvas = Array.from(mutation.addedNodes).find(
            node => node.tagName === 'CANVAS'
          );
          if (addedCanvas && !this.mapCanvas) {
            console.log('[GoogleMapConduit] New canvas detected');
            setTimeout(() => this.findMapContainer(), 500);
          }
        }
      }
    });

    this.observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  /**
   * メッセージリスナー設定
   */
  setupMessageListener() {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      console.log('[GoogleMapConduit] Message received:', message);

      switch (message.type) {
        case 'TOGGLE_OVERLAY':
          this.toggleOverlay();
          sendResponse({ success: true, enabled: this.isEnabled });
          break;

        case 'RELOAD_PIPELINES':
          this.loadAndDrawPipelines();
          sendResponse({ success: true });
          break;

        case 'GET_STATUS':
          sendResponse({
            enabled: this.isEnabled,
            hasOverlay: !!this.overlay,
            hasCanvas: !!this.mapCanvas,
            mapState: this.mapState,
            streetViewState: this.streetViewState,
            pipelineCount: this.pipelineData?.features?.length || 0
          });
          break;

        default:
          sendResponse({ success: false, error: 'Unknown message type' });
      }

      return true;
    });
  }

  /**
   * オーバーレイの表示/非表示を切り替え
   */
  toggleOverlay() {
    this.isEnabled = !this.isEnabled;

    if (this.overlay) {
      if (this.isEnabled) {
        this.overlay.show();
      } else {
        this.overlay.hide();
      }
    }

    console.log('[GoogleMapConduit] Overlay toggled:', this.isEnabled);
  }

  /**
   * クリーンアップ
   */
  dispose() {
    if (this.coordUpdateInterval) {
      clearInterval(this.coordUpdateInterval);
    }
    if (this.observer) {
      this.observer.disconnect();
    }
    if (this.overlay) {
      this.overlay.dispose();
    }
  }
}

// 初期化
const conduit = new GoogleMapConduit();

if (document.readyState === 'complete') {
  conduit.init();
} else {
  window.addEventListener('load', () => conduit.init());
}
