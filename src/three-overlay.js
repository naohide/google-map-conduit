/**
 * Three.js Overlay - Google Maps上にパイプラインを3D描画
 * - GeoJSONデータからパイプラインを描画
 * - 緯度経度から画面座標への変換
 */

import * as THREE from 'three';

export class ThreeOverlay {
  constructor(container, mapCanvas) {
    this.container = container;
    this.mapCanvas = mapCanvas;
    this.scene = null;
    this.camera = null;           // 現在アクティブなカメラ
    this.orthoCamera = null;      // マップ用正射影カメラ
    this.perspectiveCamera = null; // Street View用透視投影カメラ
    this.renderer = null;
    this.pipelines = [];
    this.isRunning = false;
    this.animationId = null;

    // マップの状態
    this.mapState = {
      center: null,
      zoom: null,
      bounds: null,
      tilt: 0,
      heading: 0
    };

    // Street View の状態
    this.streetViewState = {
      isActive: false,
      position: null,
      heading: 0,
      pitch: 0,
      fov: 75
    };

    // モード
    this.isStreetViewMode = false;

    // パイプラインの色設定
    this.pipelineColors = {
      'High': 0xff4444,    // 高圧: 赤
      'Medium': 0xffaa00,  // 中圧: オレンジ
      'Low': 0x44ff44      // 低圧: 緑
    };

    // パイプラインの材質設定
    this.materialColors = {
      'Steel': 0x888888,   // 鉄: グレー
      'PE': 0x4488ff,      // PE: 青
      'PVC': 0x88ff88      // PVC: 緑
    };

    this.init();
  }

  /**
   * Three.jsシーンの初期化
   */
  init() {
    this.scene = new THREE.Scene();

    const width = this.mapCanvas.clientWidth || window.innerWidth;
    const height = this.mapCanvas.clientHeight || window.innerHeight;
    const aspect = width / height;

    // 正射影カメラ（マップ用2D的な表示）
    const frustumSize = 10;
    this.orthoCamera = new THREE.OrthographicCamera(
      frustumSize * aspect / -2,
      frustumSize * aspect / 2,
      frustumSize / 2,
      frustumSize / -2,
      0.1,
      1000
    );
    this.orthoCamera.position.z = 10;

    // 透視投影カメラ（Street View用3D表示）
    this.perspectiveCamera = new THREE.PerspectiveCamera(
      75, // FOV（後でStreet Viewの値で更新）
      aspect,
      0.1,
      2000 // 遠くのパイプも見えるように
    );
    this.perspectiveCamera.position.set(0, 1.6, 0); // 人の目線の高さ（約1.6m）

    // デフォルトは正射影カメラ
    this.camera = this.orthoCamera;

    // レンダラー
    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      antialias: true
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearColor(0x000000, 0);

    this.container.appendChild(this.renderer.domElement);

    // ライト
    this.addLights();

    // リサイズ監視
    this.setupResizeObserver();

    console.log('[ThreeOverlay] Initialized');
  }

