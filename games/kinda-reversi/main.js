// games/kinda-reversi/main.js — 榻榻米房间、弹弓、猫对手
// 物理与结算全部在 core.js；这里只做场景、演出与回合驱动。
// 棋子是双面的（黑上白下），翻面就是真实地翻个身；棋子全部静止后才开始结算。
import * as THREE from '../../vendor/three/build/three.module.min.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';
import {
  createGame, BOARD_HALF, STONE_RADIUS, STONE_H, BOARD_TOP, FLOOR_Y,
  LAUNCH_Y, PLAYER_Z, SHOTS_PER_SIDE,
} from './core.js';

const STEP = 1 / 120;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rel = a => Math.atan2(Math.sin(a), Math.cos(a));

export function start(L) {
  const i18n = initI18n({ zh: L.zh, en: L.en });
  renderHeader({ prefix: 'kinda-reversi' });
  preventLongPressDefaults();
  const audio = makeAudio('kinda-reversi');

  const canvas = document.getElementById('cv');
  const statusEl = document.getElementById('status');
  const hintEl = document.getElementById('hint');
  const panelEl = document.getElementById('panel');
  const rLabel = document.getElementById('r-label');
  const rResult = document.getElementById('r-result');
  const rCount = document.getElementById('r-count');
  const againBtn = document.getElementById('again');

  // ---------- 渲染器 / 相机 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xdfcfae);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.position.set(0, 14.5, 11.5);
  camera.lookAt(0, 0.8, -0.6);

  scene.add(new THREE.HemisphereLight(0xfff7e8, 0x9b8458, 0.55));
  const key = new THREE.DirectionalLight(0xfff2dc, 1.7);
  key.position.set(6, 15, 9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -11;
  key.shadow.camera.right = 11;
  key.shadow.camera.top = 14;
  key.shadow.camera.bottom = -14;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 45;
  key.shadow.bias = -0.0006;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfeaff, 0.35);
  fill.position.set(-7, 9, -6);
  scene.add(fill);

  // ---------- 榻榻米 ----------
  function makeTatamiTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#d9c88f';
    g.fillRect(0, 0, 512, 512);
    for (let y = 0; y < 512; y += 4) {
      const a = 0.05 + (y % 8 === 0 ? 0.09 : 0.03);
      g.strokeStyle = `rgba(120,104,58,${a})`;
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
      g.strokeStyle = `rgba(255,246,214,${a * 0.8})`;
      g.beginPath(); g.moveTo(0, y + 2); g.lineTo(512, y + 2); g.stroke();
    }
    for (let x = 0; x < 512; x += 7) {
      g.strokeStyle = `rgba(130,112,66,${0.025 + Math.random() * 0.04})`;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x + Math.random() * 2, 0); g.lineTo(x + Math.random() * 2, 512); g.stroke();
    }
    for (let y = 0; y < 512; y += 128) {
      g.strokeStyle = 'rgba(110,94,52,0.18)';
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
    }
    g.fillStyle = '#3b3327';
    g.fillRect(498, 0, 14, 512);
    g.fillRect(0, 498, 512, 14);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(492, 0, 6, 512);
    g.fillRect(0, 492, 512, 6);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 9);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ map: makeTatamiTexture(), roughness: 0.97 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- 方形绿毡棋盘（木台 + 毡面 + 8×8 线 + 四星） ----------
  const boardSize = BOARD_HALF * 2;
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.75 });
  const boardBase = new THREE.Mesh(new THREE.BoxGeometry(boardSize + 0.8, 0.86, boardSize + 0.8), woodMat);
  boardBase.position.y = 0.45;
  boardBase.castShadow = true;
  boardBase.receiveShadow = true;
  scene.add(boardBase);

  const boardSlab = new THREE.Mesh(
    new THREE.BoxGeometry(boardSize + 0.35, 0.12, boardSize + 0.35),
    new THREE.MeshStandardMaterial({ color: 0x2b6f47, roughness: 0.95 })
  );
  boardSlab.position.y = 0.94;
  boardSlab.castShadow = true;
  boardSlab.receiveShadow = true;
  scene.add(boardSlab);

  function makeFeltTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 1024;
    const g = c.getContext('2d');
    g.fillStyle = '#2f7d4f';
    g.fillRect(0, 0, 1024, 1024);
    const gr = g.createRadialGradient(512, 512, 140, 512, 512, 730);
    gr.addColorStop(0, 'rgba(140,230,160,.10)');
    gr.addColorStop(1, 'rgba(0,30,10,.30)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 1024, 1024);
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '8,40,20' : '110,200,130'},${Math.random() * 0.22})`;
      g.fillRect(Math.random() * 1024, Math.random() * 1024, 1.5, 1);
    }
    // 8×8 棋盘线
    const n = 8, step = 1024 / n;
    g.strokeStyle = '#1d4a32';
    g.lineWidth = 4;
    for (let i = 1; i < n; i++) {
      g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, 1024); g.stroke();
      g.beginPath(); g.moveTo(0, i * step); g.lineTo(1024, i * step); g.stroke();
    }
    // 四个星位（离边两格）
    g.fillStyle = '#1d4a32';
    for (const a of [-2, 2]) for (const b of [-2, 2]) {
      g.beginPath();
      g.arc((a / n + 0.5) * 1024, (b / n + 0.5) * 1024, 9, 0, Math.PI * 2);
      g.fill();
    }
    g.lineWidth = 14;
    g.strokeRect(7, 7, 1010, 1010);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }
  const felt = new THREE.Mesh(
    new THREE.PlaneGeometry(boardSize, boardSize),
    new THREE.MeshStandardMaterial({ map: makeFeltTexture(), roughness: 0.94 })
  );
  felt.rotation.x = -Math.PI / 2;
  felt.position.y = BOARD_TOP + 0.001;
  felt.receiveShadow = true;
  scene.add(felt);

  // ---------- 棋子（双面：黑面 + 白面，翻面是真实转身） ----------
  const stoneHalfGeo = new THREE.CylinderGeometry(STONE_RADIUS * 0.96, STONE_RADIUS * 0.93, STONE_H / 2, 28);
  const stoneFullGeo = new THREE.CylinderGeometry(STONE_RADIUS * 0.96, STONE_RADIUS * 0.93, STONE_H, 24);
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x17171c, roughness: 0.32, metalness: 0.15 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.45 });

  function makeStoneGroup() {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    const top = new THREE.Mesh(stoneHalfGeo, blackMat);
    top.position.y = STONE_H / 4;
    const bot = new THREE.Mesh(stoneHalfGeo, whiteMat);
    bot.position.y = -STONE_H / 4;
    bot.rotation.x = Math.PI;
    for (const m of [top, bot]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
    g.visible = false;
    scene.add(g);
    return g;
  }
  const meshPool = [];
  for (let i = 0; i < 44; i++) meshPool.push(makeStoneGroup());
  const meshMap = new Map();

  function syncStones(alpha) {
    for (const s of core.stones()) {
      if (!s.live) {
        const m = meshMap.get(s);
        if (m) { m.visible = false; meshMap.delete(s); }
        continue;
      }
      let m = meshMap.get(s);
      if (!m) {
        m = meshPool.find(g => !g.visible);
        if (!m) continue; // 池满（理论到不了）
        meshMap.set(s, m);
      }
      m.visible = true;
      m.position.set(s.px + (s.x - s.px) * alpha, s.py + (s.y - s.py) * alpha, s.pz + (s.z - s.pz) * alpha);
      m.rotation.set(s.ang, s.yaw, 0);
      m.scale.setScalar(s.shrink);
    }
  }

  // ---------- 弹弓（地上立的小弹弓，两边各一座） ----------
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4a2f1c, roughness: 0.7 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x6d3f28, roughness: 0.9 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0xc8452e, roughness: 0.55 });
  const cylY = new THREE.CylinderGeometry(1, 1, 1, 8);
  const _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3(), _w = new THREE.Vector3();
  function setSeg(m, a, b, r) {
    _v.subVectors(b, a);
    const len = _v.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(_up, _v.divideScalar(len || 1));
    m.scale.set(r, len, r);
  }

  function makeSling(who) {
    const g = new THREE.Group();
    g.position.set(0, 0, who * PLAYER_Z);
    g.rotation.y = who === 1 ? 0 : Math.PI;
    scene.add(g);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.08, 0.5), darkWoodMat);
    base.position.y = 0.04;
    base.castShadow = true;
    g.add(base);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 1.06, 10), woodMat);
    stem.position.y = 0.61;
    stem.castShadow = true;
    g.add(stem);
    const tips = [];
    for (const sx of [-1, 1]) {
      const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.045, 0.5, 10), woodMat);
      prong.position.set(sx * 0.12, 1.28, 0);
      prong.rotation.z = sx * -0.55;
      prong.castShadow = true;
      g.add(prong);
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), woodMat);
      knob.position.set(sx * 0.24, 1.34, 0);
      knob.castShadow = true;
      g.add(knob);
      tips.push(new THREE.Vector3(sx * 0.24, 1.34, 0));
    }
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.05, 0.12), leatherMat);
    pouch.castShadow = true;
    g.add(pouch);
    const bands = [0, 1].map(() => {
      const m = new THREE.Mesh(cylY, rubberMat);
      m.castShadow = true;
      g.add(m);
      return m;
    });
    // 待发射的双面棋子
    const held = makeStoneGroup();
    held.visible = false;
    g.add(held);
    return {
      who, g, tips, pouch, bands, held,
      yaw: who === 1 ? 0 : Math.PI,
      pull: 0, pv: 0, holding: false, hold: 0, lastCreak: 0, loaded: null,
    };
  }
  const slingB = makeSling(1);
  const slingW = makeSling(-1);

  function loadSling(sl, color) {
    sl.loaded = color;
    sl.holding = false;
    sl.hold = 0;
    sl.held.visible = true;
    sl.held.rotation.set(color === 'b' ? 0 : Math.PI, 0, 0);
    updatePiles();
  }

  function poseSling(sl) {
    sl.g.rotation.y = sl.yaw;
    const py = LAUNCH_Y - Math.max(0, sl.pull) * 0.12;
    const pz = sl.pull * 1.5;
    sl.pouch.position.set(0, py, pz);
    sl.pouch.rotation.x = -Math.max(0, sl.pull) * 0.15;
    sl.held.position.set(0, py + 0.06, pz);
    for (let k = 0; k < 2; k++) {
      _w.set(k ? 0.17 : -0.17, py, pz);
      setSeg(sl.bands[k], sl.tips[k], _w, 0.045 * (1 - Math.max(0, sl.pull) * 0.35));
    }
  }

  // ---------- 弹弓两侧的棋子堆（剩余发数） ----------
  function makePile(color, x, z) {
    const arr = [];
    const mat = color === 'b' ? blackMat : whiteMat;
    for (let i = 0; i < SHOTS_PER_SIDE; i++) {
      const m = new THREE.Mesh(stoneFullGeo, mat);
      m.position.set(x + (Math.random() - 0.5) * 0.05, FLOOR_Y + STONE_H / 2 + i * STONE_H * 1.02, z + (Math.random() - 0.5) * 0.05);
      m.rotation.y = Math.random() * Math.PI;
      m.castShadow = true;
      scene.add(m);
      arr.push(m);
    }
    return arr;
  }
  const pileB = makePile('b', -2.6, 6.15);
  const pileW = makePile('w', 2.6, -6.15);
  function updatePiles() {
    const sh = core.shots();
    pileB.forEach((m, k) => { m.visible = k < sh.b - (slingB.loaded ? 1 : 0); });
    pileW.forEach((m, k) => { m.visible = k < sh.w - (slingW.loaded ? 1 : 0); });
  }

  // ---------- 猫 ----------
  function makeStripeTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#d6a46a';
    g.fillRect(0, 0, 256, 256);
    for (let x = 10; x < 256; x += 34) {
      g.fillStyle = 'rgba(120,74,38,0.85)';
      g.beginPath();
      g.moveTo(x, 0);
      for (let y = 0; y <= 256; y += 16) g.lineTo(x + Math.sin(y * 0.12) * 4, y);
      for (let y = 256; y >= 0; y -= 16) g.lineTo(x + 11 + Math.sin(y * 0.1) * 4, y);
      g.closePath();
      g.fill();
    }
    for (let i = 0; i < 4000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,235,200' : '90,55,28'},${Math.random() * 0.08})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const furTex = makeStripeTexture();
  const catFur = new THREE.MeshStandardMaterial({ map: furTex, roughness: 0.95 });
  const catFurSoft = new THREE.MeshStandardMaterial({ map: furTex, roughness: 1, transparent: true, opacity: 0.28, depthWrite: false });
  const catWhite = new THREE.MeshStandardMaterial({ color: 0xfbf6ec, roughness: 0.95 });

  const cushion = new THREE.Group();
  cushion.position.set(0, 0, -8.4);
  cushion.scale.setScalar(1.15);
  {
    const base = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.26, 2.7), new THREE.MeshStandardMaterial({ color: 0x8a2b28, roughness: 0.9 }));
    base.position.y = 0.14;
    base.castShadow = true;
    base.receiveShadow = true;
    cushion.add(base);
    const top = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.14, 2.3), new THREE.MeshStandardMaterial({ color: 0xa63a33, roughness: 0.85 }));
    top.position.y = 0.33;
    top.castShadow = true;
    top.receiveShadow = true;
    cushion.add(top);
  }
  scene.add(cushion);

  // 猫脸：2D 画布手绘（happy=true 画成眯眼笑），贴在永远正对镜头的牌子上
  function makeCatFaceTexture(happy) {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    const FUR = '#e4ab72', FUR_DARK = '#c4854e', RIM = '#9a5f30';
    const PINK = '#f4adb8', PINK_D = '#e28e9c';
    g.lineJoin = 'round';

    // 耳朵（先画，压在头后面）
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(256 + s * 62, 224);
      g.quadraticCurveTo(256 + s * 58, 92, 256 + s * 124, 60);
      g.quadraticCurveTo(256 + s * 176, 104, 256 + s * 166, 200);
      g.quadraticCurveTo(256 + s * 116, 214, 256 + s * 62, 224);
      g.closePath();
      g.fillStyle = FUR;
      g.fill();
      g.lineWidth = 7;
      g.strokeStyle = RIM;
      g.stroke();
      g.beginPath();
      g.moveTo(256 + s * 90, 198);
      g.quadraticCurveTo(256 + s * 90, 122, 256 + s * 128, 92);
      g.quadraticCurveTo(256 + s * 158, 128, 256 + s * 146, 182);
      g.closePath();
      g.fillStyle = PINK;
      g.fill();
    }

    // 头
    g.beginPath();
    g.ellipse(256, 302, 174, 160, 0, 0, Math.PI * 2);
    g.fillStyle = FUR;
    g.fill();
    g.lineWidth = 7;
    g.strokeStyle = RIM;
    g.stroke();

    // 顶光 + 边缘暗
    const sh = g.createRadialGradient(198, 246, 30, 256, 302, 210);
    sh.addColorStop(0, 'rgba(255,240,205,0.28)');
    sh.addColorStop(1, 'rgba(150,84,38,0.14)');
    g.fillStyle = sh;
    g.beginPath();
    g.ellipse(256, 302, 174, 160, 0, 0, Math.PI * 2);
    g.fill();

    // 额头虎斑
    g.strokeStyle = FUR_DARK;
    g.lineCap = 'round';
    g.lineWidth = 15;
    for (const [dx, len] of [[-48, 30], [0, 42], [48, 30]]) {
      g.beginPath();
      g.moveTo(256 + dx, 170);
      g.lineTo(256 + dx * 0.82, 170 + len);
      g.stroke();
    }

    // 脸颊绒毛
    g.fillStyle = FUR;
    for (const s of [-1, 1]) {
      for (const [dy, r] of [[-34, 24], [4, 30], [42, 24]]) {
        g.beginPath();
        g.moveTo(256 + s * 158, 302 + dy);
        g.lineTo(256 + s * (170 + r), 302 + dy - r * 0.6);
        g.lineTo(256 + s * (170 + r), 302 + dy + r * 0.6);
        g.closePath();
        g.fill();
      }
    }

    // 白口罩（嘴周）+ 下巴
    g.fillStyle = '#fdf8ee';
    g.beginPath();
    g.ellipse(256, 352, 98, 68, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(256, 400, 72, 42, 0, 0, Math.PI * 2);
    g.fill();

    // 眼睛：平时大圆眼带双高光；happy 时弯弯眯眼笑
    for (const s of [-1, 1]) {
      const ex = 256 + s * 80, ey = 290;
      if (happy) {
        g.beginPath();
        g.moveTo(ex - 30, ey + 12);
        g.quadraticCurveTo(ex, ey - 36, ex + 30, ey + 12);
        g.lineWidth = 13;
        g.strokeStyle = '#3d281a';
        g.stroke();
      } else {
        g.beginPath();
        g.ellipse(ex, ey, 30, 36, 0, 0, Math.PI * 2);
        g.fillStyle = '#3d281a';
        g.fill();
        g.beginPath();
        g.ellipse(ex - 10, ey - 13, 11, 13, -0.35, 0, Math.PI * 2);
        g.fillStyle = '#ffffff';
        g.fill();
        g.beginPath();
        g.arc(ex + 11, ey + 14, 5, 0, Math.PI * 2);
        g.fill();
      }
    }

    // 腮红
    for (const s of [-1, 1]) {
      g.beginPath();
      g.ellipse(256 + s * 126, 344, 27, 14, 0, 0, Math.PI * 2);
      g.fillStyle = 'rgba(240,126,140,0.4)';
      g.fill();
    }

    // 鼻子
    g.beginPath();
    g.moveTo(242, 344);
    g.lineTo(270, 344);
    g.quadraticCurveTo(262, 366, 256, 366);
    g.quadraticCurveTo(250, 366, 242, 344);
    g.closePath();
    g.fillStyle = PINK_D;
    g.fill();

    // ω 嘴
    g.strokeStyle = '#7c4a2e';
    g.lineWidth = 5;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(256, 368);
    g.lineTo(256, 376);
    g.moveTo(256, 376);
    g.quadraticCurveTo(246, 392, 232, 380);
    g.moveTo(256, 376);
    g.quadraticCurveTo(266, 392, 280, 380);
    g.stroke();

    // 胡须
    g.strokeStyle = 'rgba(255,251,243,0.95)';
    g.lineWidth = 4;
    for (const s of [-1, 1]) {
      for (const [dy, len, lift] of [[-14, 62, -16], [2, 72, 0], [18, 62, 16]]) {
        g.beginPath();
        g.moveTo(256 + s * 92, 346 + dy);
        g.quadraticCurveTo(256 + s * (92 + len * 0.6), 346 + dy + lift * 0.5, 256 + s * (92 + len), 346 + dy + lift);
        g.stroke();
      }
    }

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  const cat = new THREE.Group();
  cat.position.set(0, 0.4, -8.3);
  cat.scale.setScalar(1.15);
  let pawR = null;
  {
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 28, 20), catFur);
    body.scale.set(1.04, 1.18, 0.9);
    body.position.y = 1.2;
    body.castShadow = true;
    cat.add(body);
    const bodyShell = new THREE.Mesh(new THREE.SphereGeometry(1.06, 22, 16), catFurSoft);
    bodyShell.scale.set(1.04, 1.18, 0.9);
    bodyShell.position.y = 1.2;
    cat.add(bodyShell);
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.58, 18, 14), catWhite);
    chest.scale.set(1, 1.3, 0.55);
    chest.position.set(0, 1.44, 0.62);
    cat.add(chest);
    for (const sx of [-1, 1]) {
      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 10), catWhite);
      paw.scale.set(1.15, 0.72, 1.4);
      paw.position.set(sx * 0.5, 0.46, 0.82);
      paw.castShadow = true;
      cat.add(paw);
      if (sx === 1) pawR = paw;
    }
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.55, 0.5, -0.2),
      new THREE.Vector3(1.12, 0.38, -0.35),
      new THREE.Vector3(1.3, 0.55, -0.95),
      new THREE.Vector3(1.0, 0.95, -1.15),
      new THREE.Vector3(0.7, 1.1, -0.9),
    ]);
    const tail = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, 0.13, 10, false), catFur);
    tail.castShadow = true;
    cat.add(tail);
  }
  // 猫脸告示牌：画布贴图 + 永远正对镜头（原站 cat.png 的同款手法，但脸是我们自己画的）
  const catFaceTex = makeCatFaceTexture(false);
  const catHappyTex = makeCatFaceTexture(true);
  const catFaceMat = new THREE.MeshBasicMaterial({
    map: catFaceTex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, toneMapped: false,
  });
  const catFace = new THREE.Mesh(new THREE.PlaneGeometry(2.45, 2.45), catFaceMat);
  catFace.position.set(0, 3.02, 0.72);
  cat.add(catFace);
  catFace.lookAt(camera.position);
  scene.add(cat);
  const catPawBase = pawR ? pawR.position.clone() : new THREE.Vector3();
  const catFx = { bounce: 0, shake: 0 };
  let catClock = 0, blinkAt = 2.4 + Math.random() * 2, blinkEnd = -1;

  // ---------- 粒子（毡尘 / 火花） ----------
  const FX_N = 240;
  const fxGeo = new THREE.BufferGeometry();
  const fxPos = new Float32Array(FX_N * 3), fxCol = new Float32Array(FX_N * 3);
  for (let i = 0; i < FX_N; i++) fxPos[i * 3 + 1] = -50;
  fxGeo.setAttribute('position', new THREE.BufferAttribute(fxPos, 3));
  fxGeo.setAttribute('color', new THREE.BufferAttribute(fxCol, 3));
  const fxPts = new THREE.Points(fxGeo, new THREE.PointsMaterial({
    size: 0.09, vertexColors: true, transparent: true, opacity: 0.9,
    depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  fxPts.frustumCulled = false;
  scene.add(fxPts);
  const fx = Array.from({ length: FX_N }, () => ({ life: 0, max: 1, x: 0, y: -50, z: 0, vx: 0, vy: 0, vz: 0, r: 1, g: 1, b: 1, floorY: 0 }));
  let fxI = 0;
  const _c = new THREE.Color();
  function burst(x, y, z, n, sp, col, life = 0.45) {
    _c.set(col);
    for (let i = 0; i < n; i++) {
      const p = fx[fxI = (fxI + 1) % FX_N], a = Math.random() * Math.PI * 2, v = sp * (0.3 + Math.random());
      p.life = p.max = life * (0.5 + Math.random());
      p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(a) * v; p.vz = Math.sin(a) * v; p.vy = v * (0.4 + Math.random());
      p.r = _c.r; p.g = _c.g; p.b = _c.b;
      p.floorY = y - 0.05;
    }
  }
  function stepFx(dt) {
    let alive = false;
    for (let i = 0; i < FX_N; i++) {
      const p = fx[i];
      if (p.life > 0) {
        alive = true;
        p.life -= dt;
        p.vy -= 30 * dt;
        const damp = Math.exp(-3 * dt);
        p.vx *= damp; p.vz *= damp;
        p.x += p.vx * dt;
        p.y = Math.max(p.floorY, p.y + p.vy * dt);
        p.z += p.vz * dt;
        if (p.life <= 0) p.y = -50;
      }
      const k = Math.max(0, p.life / p.max);
      fxPos[i * 3] = p.x; fxPos[i * 3 + 1] = p.y; fxPos[i * 3 + 2] = p.z;
      fxCol[i * 3] = p.r * k; fxCol[i * 3 + 1] = p.g * k; fxCol[i * 3 + 2] = p.b * k;
    }
    fxGeo.attributes.position.needsUpdate = true;
    fxGeo.attributes.color.needsUpdate = true;
    return alive;
  }

  // ---------- 音效 ----------
  let clickBuf = null;
  const getClick = ctx => {
    if (!clickBuf) {
      clickBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.06), ctx.sampleRate);
      const d = clickBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.003));
    }
    const src = ctx.createBufferSource();
    src.buffer = clickBuf;
    return src;
  };
  // 短噪声过多个共振带 —— 硬物相击的质感
  function resonate(ctx, dest, list, k, rate = 1) {
    const t = ctx.currentTime;
    const src = getClick(ctx);
    src.playbackRate.value = rate * (0.92 + Math.random() * 0.16);
    for (const [f, q, g0] of list) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f * (0.95 + Math.random() * 0.1);
      bp.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = g0 * k * 0.35;
      src.connect(bp).connect(g).connect(dest);
    }
    src.start(t);
  }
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
  function meow(ctx, dest, up) {
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    const f0 = up ? 470 : 760;
    const f1 = up ? 780 : 380;
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.linearRampToValueAtTime(f1, t + 0.55);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 17;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 24;
    lfo.connect(lfoG).connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
    for (const [f, q] of [[900, 7], [1700, 8]]) {
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = f;
      bp.Q.value = q;
      osc.connect(bp).connect(g);
    }
    g.connect(dest);
    osc.start(t); lfo.start(t);
    osc.stop(t + 0.62); lfo.stop(t + 0.62);
  }
  audio.registerSounds({
    creak(ctx, dest, { p = 0 } = {}) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(70 + p * 70, t);
      osc.frequency.linearRampToValueAtTime(90 + p * 80, t + 0.06);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 700 + p * 900;
      bp.Q.value = 5;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.1, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      osc.connect(bp).connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.08);
    },
    shoot(ctx, dest, { p = 0.5 } = {}) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 1800;
      hp.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.2 * (0.4 + p), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.06);
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(180, t);
      osc.frequency.exponentialRampToValueAtTime(55, t + 0.12);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.3 * (0.4 + p), t + 0.01);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(g2).connect(dest);
      osc.start(t);
      osc.stop(t + 0.14);
      // 石头划风的「嗖——」
      const w = ctx.createBufferSource();
      w.buffer = getNoise(ctx).buffer;
      const bp2 = ctx.createBiquadFilter();
      bp2.type = 'bandpass';
      bp2.Q.value = 3;
      bp2.frequency.setValueAtTime(2400, t + 0.02);
      bp2.frequency.exponentialRampToValueAtTime(500, t + 0.4);
      const wg = ctx.createGain();
      wg.gain.setValueAtTime(0.0001, t);
      wg.gain.linearRampToValueAtTime(0.14 * (0.3 + p), t + 0.06);
      wg.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
      w.connect(bp2).connect(wg).connect(dest);
      w.start(t);
      w.stop(t + 0.42);
    },
    clack(ctx, dest, { k = 1 } = {}) {
      resonate(ctx, dest, [[3100, 20, 2.2], [4700, 24, 1.3], [1900, 12, 1.0], [7200, 18, 0.5]], k);
    },
    knock(ctx, dest, { k = 1 } = {}) {
      resonate(ctx, dest, [[1200, 7, 2.0], [2500, 10, 1.0], [560, 5, 1.4]], k);
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(240 + Math.random() * 30, t);
      osc.frequency.exponentialRampToValueAtTime(150, t + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.3 * k, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.15);
    },
    floor(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 600;
      lp.Q.value = 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.45, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
      src.connect(lp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.09);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(130, t);
      osc.frequency.exponentialRampToValueAtTime(70, t + 0.12);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.25, t);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      osc.connect(g2).connect(dest);
      osc.start(t);
      osc.stop(t + 0.14);
    },
    pata(ctx, dest) {
      resonate(ctx, dest, [[1700, 6, 1.2], [3400, 9, 0.6]], 0.6, 1.2);
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(210, t);
      osc.frequency.exponentialRampToValueAtTime(130, t + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.1, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);
    },
    meow(ctx, dest) { meow(ctx, dest, true); },
    aow(ctx, dest) { meow(ctx, dest, false); },
  });

  // ---------- 状态 ----------
  let core = createGame();
  let state = 'ready'; // ready | aim | fly | settle | cat | ending | result
  let turn = 'b';
  let lastShooter = 'b';
  let plan = null;
  let flyT = 0, settleT = 0, settleEnd = 0, endT = 0, catT = 0;
  let lastResult = null;
  let dirty = true;

  function updateStatus() {
    statusEl.textContent = i18n.t(state === 'result' ? 'result' : turn === 'b' ? 'yourTurn' : 'catTurn');
  }

  function applyLang() {
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    againBtn.textContent = i18n.t('playAgain');
    rLabel.textContent = i18n.t('result');
    updateStatus();
    if (lastResult) renderPanel(lastResult);
    dirty = true;
  }

  function renderPanel(res) {
    rLabel.textContent = i18n.t('result');
    const key = res.b > res.w ? 'win' : res.b < res.w ? 'lose' : 'draw';
    rResult.textContent = i18n.t(key);
    rCount.textContent = i18n.t('count', res.b, res.w);
    againBtn.textContent = i18n.t('playAgain');
  }

  function beginTurn(who) {
    const sh = core.shots();
    if (sh.b <= 0 && sh.w <= 0) { state = 'ending'; endT = 0; return; }
    if (sh[who] <= 0) { beginTurn(who === 'b' ? 'w' : 'b'); return; }
    turn = who;
    if (who === 'b') {
      state = 'ready';
      loadSling(slingB, 'b');
    } else {
      state = 'cat';
      catT = 0;
      plan = core.catMove();
      // 把猫的瞄准角归一到当前朝向附近（避免弹弓转大圈）
      while (plan.yaw - slingW.yaw > Math.PI) plan.yaw -= 2 * Math.PI;
      while (plan.yaw - slingW.yaw < -Math.PI) plan.yaw += 2 * Math.PI;
      loadSling(slingW, 'w');
    }
    updateStatus();
  }

  function fire(who, yaw, power) {
    const sl = who === 'b' ? slingB : slingW;
    const s = core.shoot(yaw, power, who);
    if (!s) { beginTurn(who === 'b' ? 'w' : 'b'); return; }
    sl.yaw = yaw;
    sl.holding = false;
    sl.hold = 0;
    sl.held.visible = false;
    sl.loaded = null;
    audio.play('shoot', { p: power });
    lastShooter = who;
    state = 'fly';
    flyT = 0;
    dirty = true;
    updatePiles();
  }

  function doSettle() {
    const res = core.settle();
    if (lastShooter === 'w') {
      if (res.flips.length >= 3 || res.corner || res.lostB > 0) {
        catFx.bounce = 0.001;
        setTimeout(() => audio.play('meow'), 380);
      }
    } else {
      if (res.flips.length >= 3 || res.corner || res.lostW > 0) {
        catFx.shake = 1;
        setTimeout(() => audio.play('aow'), 420);
      }
    }
    settleEnd = (res.flips.length ? 0.28 + (res.flips.length - 1) * 0.08 + 0.3 : 0.25) + 0.45;
    state = 'settle';
    settleT = 0;
    dirty = true;
  }

  function showResult() {
    state = 'result';
    const c = core.count();
    lastResult = { b: c.b, w: c.w };
    renderPanel(lastResult);
    panelEl.classList.add('on');
    updateStatus();
    if (c.w > c.b) { catFx.bounce = 0.001; setTimeout(() => audio.play('meow'), 300); }
    else if (c.b > c.w) { catFx.shake = 1; setTimeout(() => audio.play('aow'), 300); }
    dirty = true;
  }

  function reset() {
    for (const m of meshPool) m.visible = false;
    meshMap.clear();
    core = createGame();
    lastResult = null;
    panelEl.classList.remove('on');
    hintEl.classList.remove('off');
    for (const sl of [slingB, slingW]) {
      sl.yaw = sl.who === 1 ? 0 : Math.PI;
      sl.pull = sl.pv = sl.hold = 0;
      sl.holding = false;
      sl.held.visible = false;
      sl.loaded = null;
    }
    catFx.bounce = 0;
    catFx.shake = 0;
    beginTurn('b');
    dirty = true;
  }

  // ---------- 输入（拖拽 = 拉皮兜） ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const pullPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LAUNCH_Y);
  const _hit = new THREE.Vector3();
  function toPlane(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
    return ray.ray.intersectPlane(pullPlane, _hit) ? _hit.clone() : null;
  }
  let dragId = null, drag0 = null;
  let dragPx = { x: 0, y: 0 };
  const aim = { yaw: 0, power: 0 };
  const minDim = () => Math.min(window.innerWidth, window.innerHeight);

  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio.ensure();
    if (dragId !== null || state !== 'ready') return;
    const p = toPlane(e);
    if (!p) return;
    dragId = e.pointerId;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 老浏览器 */ }
    drag0 = p;
    dragPx = { x: e.clientX, y: e.clientY };
    state = 'aim';
    aim.yaw = slingB.yaw;
    aim.power = 0;
    slingB.holding = true;
    slingB.hold = 0;
    slingB.lastCreak = 0;
    hintEl.classList.add('off');
    dirty = true;
  }, { passive: false });

  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== dragId || state !== 'aim') return;
    const p = toPlane(e);
    const px = Math.hypot(e.clientX - dragPx.x, e.clientY - dragPx.y);
    if (p) {
      const dx = drag0.x - p.x, dz = drag0.z - p.z;
      if (px > 6 && dz < -1e-4) aim.yaw = clamp(rel(Math.atan2(-dx, -dz)), -0.75, 0.75);
    }
    aim.power = clamp(px / (0.45 * minDim()), 0, 1);
    slingB.yaw = aim.yaw;
    slingB.hold = aim.power;
    if (Math.abs(aim.power - slingB.lastCreak) > 0.1) {
      slingB.lastCreak = aim.power;
      audio.play('creak', { p: aim.power });
    }
    dirty = true;
  });

  const endDrag = e => {
    if (e.pointerId !== dragId) return;
    dragId = null;
    if (state !== 'aim') return;
    if (aim.power > 0.05) fire('b', aim.yaw, aim.power);
    else { state = 'ready'; slingB.holding = false; dirty = true; }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  againBtn.addEventListener('click', reset);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    dirty = true;
  });
  document.addEventListener('langchange', applyLang);

  // ---------- 事件 → 声音与粒子 ----------
  function drainEvents() {
    for (const ev of core.drain()) {
      if (ev.type === 'knock') {
        audio.play('knock', { k: Math.min(1, 0.25 + ev.vy / 30) });
        burst(ev.x, BOARD_TOP + 0.03, ev.z, Math.min(16, 3 + ev.vy * 0.4), 0.25 + ev.vy * 0.05, '#bfe6c0');
      } else if (ev.type === 'clack') {
        audio.play('clack', { k: Math.min(1, 0.2 + ev.vr / 25) });
        if (ev.vr > 3) burst(ev.x, ev.y + 0.03, ev.z, Math.min(12, 2 + ev.vr * 0.25), 0.35, '#fff6d0', 0.3);
      } else if (ev.type === 'floor') {
        audio.play('floor');
        burst(ev.x, FLOOR_Y + 0.03, ev.z, 8, 0.35, '#e9dca2');
      } else if (ev.type === 'pata') {
        audio.play('pata');
        burst(ev.x, BOARD_TOP + 0.12, ev.z, 4, 0.25, ev.color === 'b' ? '#8a8a8a' : '#ffffff', 0.35);
      }
    }
  }

  // ---------- 主循环 ----------
  const clock = new THREE.Clock();
  const _pouch = new THREE.Vector3();
  let acc = 0;

  function loop() {
    requestAnimationFrame(loop);
    const dt = Math.min(clock.getDelta(), 0.05);

    // 固定步长推物理（棋子飞行 / 弹跳 / 滑动 / 翻面 / 出盘淡出）
    acc += dt;
    while (acc >= STEP) {
      core.step(STEP);
      drainEvents();
      acc -= STEP;
    }
    const alpha = clamp(acc / STEP, 0, 1);

    // 皮兜弹簧：拉着时跟手，松手后弹回（带过冲）
    for (const sl of [slingB, slingW]) {
      if (sl.holding) {
        sl.pull += (sl.hold - sl.pull) * (1 - Math.exp(-30 * dt));
        sl.pv = 0;
      } else {
        sl.pv += (-900 * sl.pull - 14 * sl.pv) * dt;
        sl.pull += sl.pv * dt;
      }
      if (sl.pull < -0.2) { sl.pull = -0.2; sl.pv = 0; }
      poseSling(sl);
    }

    // 回合状态机
    if (state === 'fly') {
      flyT += dt;
      if ((flyT > 0.3 && !core.moving()) || flyT > 8) doSettle();
    } else if (state === 'settle') {
      settleT += dt;
      if (settleT > settleEnd) beginTurn(lastShooter === 'b' ? 'w' : 'b');
    } else if (state === 'cat') {
      catT += dt;
      slingW.yaw += (plan.yaw - slingW.yaw) * (1 - Math.exp(-6 * dt));
      const k = clamp((catT - 0.45) / 0.7, 0, 1);
      slingW.holding = catT > 0.45;
      slingW.hold = plan.power * k;
      if (slingW.holding && slingW.hold - slingW.lastCreak > 0.12) {
        slingW.lastCreak = slingW.hold;
        audio.play('creak', { p: slingW.hold });
      }
      if (catT > 1.35) {
        slingW.lastCreak = 0;
        slingW.yaw = plan.yaw;
        fire('w', plan.yaw, plan.power);
      }
    } else if (state === 'ending') {
      endT += dt;
      if (endT > 0.7) showResult();
    }

    // 猫的情绪：得意时蹦一下，吃瘪时甩头
    if (catFx.bounce > 0) { catFx.bounce += dt / 0.35; if (catFx.bounce >= 1) catFx.bounce = 0; }
    catFx.shake = Math.max(0, catFx.shake - dt * 1.4);
    cat.position.y = 0.4 + Math.sin(catFx.bounce * Math.PI) * 0.18;
    cat.rotation.z = Math.sin(performance.now() * 0.03) * catFx.shake * 0.08;

    // 猫脸：平时偶尔眨眼，得意蹦跳时换成眯眼笑
    catClock += dt;
    let happyFace = catFx.bounce > 0;
    if (!happyFace) {
      if (catClock >= blinkAt) { blinkEnd = catClock + 0.14; blinkAt = catClock + 2.4 + Math.random() * 3.2; }
      happyFace = catClock < blinkEnd;
    }
    const wantTex = happyFace ? catHappyTex : catFaceTex;
    const faceChanged = catFaceMat.map !== wantTex;
    catFaceMat.map = wantTex;

    // 猫爪：猫的回合伸出去按住皮兜，平时收在身前
    if (pawR) {
      let target = catPawBase;
      if (state === 'cat' || (state === 'fly' && lastShooter === 'w' && flyT < 0.5)) {
        slingW.pouch.getWorldPosition(_pouch);
        _pouch.y += 0.09;
        target = _pouch;
      }
      pawR.position.lerp(target, 1 - Math.exp(-8 * dt));
    }

    const fxAlive = stepFx(dt);

    const animating =
      state === 'aim' || state === 'fly' || state === 'settle' || state === 'cat' || state === 'ending'
      || fxAlive || catFx.bounce > 0 || catFx.shake > 0
      || Math.abs(slingB.pull) > 0.002 || Math.abs(slingW.pull) > 0.002
      || Math.abs(slingB.pv) > 0.02 || Math.abs(slingW.pv) > 0.02
      || (pawR && pawR.position.distanceTo(catPawBase) > 0.005);

    if (animating || dirty || faceChanged) {
      catFace.lookAt(camera.position);
      syncStones(alpha);
      renderer.render(scene, camera);
      dirty = false;
    }
  }

  applyLang();
  beginTurn('b');
  updatePiles();
  syncStones(0);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
