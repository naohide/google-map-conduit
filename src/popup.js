/**
 * Popup Script - 拡張機能のポップアップUI
 */

class PopupController {
  constructor() {
    this.isEnabled = true;
    this.init();
  }

  async init() {
    // UI要素の取得
    this.toggleBtn = document.getElementById('toggle-btn');
    this.statusText = document.getElementById('status-text');
    this.mapStatus = document.getElementById('map-status');
    this.pipelineCount = document.getElementById('pipeline-count');
    this.coordDisplay = document.getElementById('coord-display');
    this.reloadBtn = document.getElementById('reload-btn');

    // イベントリスナーの設定
    this.setupEventListeners();

    // 初期状態の取得
    await this.updateStatus();

    // 定期的にステータスを更新
    setInterval(() => this.updateStatus(), 1000);
  }

  setupEventListeners() {
    // トグルボタン
    this.toggleBtn.addEventListener('click', () => this.toggleOverlay());

    // リロードボタン
    this.reloadBtn.addEventListener('click', () => this.reloadPipelines());
  }

  /**
   * アクティブなタブにメッセージを送信
   */
  async sendMessage(message) {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

      if (!tab) {
        console.error('No active tab found');
        return null;
      }

      // Google Mapsページかチェック
      if (!this.isGoogleMapsTab(tab.url)) {
        this.showNotOnMapsMessage();
        return null;
      }

      const response = await chrome.tabs.sendMessage(tab.id, message);
      return response;
    } catch (error) {
      console.error('Failed to send message:', error);
      return null;
    }
  }

  /**
   * Google MapsのURLかチェック
   */
  isGoogleMapsTab(url) {
    if (!url) return false;
    return url.includes('google.com/maps') ||
           url.includes('google.co.jp/maps') ||
           url.includes('maps.google.com');
  }

  /**
   * ステータスを更新
   */
  async updateStatus() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab || !this.isGoogleMapsTab(tab.url)) {
      this.statusText.textContent = '無効';
      this.statusText.className = 'status-value inactive';
      this.mapStatus.textContent = '非対応ページ';
      this.mapStatus.className = 'status-value inactive';
      this.pipelineCount.textContent = '-';
      this.coordDisplay.innerHTML = 'Google Mapsを開いてください';
      this.toggleBtn.disabled = true;
      this.toggleBtn.classList.remove('enabled');
      this.toggleBtn.classList.add('disabled');
      return;
    }

    const response = await this.sendMessage({ type: 'GET_STATUS' });

    if (response) {
      this.isEnabled = response.enabled;
      this.statusText.textContent = response.enabled ? '有効' : '無効';
      this.statusText.className = `status-value ${response.enabled ? 'active' : 'inactive'}`;
      this.mapStatus.textContent = response.hasCanvas ? '検出済み' : '検索中...';
      this.mapStatus.className = `status-value ${response.hasCanvas ? 'active' : 'inactive'}`;
      this.pipelineCount.textContent = `${response.pipelineCount || 0} 本`;
      this.pipelineCount.className = 'status-value active';

      // 座標情報を更新
      if (response.streetViewState && response.streetViewState.isActive) {
        // Street View モード
        const sv = response.streetViewState;
        this.coordDisplay.innerHTML = `
          <span style="color: #81C784;">📷 Street View</span><br>
          緯度: ${sv.position?.lat?.toFixed(6) || '-'}<br>
          経度: ${sv.position?.lng?.toFixed(6) || '-'}<br>
          向き: ${sv.heading?.toFixed(0) || 0}°<br>
          傾き: ${sv.pitch?.toFixed(0) || 0}°
        `;
      } else if (response.mapState && response.mapState.center) {
        const { center, zoom } = response.mapState;
        this.coordDisplay.innerHTML = `
          🗺️ マップビュー<br>
          緯度: ${center.lat.toFixed(6)}<br>
          経度: ${center.lng.toFixed(6)}<br>
          ズーム: ${zoom ? zoom.toFixed(1) : '-'}
        `;
      }

      this.toggleBtn.disabled = false;
      this.toggleBtn.classList.add('enabled');
      this.toggleBtn.classList.remove('disabled');
    } else {
      this.statusText.textContent = '初期化中...';
      this.statusText.className = 'status-value';
      this.mapStatus.textContent = '待機中';
      this.mapStatus.className = 'status-value';
      this.coordDisplay.innerHTML = 'データ取得中...';
    }
  }

  /**
   * Google Maps以外のページでのメッセージ表示
   */
  showNotOnMapsMessage() {
    this.statusText.textContent = '無効';
    this.statusText.className = 'status-value inactive';
    this.mapStatus.textContent = 'Google Mapsを開いてください';
    this.mapStatus.className = 'status-value inactive';
  }

  /**
   * オーバーレイの切り替え
   */
  async toggleOverlay() {
    const response = await this.sendMessage({ type: 'TOGGLE_OVERLAY' });

    if (response && response.success) {
      this.isEnabled = response.enabled;
      this.statusText.textContent = response.enabled ? '有効' : '無効';
      this.statusText.className = `status-value ${response.enabled ? 'active' : 'inactive'}`;
    }
  }

  /**
   * パイプラインを再読み込み
   */
  async reloadPipelines() {
    this.reloadBtn.textContent = '⏳ 読み込み中...';
    this.reloadBtn.disabled = true;

    const response = await this.sendMessage({ type: 'RELOAD_PIPELINES' });

    setTimeout(() => {
      this.reloadBtn.textContent = '🔄 パイプラインを再読み込み';
      this.reloadBtn.disabled = false;

      if (response && response.success) {
        this.updateStatus();
      }
    }, 500);
  }
}

// 初期化
document.addEventListener('DOMContentLoaded', () => {
  new PopupController();
});
