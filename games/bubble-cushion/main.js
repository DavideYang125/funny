// games/bubble-cushion/main.js — three.js 无限气泡纸渲染层
// core.js 负责六角网格与状态机；这里负责木桌、气泡实例、按压/平移、音效。
import * as THREE from '../../vendor/three/build/three.module.js';
import { initI18n, renderHeader, makeAudio, makeStore, preventLongPressDefaults } from '../../common.js';
import { createBubbleSheet, bubbleGeometry } from './core.js';

const MAX_INSTANCES = 2200;
const PRESS_SECONDS = 0.1; // 与 core 内部一致
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function start(L) {
  const i18n = initI18n({ zh: L.zh, en: L.en });
  renderHeader({ prefix: 'bubble-cushion' });
  preventLongPressDefaults();

  const store = makeStore('bubble-cushion');
  const audio = makeAudio('bubble-cushion');

  const canvas = document.getElementById('cv');
  const countEl = document.getElementById('count');
  const hintEl = document.getElementById('hint');
  const shareBtn = document.getElementById('share');

  let lang = i18n.lang;
  const fmt = n => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    maximumFractionDigits: 0,
  }).format(Math.round(n));

  // ---------- 渲染器 / 相机 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf0e2cf);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 200);
  camera.position.set(0, 8.5, 7.5);
  camera.lookAt(0, 0, 1);

  // ---------- 灯光 ----------
  scene.add(new THREE.HemisphereLight(0xfff6e8, 0xa06a3e, 1.05));
  const sun = new THREE.DirectionalLight(0xfff0d8, 1.6);
  sun.position.set(5, 12, 6);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdfeaff, 0.45);
  fill.position.set(-6, 8, -5);
  scene.add(fill);

  // ---------- 木桌纹理 ----------
  function makeWoodTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#b8875a';
    g.fillRect(0, 0, 512, 512);
    // 年轮
    for (let i = 0; i < 28; i++) {
      const r = 24 + i * 17;
      g.beginPath();
      g.strokeStyle = `rgba(${112 + i * 2},${70 + i},${40 + i * 0.5},0.16)`;
      g.lineWidth = 2 + (i % 3);
      g.ellipse(150, 90, r, r * 0.62, -0.28, 0, Math.PI * 2);
      g.stroke();
    }
    // 木纤维
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const len = 8 + Math.random() * 40;
      g.strokeStyle = `rgba(${90 + Math.random() * 40},${55 + Math.random() * 30},${30 + Math.random() * 20},${0.05 + Math.random() * 0.1})`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + len, y + (Math.random() - 0.5) * 4);
      g.stroke();
    }
    // 导管孔
    for (let i = 0; i < 320; i++) {
      g.fillStyle = `rgba(60,35,20,${0.07 + Math.random() * 0.13})`;
      g.beginPath();
      g.arc(Math.random() * 512, Math.random() * 512, 0.6 + Math.random() * 1.6, 0, Math.PI * 2);
      g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(5, 5);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  const table = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.85 })
  );
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.08;
  scene.add(table);

  // 薄膜
  const film = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 120),
    new THREE.MeshStandardMaterial({
      color: 0xdff2ff, transparent: true, opacity: 0.22, roughness: 0.32, metalness: 0.08, depthWrite: false,
    })
  );
  film.rotation.x = -Math.PI / 2;
  film.position.y = -0.004;
  film.renderOrder = 1;
  scene.add(film);

  // ---------- 气泡几何（车削：圆顶 + 侧沿） ----------
  function makeBubbleGeometry() {
    const r = bubbleGeometry.radius;
    const top = bubbleGeometry.top;
    const pts = [];
    const N = 8;
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * (Math.PI / 2);
      pts.push(new THREE.Vector2(Math.sin(a) * r, Math.cos(a) * top));
    }
    pts.push(new THREE.Vector2(r, -0.02));
    pts.push(new THREE.Vector2(r * 0.92, -0.05));
    pts.push(new THREE.Vector2(r * 0.78, -0.05));
    return new THREE.LatheGeometry(pts, 26);
  }

  const bubbleMat = new THREE.MeshPhysicalMaterial({
    color: 0xe9f7ff,
    transparent: true,
    opacity: 0.72,
    roughness: 0.07,
    metalness: 0,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  const mesh = new THREE.InstancedMesh(makeBubbleGeometry(), bubbleMat, MAX_INSTANCES);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  const COLOR_UP = new THREE.Color(0xffffff);
  const COLOR_POPPED = new THREE.Color(0x7d8d94);
  mesh.setColorAt(0, COLOR_UP); // 分配 instanceColor
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  scene.add(mesh);

  // ---------- 音效 ----------
  let noiseBuf = null;
  const getNoise = ctx => {
    if (!noiseBuf) {
      const len = Math.floor(ctx.sampleRate * 0.5);
      noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    return src;
  };

  audio.registerSounds({
    // 压下去时薄膜绷紧的"嗤"
    squeeze(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 4200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.04);
    },

    // 爆开："啪"（宽带噪声）+ "噗"（低频下滑），音高随机 ±5%
    pop(ctx, dest, { pitch = 1 } = {}) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1100 * pitch;
      bp.Q.value = 0.7;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.45, t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
      src.connect(bp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.04);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165 * pitch, t);
      osc.frequency.exponentialRampToValueAtTime(55 * pitch, t + 0.14);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.22, t);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.17);
      osc.connect(g2).connect(dest);
      osc.start(t);
      osc.stop(t + 0.18);
    },

    // 拖动薄膜的摩擦沙沙
    rub(ctx, dest, { volume = 0.03 } = {}) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2600;
      bp.Q.value = 0.9;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      src.connect(bp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.1);
    },
  });

  // ---------- 游戏状态 ----------
  const core = createBubbleSheet();
  const pending = new Set(); // 已按下、等待爆开的气泡
  const jellies = new Map(); // "r,c" -> 剩余秒数（邻居果冻抖动）
  let panX = 0;
  let panZ = 0;
  let dirty = true;
  let baseCount = Math.max(0, Number(store.get('total', 0)) || 0);

  const NEIGHBORS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

  function updateCounter() {
    countEl.textContent = i18n.t('count', fmt(baseCount + core.total()));
  }

  function persist() {
    store.set('total', baseCount + core.total());
  }

  function applyLang() {
    lang = i18n.lang;
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    shareBtn.textContent = i18n.t('shareBtn');
    updateCounter();
    dirty = true;
  }

  // ---------- 屏幕坐标 → 世界坐标 ----------
  const ndc = new THREE.Vector2();
  const ray = new THREE.Raycaster();
  const topPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -bubbleGeometry.top);
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const tmpHit = new THREE.Vector3();

  function screenToPlane(clientX, clientY, plane) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(plane, tmpHit) ? tmpHit.clone() : null;
  }

  function tryPress(clientX, clientY) {
    const p = screenToPlane(clientX, clientY, topPlane);
    if (!p) return null;
    const b = core.press(p.x, p.z);
    if (b) {
      pending.add(b);
      audio.play('squeeze');
      hintEl.classList.add('off');
      dirty = true;
    }
    return b;
  }

  // ---------- 实例更新 ----------
  const dummy = new THREE.Object3D();

  function bounds() {
    const H = bubbleGeometry.H;
    const W = bubbleGeometry.W;
    return {
      minR: Math.floor((-10 - panZ) / H) - 1,
      maxR: Math.ceil((16 - panZ) / H) + 1,
      minC: Math.floor((-16 - panX) / W) - 1,
      maxC: Math.ceil((16 - panX) / W) + 1,
    };
  }

  function rebuild() {
    const bnd = bounds();
    let i = 0;
    core.forEachVisible(bnd.minR, bnd.maxR, bnd.minC, bnd.maxC, (r, c, b) => {
      if (i >= MAX_INSTANCES) return;
      let sx = 1;
      let sy = 1;
      let sz = 1;
      let py = 0;
      let rotY = 0;

      if (b.state === 'pressed') {
        const p = clamp(1 - b.t / PRESS_SECONDS, 0, 1);
        sy = 1 - 0.72 * p;
        sx = sz = 1 + 0.28 * p;
        py = -0.03 * p;
      } else if (b.state === 'popped') {
        // 4 种褶皱朝向，按坐标确定性选取
        rotY = (((r * 7 + c * 13) % 4) + 4) % 4 * (Math.PI / 2);
        sy = 0.07;
        sx = sz = 0.9;
      }

      const j = jellies.get(`${r},${c}`);
      if (j) {
        const phase = (0.5 - j) * 26;
        py += Math.abs(Math.sin(phase)) * 0.06 * j;
        const k = 1 + Math.sin(phase) * 0.05 * j;
        sx *= k;
        sz *= k;
      }

      dummy.position.set(b.x, py, b.z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, b.state === 'popped' ? COLOR_POPPED : COLOR_UP);
      i++;
    });
    mesh.count = i;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    core.resetIfNeeded(bnd.minR, bnd.maxR);
  }

  // ---------- 爆开回调 ----------
  function onPop(b) {
    audio.play('pop', { pitch: 0.95 + Math.random() * 0.1 });
    for (const [dr, dc] of NEIGHBORS) {
      jellies.set(`${b.r + dr},${b.c + dc}`, 0.5);
    }
    persist();
    updateCounter();
    dirty = true;
  }

  // ---------- 输入 ----------
  const pointers = new Map(); // pointerId -> { x, y }
  let singleId = null;
  let panActive = false;
  let lastPan = null;
  let rubTimer = 0;
  let lastPanTime = 0;

  const avgGround = () => {
    let sx = 0;
    let sz = 0;
    let n = 0;
    for (const p of pointers.values()) {
      const g = screenToPlane(p.x, p.y, groundPlane);
      if (g) { sx += g.x; sz += g.z; n++; }
    }
    return n ? new THREE.Vector3(sx / n, 0, sz / n) : null;
  };

  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio.ensure();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }

    if (pointers.size >= 2 || e.button === 2) {
      panActive = true;
      singleId = null;
      lastPan = avgGround();
    } else {
      singleId = e.pointerId;
      tryPress(e.clientX, e.clientY);
    }
    dirty = true;
  }, { passive: false });

  canvas.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX;
    p.y = e.clientY;

    if (panActive && pointers.size >= 1) {
      const g = avgGround();
      if (g && lastPan) {
        const dx = g.x - lastPan.x;
        const dz = g.z - lastPan.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 1e-5) {
          core.pan(dx, dz);
          panX += dx;
          panZ += dz;
          const now = performance.now();
          if (now - lastPanTime > 90) {
            lastPanTime = now;
            audio.play('rub', { volume: clamp(dist * 0.25, 0.01, 0.09) });
          }
          dirty = true;
        }
      }
      lastPan = g;
    } else if (singleId === e.pointerId) {
      // 单指划过：沿途的气泡一个个压下去
      tryPress(e.clientX, e.clientY);
    }
  }, { passive: false });

  const endPointer = e => {
    pointers.delete(e.pointerId);
    if (singleId === e.pointerId) singleId = null;
    if (pointers.size < 2) {
      panActive = false;
      lastPan = null;
    }
    dirty = true;
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('lostpointercapture', endPointer);

  shareBtn.addEventListener('click', () => {
    const n = baseCount + core.total();
    const text = i18n.t('share', fmt(n));
    const url = 'https://x.com/intent/post?text=' + encodeURIComponent(text)
      + '&url=' + encodeURIComponent(location.href);
    window.open(url, '_blank', 'noopener');
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    dirty = true;
  });

  document.addEventListener('langchange', applyLang);

  // ---------- 主循环 ----------
  const clock = new THREE.Clock();

  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);
    let animating = false;

    if (pending.size) {
      core.tick(dt);
      for (const b of pending) {
        if (b.state === 'popped') {
          pending.delete(b);
          onPop(b);
        }
      }
      animating = true;
      dirty = true;
    }

    if (jellies.size) {
      for (const [k, v] of jellies) {
        const nv = v - dt * 2;
        if (nv <= 0) jellies.delete(k);
        else jellies.set(k, nv);
      }
      animating = true;
      dirty = true;
    }

    if (animating || dirty) {
      rebuild();
      renderer.render(scene, camera);
      dirty = false;
    }
  }

  applyLang();
  rebuild();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
