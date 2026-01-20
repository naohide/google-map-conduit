/**
 * Background Service Worker
 * - パイプラインデータの読み込み
 * - 外部API呼び出し（将来用）
 * - CORS制限の回避
 */

// パイプラインデータをキャッシュ
let pipelineData = null;

/**
 * 拡張機能インストール時
 */
chrome.runtime.onInstalled.addListener(() => {
  console.log('[Background] Google Map Conduit installed');
  loadPipelineData();
});

/**
 * Service Worker起動時
 */
chrome.runtime.onStartup.addListener(() => {
  console.log('[Background] Service worker started');
  loadPipelineData();
});

/**
 * パイプラインデータを読み込む
 */
async function loadPipelineData() {
  try {
    const url = chrome.runtime.getURL('data/pipelines.json');
    const response = await fetch(url);
    pipelineData = await response.json();
    console.log('[Background] Pipeline data loaded:', pipelineData.features.length, 'features');
  } catch (error) {
    console.error('[Background] Failed to load pipeline data:', error);
  }
}

/**
 * メッセージリスナー
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  console.log('[Background] Message received:', message.type);

  switch (message.type) {
    case 'GET_PIPELINE_DATA':
      handleGetPipelineData(message, sendResponse);
      return true; // 非同期レスポンス

    case 'FETCH_EXTERNAL_API':
      handleFetchExternalAPI(message, sendResponse);
      return true; // 非同期レスポンス

    case 'MAP_VIEW_CHANGED':
      handleMapViewChanged(message, sendResponse);
      return true;

    default:
      sendResponse({ success: false, error: 'Unknown message type' });
  }
});

/**
 * パイプラインデータを取得
 */
async function handleGetPipelineData(message, sendResponse) {
  try {
    // データがまだ読み込まれていない場合は読み込む
    if (!pipelineData) {
      await loadPipelineData();
    }

    // bounds（表示範囲）でフィルタリング
    let filteredData = pipelineData;

    if (message.bounds) {
      filteredData = filterByBounds(pipelineData, message.bounds);
    }

    sendResponse({
      success: true,
      data: filteredData
    });
  } catch (error) {
    console.error('[Background] Error getting pipeline data:', error);
    sendResponse({
      success: false,
      error: error.message
    });
  }
}

/**
 * 表示範囲でフィーチャーをフィルタリング
 */
function filterByBounds(data, bounds) {
  if (!data || !data.features) return data;

  const { north, south, east, west } = bounds;

  const filteredFeatures = data.features.filter(feature => {
    const coords = feature.geometry.coordinates;

    // LineStringの場合、いずれかの点が範囲内にあればtrue
    return coords.some(coord => {
      const [lng, lat] = coord;
      return lat >= south && lat <= north && lng >= west && lng <= east;
    });
  });

  return {
    type: 'FeatureCollection',
    features: filteredFeatures
  };
}

/**
 * 外部APIを呼び出す（将来用）
 */
async function handleFetchExternalAPI(message, sendResponse) {
  try {
    const { url, options = {} } = message;

    const response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...options.headers
      }
    });

    const data = await response.json();

    sendResponse({
      success: true,
      data
    });
  } catch (error) {
    console.error('[Background] API fetch error:', error);
    sendResponse({
      success: false,
      error: error.message
    });
  }
}

/**
 * マップビュー変更時の処理
 */
function handleMapViewChanged(message, sendResponse) {
  const { center, zoom, bounds } = message;

  console.log('[Background] Map view changed:', {
    center,
    zoom,
    bounds
  });

  // 必要に応じてデータをプリロードなど
  sendResponse({ success: true });
}

// 初期データ読み込み
loadPipelineData();