  /**
   * ライトの追加
   */
  addLights() {
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);

    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(0, 0, 10);
    this.scene.add(directionalLight);
  }

  /**
   * マップの状態を更新
   */
  updateMapState(state) {
    this.mapState = { ...state };

    // Street Viewモードでない場合のみマップモードで更新
    if (!this.isStreetViewMode) {
      this.switchToMapMode();
      this.updatePipelinePositions();
    }
  }

  /**
   * Street Viewの状態を更新
   */
  updateStreetViewState(state) {
    const prevPosition = this.streetViewState.position;
    this.streetViewState = { ...state };

    if (state.isActive) {
      this.switchToStreetViewMode();

      // 位置が変わった場合のみパイプライン座標を再計算
      const positionChanged = !prevPosition ||
        prevPosition.lat !== state.position?.lat ||
        prevPosition.lng !== state.position?.lng;

      if (positionChanged) {
        this.updateStreetViewPipelinePositions();
      }

      // カメラの向きは常に更新
      this.updateStreetViewCamera();
    } else {
      this.switchToMapMode();
      this.updatePipelinePositions();
    }
  }

  /**
   * Street Viewモードに切り替え
   */
  switchToStreetViewMode() {
    if (this.isStreetViewMode) return;

    this.isStreetViewMode = true;
    this.camera = this.perspectiveCamera;

    // FOVを更新
    this.perspectiveCamera.fov = this.streetViewState.fov || 75;
    this.perspectiveCamera.updateProjectionMatrix();

    console.log('[ThreeOverlay] Switched to Street View mode');
  }

  /**
   * マップモードに切り替え
   */
  switchToMapMode() {
    const wasStreetView = this.isStreetViewMode;
    this.isStreetViewMode = false;
    this.camera = this.orthoCamera;

    if (wasStreetView) {
      console.log('[ThreeOverlay] Switched to Map mode');
    }
  }

  /**
   * Street Viewカメラの向きを更新
   * heading/pitchが変わった時に呼ばれる
   */
  updateStreetViewCamera() {
    const { heading, pitch, fov } = this.streetViewState;

    // カメラの位置を原点に設定（視点位置）
    this.perspectiveCamera.position.set(0, 1.6, 0); // 目線の高さ

    // 角度をラジアンに変換
    const headingRad = THREE.MathUtils.degToRad(heading);
    const pitchRad = THREE.MathUtils.degToRad(pitch);

    // 座標系:
    // - +X = 東, +Y = 上, -Z = 北
    // - heading: 0=北, 90=東, 180=南, 270=西 (時計回り)
    // - pitch: 正=上を見る、負=下を見る

    // 視線方向を計算
    // heading=0 で -Z 方向（北）を向く
    // heading=90 で +X 方向（東）を向く
    const lookX = Math.sin(headingRad) * Math.cos(pitchRad);
    const lookY = Math.sin(pitchRad);
    const lookZ = -Math.cos(headingRad) * Math.cos(pitchRad);

    // 注視点を計算（カメラ位置から視線方向に10m先）
    const target = new THREE.Vector3(
      this.perspectiveCamera.position.x + lookX * 10,
      this.perspectiveCamera.position.y + lookY * 10,
      this.perspectiveCamera.position.z + lookZ * 10
    );

    // 上方向ベクトルを計算（視線方向に対して垂直、垂直面内）
    // これにより、pitchを変えても正しい上方向が維持される
    const upX = -Math.sin(headingRad) * Math.sin(pitchRad);
    const upY = Math.cos(pitchRad);
    const upZ = Math.cos(headingRad) * Math.sin(pitchRad);

    // カメラの上方向を設定してから lookAt
    this.perspectiveCamera.up.set(upX, upY, upZ);
    this.perspectiveCamera.lookAt(target);

    // FOVを更新
    this.perspectiveCamera.fov = fov;
    this.perspectiveCamera.updateProjectionMatrix();

    console.log('[ThreeOverlay] Camera - heading:', heading, 'pitch:', pitch, 'target:', target);
  }

  /**
   * Street View用のパイプライン位置を更新
   * 視点位置が変わった時のみ呼ばれる（カメラ回転では呼ばれない）
   */
  updateStreetViewPipelinePositions() {
    if (!this.streetViewState.position) return;

    const { position } = this.streetViewState;

    // 各パイプラインの3D位置を更新（ワールド座標系）
    for (const pipeline of this.pipelines) {
      const { geoCoordinates, curvePoints } = pipeline.userData;

      if (pipeline.userData.type === 'pipeline') {
        const positions = pipeline.geometry.attributes.position.array;

        for (let i = 0; i < geoCoordinates.length; i++) {
          const pos3D = this.geoToStreetView3D(
            geoCoordinates[i].lat,
            geoCoordinates[i].lng,
            geoCoordinates[i].elevation,
            position
          );
          positions[i * 3] = pos3D.x;
          positions[i * 3 + 1] = pos3D.y;
          positions[i * 3 + 2] = pos3D.z;
        }

        pipeline.geometry.attributes.position.needsUpdate = true;

      } else if (pipeline.userData.type === 'pipeline-tube' && curvePoints) {
        for (let i = 0; i < geoCoordinates.length; i++) {
          const pos3D = this.geoToStreetView3D(
            geoCoordinates[i].lat,
            geoCoordinates[i].lng,
            geoCoordinates[i].elevation,
            position
          );
          curvePoints[i].set(pos3D.x, pos3D.y, pos3D.z);
        }

        // チューブジオメトリを再生成
        const radius = Math.max(0.1, pipeline.userData.properties.pipe_diameter_mm / 1000);
        const curve = new THREE.CatmullRomCurve3(curvePoints);
        const newGeometry = new THREE.TubeGeometry(curve, geoCoordinates.length * 4, radius, 8, false);

        pipeline.geometry.dispose();
        pipeline.geometry = newGeometry;
      }
    }

    console.log('[ThreeOverlay] Pipeline positions updated for Street View');
  }

  /**
   * Street View用のパイプライン位置を更新（後方互換性のため）
   */
  updateStreetViewPipelines() {
    this.updateStreetViewPipelinePositions();
    this.updateStreetViewCamera();
  }

  /**
   * 緯度経度をStreet View用3D座標に変換
   * @param {number} lat - 緯度
   * @param {number} lng - 経度
   * @param {number} elevation - 標高（メートル）- GeoJSONの値は地表標高として扱い、パイプは地下に配置
   * @param {Object} viewerPosition - 視点位置 {lat, lng}
   * @returns {Object} {x, y, z} - 3D座標
   */
  geoToStreetView3D(lat, lng, elevation, viewerPosition) {
    // 地球の半径（メートル）
    const R = 6371000;

    // 緯度経度の差をメートルに変換
    const dLat = (lat - viewerPosition.lat) * Math.PI / 180;
    const dLng = (lng - viewerPosition.lng) * Math.PI / 180;
    const avgLat = (lat + viewerPosition.lat) / 2 * Math.PI / 180;

    // 東西方向（X軸）: 経度の差
    const x = R * dLng * Math.cos(avgLat);

    // 高さ（Y軸）: ガス管は地下に埋設されている
    // GeoJSONのelevationは地表の標高だが、ローカル座標系では
    // 視聴者の足元を y=0 として、パイプは地下1.5mに配置
    const y = -1.5; // 地下1.5m（ガス管の一般的な埋設深度）

    // 南北方向（Z軸）: 緯度の差（北がマイナス方向）
    const z = -R * dLat;

    return { x, y, z };
  }

  /**
   * GeoJSONからパイプラインを描画
   */
  drawPipelines(geojson) {
    // 既存のパイプラインをクリア
    this.clearPipelines();

    if (!geojson || !geojson.features) {
      console.warn('[ThreeOverlay] No features in GeoJSON');
      return;
    }

    console.log('[ThreeOverlay] Drawing', geojson.features.length, 'pipelines');

    for (const feature of geojson.features) {
      if (feature.geometry.type === 'LineString') {
        this.drawPipeline(feature);
      }
    }

    // 初回描画時に位置を更新
    this.updatePipelinePositions();
  }

  /**
   * 単一のパイプラインを描画
   */
  drawPipeline(feature) {
    const { coordinates } = feature.geometry;
    const { properties } = feature;

    // 圧力クラスに基づく色
    const color = this.pipelineColors[properties.pressure_class] || 0x4488ff;

    // パイプ径に基づく太さ（スケーリング）
    const lineWidth = Math.max(2, properties.pipe_diameter_mm / 50);

    // 座標を変換
    const points = coordinates.map(coord => {
      // GeoJSON座標: [lng, lat, elevation]
      return {
        lng: coord[0],
        lat: coord[1],
        elevation: coord[2] || 0
      };
    });

    // Three.jsの3Dオブジェクトを作成
    // Line2を使用して太い線を描画
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(points.length * 3);

    // 初期位置（後でupdatePipelinePositionsで更新）
    for (let i = 0; i < points.length; i++) {
      positions[i * 3] = 0;
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = points[i].elevation / 100; // 高さを調整
    }

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    // マテリアル（半透明のライン）
    const material = new THREE.LineBasicMaterial({
      color: color,
      linewidth: lineWidth, // WebGL制限: 実際は1ピクセル固定
      transparent: true,
      opacity: 0.8
    });

    const line = new THREE.Line(geometry, material);

    // メタデータを保存
    line.userData = {
      type: 'pipeline',
      properties: properties,
      geoCoordinates: points
    };

    this.scene.add(line);
    this.pipelines.push(line);

    // パイプをTubeGeometryで描画（より見やすい3D表現）
    this.drawPipelineTube(points, properties, color);
  }

  /**
   * パイプラインをチューブとして描画（より見やすい3D表現）
   */
  drawPipelineTube(points, properties, color) {
    if (points.length < 2) return;

    // カーブを作成（後で座標変換）
    const curvePoints = points.map(() => new THREE.Vector3(0, 0, 0));
    const curve = new THREE.CatmullRomCurve3(curvePoints);

    // パイプ径に基づく半径
    const radius = Math.max(0.02, properties.pipe_diameter_mm / 5000);

    const tubeGeometry = new THREE.TubeGeometry(curve, points.length * 4, radius, 8, false);
    const tubeMaterial = new THREE.MeshPhongMaterial({
      color: color,
      transparent: true,
      opacity: 0.7,
      shininess: 50
    });

    const tube = new THREE.Mesh(tubeGeometry, tubeMaterial);

    tube.userData = {
      type: 'pipeline-tube',
      properties: properties,
      geoCoordinates: points,
      curvePoints: curvePoints
    };

    this.scene.add(tube);
    this.pipelines.push(tube);
  }

  /**
   * パイプラインの位置を更新
   */
  updatePipelinePositions() {
    if (!this.mapState.center || !this.mapState.zoom) {
      return;
    }

    for (const pipeline of this.pipelines) {
      const { geoCoordinates, curvePoints } = pipeline.userData;

      if (pipeline.userData.type === 'pipeline') {
        // ラインの位置更新
        const positions = pipeline.geometry.attributes.position.array;

        for (let i = 0; i < geoCoordinates.length; i++) {
          const screenPos = this.geoToScreen(
            geoCoordinates[i].lat,
            geoCoordinates[i].lng
          );
          positions[i * 3] = screenPos.x;
          positions[i * 3 + 1] = screenPos.y;
          positions[i * 3 + 2] = geoCoordinates[i].elevation / 100;
        }

        pipeline.geometry.attributes.position.needsUpdate = true;

      } else if (pipeline.userData.type === 'pipeline-tube' && curvePoints) {
        // チューブの位置更新
        for (let i = 0; i < geoCoordinates.length; i++) {
          const screenPos = this.geoToScreen(
            geoCoordinates[i].lat,
            geoCoordinates[i].lng
          );
          curvePoints[i].set(screenPos.x, screenPos.y, geoCoordinates[i].elevation / 100);
        }

        // チューブジオメトリを再生成
        const radius = Math.max(0.02, pipeline.userData.properties.pipe_diameter_mm / 5000);
        const curve = new THREE.CatmullRomCurve3(curvePoints);
        const newGeometry = new THREE.TubeGeometry(curve, geoCoordinates.length * 4, radius, 8, false);

        pipeline.geometry.dispose();
        pipeline.geometry = newGeometry;
      }
    }
  }

  /**
   * 緯度経度を画面座標に変換
   * Webメルカトル投影を使用
   */
  geoToScreen(lat, lng) {
    if (!this.mapState.center || !this.mapState.zoom) {
      return { x: 0, y: 0 };
    }

    const { center, zoom } = this.mapState;

    // 世界座標系でのピクセル位置を計算
    const scale = Math.pow(2, zoom);

    // メルカトル投影
    const worldX = (lng + 180) / 360 * 256 * scale;
    const worldY = (1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 256 * scale;

    const centerWorldX = (center.lng + 180) / 360 * 256 * scale;
    const centerWorldY = (1 - Math.log(Math.tan(center.lat * Math.PI / 180) + 1 / Math.cos(center.lat * Math.PI / 180)) / Math.PI) / 2 * 256 * scale;

    // 中心からの差分（ピクセル）
    const pixelX = worldX - centerWorldX;
    const pixelY = worldY - centerWorldY;

    // Three.js座標系にスケーリング
    // カメラのfrustumに合わせて調整
    const canvasWidth = this.mapCanvas.clientWidth;
    const canvasHeight = this.mapCanvas.clientHeight;

    // ピクセルをThree.js座標に変換
    const x = (pixelX / canvasWidth) * 10;  // frustumSize相当
    const y = -(pixelY / canvasHeight) * 10; // Y軸反転

    return { x, y };
  }

  /**
   * パイプラインをクリア
   */
  clearPipelines() {
    for (const pipeline of this.pipelines) {
      this.scene.remove(pipeline);
      if (pipeline.geometry) pipeline.geometry.dispose();
      if (pipeline.material) pipeline.material.dispose();
    }
    this.pipelines = [];
  }

  /**
   * アニメーションループ開始
   */
  start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.animate();
    console.log('[ThreeOverlay] Animation started');
  }

  /**
   * アニメーションループ停止
   */
  stop() {
    this.isRunning = false;
    if (this.animationId) {
      cancelAnimationFrame(this.animationId);
      this.animationId = null;
    }
    console.log('[ThreeOverlay] Animation stopped');
  }

  /**
   * アニメーションループ
   */
  animate() {
    if (!this.isRunning) return;

    this.animationId = requestAnimationFrame(() => this.animate());
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * 表示
   */
  show() {
    this.container.style.display = 'block';
    this.start();
  }

  /**
   * 非表示
   */
  hide() {
    this.container.style.display = 'none';
    this.stop();
  }

  /**
   * リサイズ監視
   */
  setupResizeObserver() {
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        this.handleResize(width, height);
      }
    });

    resizeObserver.observe(this.mapCanvas);
  }

  /**
   * リサイズ処理
   */
  handleResize(width, height) {
    if (width === 0 || height === 0) return;

    const aspect = width / height;
    const frustumSize = 10;

    // 正射影カメラを更新
    this.orthoCamera.left = frustumSize * aspect / -2;
    this.orthoCamera.right = frustumSize * aspect / 2;
    this.orthoCamera.top = frustumSize / 2;
    this.orthoCamera.bottom = frustumSize / -2;
    this.orthoCamera.updateProjectionMatrix();

    // 透視投影カメラを更新
    this.perspectiveCamera.aspect = aspect;
    this.perspectiveCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);

    // パイプライン位置を更新
    if (this.isStreetViewMode) {
      this.updateStreetViewPipelines();
    } else {
      this.updatePipelinePositions();
    }

    console.log('[ThreeOverlay] Resized:', width, height);
  }

  /**
   * クリーンアップ
   */
  dispose() {
    this.stop();
    this.clearPipelines();

    if (this.renderer) {
      this.renderer.dispose();
      this.container.removeChild(this.renderer.domElement);
    }

    console.log('[ThreeOverlay] Disposed');
  }
}
