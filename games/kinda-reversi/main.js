// games/kinda-reversi/main.js — 榻榻米房间、弹弓、猫对手
// 规则与飞行结算全部在 core.js；这里只做场景、演出与回合驱动。
import * as THREE from '../../vendor/three/build/three.module.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';
import { createGame, landingFor, BOARD_HALF, STONE_RADIUS } from './core.js';

const BOARD_TOP = 1.0;
const STONE_Y = BOARD_TOP + 0.075;
const MAX_PULL_PX = 240;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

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
  const shareBtn = document.getElementById('share');
  const againBtn = document.getElementById('again');

  let lang = i18n.lang;
  const fmt = n => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'zh-CN').format(n);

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
  // 室内环境反射：让棋子、木台和猫的材质更有质感
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.position.set(0, 14.5, 11.5);
  camera.lookAt(0, 0.7, -0.2);

  scene.add(new THREE.HemisphereLight(0xfff7e8, 0x9b8458, 0.55));
  const key = new THREE.DirectionalLight(0xfff2dc, 1.7);
  key.position.set(6, 15, 9);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -10;
  key.shadow.camera.right = 10;
  key.shadow.camera.top = 12;
  key.shadow.camera.bottom = -12;
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 40;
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
    // 草席细编织：细密横向纹理 + 深浅交替
    for (let y = 0; y < 512; y += 4) {
      const a = 0.05 + (y % 8 === 0 ? 0.09 : 0.03);
      g.strokeStyle = `rgba(120,104,58,${a})`;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(512, y);
      g.stroke();
      g.strokeStyle = `rgba(255,246,214,${a * 0.8})`;
      g.beginPath();
      g.moveTo(0, y + 2);
      g.lineTo(512, y + 2);
      g.stroke();
    }
    // 竖直草纤维
    for (let x = 0; x < 512; x += 7) {
      g.strokeStyle = `rgba(130,112,66,${0.025 + Math.random() * 0.04})`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x + Math.random() * 2, 0);
      g.lineTo(x + Math.random() * 2, 512);
      g.stroke();
    }
    // 编织接缝（横向长条）
    for (let y = 0; y < 512; y += 128) {
      g.strokeStyle = 'rgba(110,94,52,0.18)';
      g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
    }
    // 席边黑边条（右、下两条，重复后形成榻榻米分格）
    g.fillStyle = '#3b3327';
    g.fillRect(498, 0, 14, 512);
    g.fillRect(0, 498, 512, 14);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    g.fillRect(492, 0, 6, 512);
    g.fillRect(0, 492, 512, 6);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 8);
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

  // ---------- 方形绿毡棋盘（木台 + 毡面 + 网格） ----------
  const boardSize = BOARD_HALF * 2; // 9
  const woodMatBoard = new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.75 });
  const boardBase = new THREE.Mesh(
    new THREE.BoxGeometry(boardSize + 0.8, 0.86, boardSize + 0.8),
    woodMatBoard
  );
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
    // 毡面噪点
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${Math.random() * 0.03})`;
      g.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
    }
    // 18×18 棋盘线
    const n = 18;
    const step = 1024 / n;
    g.strokeStyle = '#1d4a32';
    g.lineWidth = 4;
    for (let i = 1; i < n; i++) {
      g.beginPath(); g.moveTo(i * step, 0); g.lineTo(i * step, 1024); g.stroke();
      g.beginPath(); g.moveTo(0, i * step); g.lineTo(1024, i * step); g.stroke();
    }
    // 外框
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

  // ---------- 棋子 ----------
  const stoneGeo = new THREE.CylinderGeometry(STONE_RADIUS * 0.96, STONE_RADIUS * 0.96, 0.11, 28);
  const blackMat = new THREE.MeshStandardMaterial({ color: 0x17171c, roughness: 0.32, metalness: 0.15 });
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4efe4, roughness: 0.45 });

  const meshOf = new Map();
  const flipAnims = new Map(); // stone -> t (0..0.4)

  function syncStones() {
    const all = core.stones();
    for (const s of all) {
      let m = meshOf.get(s);
      if (!m) {
        m = new THREE.Mesh(stoneGeo, s.color === 'b' ? blackMat : whiteMat);
        scene.add(m);
        meshOf.set(s, m);
      }
      const fa = flipAnims.get(s);
      m.material = s.color === 'b' ? blackMat : whiteMat;
      m.visible = s.on && !s.flying;
      m.castShadow = true;
      m.position.set(s.x, STONE_Y + (fa ? Math.sin((fa / 0.4) * Math.PI) * 0.45 : 0), s.z);
      m.rotation.x = fa ? (fa / 0.4) * Math.PI : 0;
    }
  }

  // ---------- 弹弓 ----------
  const sling = new THREE.Group();
  sling.position.set(0, 2.3, 6.8);
  sling.scale.setScalar(1.3);
  scene.add(sling);
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a5a33, roughness: 0.85 });
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.7, 12), woodMat);
  handle.position.y = -0.85;
  sling.add(handle);
  const tipL = new THREE.Vector3(-0.3, 0.22, 0);
  const tipR = new THREE.Vector3(0.3, 0.22, 0);
  for (const tip of [tipL, tipR]) {
    const prong = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.62, 10), woodMat);
    prong.position.set(tip.x / 2, tip.y / 2, 0);
    prong.rotation.z = tip.x < 0 ? 0.48 : -0.48;
    sling.add(prong);
  }
  const pouch = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0x6d3f28, roughness: 0.9 })
  );
  sling.add(pouch);

  const bandMat = new THREE.LineBasicMaterial({ color: 0xb0342a });
  const bandGeoL = new THREE.BufferGeometry().setFromPoints([tipL, tipL]);
  const bandGeoR = new THREE.BufferGeometry().setFromPoints([tipR, tipR]);
  const bandL = new THREE.Line(bandGeoL, bandMat);
  const bandR = new THREE.Line(bandGeoR, bandMat);
  sling.add(bandL, bandR);

  const pouchTarget = new THREE.Vector3(0, 0.12, 0);
  let heldStone = null;
  function updateSling(pullX = 0, pullY = 0) {
    pouchTarget.set(
      clamp(pullX * 0.004, -0.55, 0.55),
      0.12 - clamp(pullY, 0, 400) * 0.0012,
      clamp(Math.hypot(pullX, pullY) * 0.0035, 0, 0.95)
    );
    pouch.position.copy(pouchTarget);
    if (heldStone) heldStone.position.copy(pouchTarget);
    const l = bandGeoL.attributes.position;
    l.setXYZ(0, tipL.x, tipL.y, tipL.z);
    l.setXYZ(1, pouchTarget.x, pouchTarget.y, pouchTarget.z);
    l.needsUpdate = true;
    const r = bandGeoR.attributes.position;
    r.setXYZ(0, tipR.x, tipR.y, tipR.z);
    r.setXYZ(1, pouchTarget.x, pouchTarget.y, pouchTarget.z);
    r.needsUpdate = true;
  }
  updateSling(0, 0);

  // 弹弓上待发的黑子（按下才出现）
  heldStone = new THREE.Mesh(stoneGeo, blackMat);
  heldStone.scale.setScalar(0.92);
  heldStone.position.copy(pouchTarget);
  heldStone.visible = false;
  sling.add(heldStone);

  // 画面近处的棋子堆（纯装饰，不参与对局）
  function makeStoneStack(color, x, z, n) {
    const mat = color === 'b' ? blackMat : whiteMat;
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(stoneGeo, mat);
      m.position.set(x + (Math.random() - 0.5) * 0.05, 0.06 + i * 0.113, z + (Math.random() - 0.5) * 0.05);
      m.rotation.y = Math.random() * Math.PI;
      m.castShadow = true;
      scene.add(m);
    }
  }
  makeStoneStack('w', -2.75, 6.15, 7);
  makeStoneStack('b', 2.75, 6.15, 7);
  {
    const stray = new THREE.Mesh(stoneGeo, whiteMat);
    stray.position.set(-3.7, 0.06, 5.35);
    stray.rotation.y = 0.7;
    stray.castShadow = true;
    scene.add(stray);
  }

  // ---------- 猫 ----------
  function makeStripeTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#d6a46a';
    g.fillRect(0, 0, 256, 256);
    // 竖向虎斑纹，边缘做毛边
    for (let x = 10; x < 256; x += 34) {
      g.fillStyle = 'rgba(120,74,38,0.85)';
      g.beginPath();
      g.moveTo(x, 0);
      for (let y = 0; y <= 256; y += 16) {
        g.lineTo(x + Math.sin(y * 0.12) * 4, y);
      }
      for (let y = 256; y >= 0; y -= 16) {
        g.lineTo(x + 11 + Math.sin(y * 0.1) * 4, y);
      }
      g.closePath();
      g.fill();
    }
    // 毛发噪点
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

  // 红色坐垫
  const cushion = new THREE.Group();
  cushion.position.set(0, 0, -5.95);
  cushion.scale.setScalar(1.15);
  {
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(2.7, 0.26, 2.7),
      new THREE.MeshStandardMaterial({ color: 0x8a2b28, roughness: 0.9 })
    );
    base.position.y = 0.14;
    base.castShadow = true;
    base.receiveShadow = true;
    cushion.add(base);
    const top = new THREE.Mesh(
      new THREE.BoxGeometry(2.3, 0.14, 2.3),
      new THREE.MeshStandardMaterial({ color: 0xa63a33, roughness: 0.85 })
    );
    top.position.y = 0.33;
    top.castShadow = true;
    top.receiveShadow = true;
    cushion.add(top);
  }
  scene.add(cushion);

  const cat = new THREE.Group();
  cat.position.set(0, 0.4, -5.85);
  cat.scale.setScalar(1.15);
  {
    const body = new THREE.Mesh(new THREE.SphereGeometry(1.0, 28, 20), catFur);
    body.scale.set(1, 1.18, 0.88);
    body.position.y = 1.2;
    body.castShadow = true;
    cat.add(body);

    const bodyShell = new THREE.Mesh(new THREE.SphereGeometry(1.06, 22, 16), catFurSoft);
    bodyShell.scale.set(1, 1.18, 0.88);
    bodyShell.position.y = 1.2;
    cat.add(bodyShell);

    // 白色胸毛
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.58, 18, 14), catWhite);
    chest.scale.set(1, 1.25, 0.55);
    chest.position.set(0, 1.45, 0.64);
    cat.add(chest);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.78, 28, 20), catFur);
    head.position.y = 2.55;
    head.castShadow = true;
    cat.add(head);

    const headShell = new THREE.Mesh(new THREE.SphereGeometry(0.83, 22, 16), catFurSoft);
    headShell.position.y = 2.55;
    cat.add(headShell);

    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.27, 0.52, 5), catFur);
      ear.position.set(sx * 0.46, 3.2, -0.02);
      ear.rotation.set(0.1, Math.PI / 4, sx * 0.12);
      ear.castShadow = true;
      cat.add(ear);
      const inner = new THREE.Mesh(
        new THREE.ConeGeometry(0.15, 0.34, 5),
        new THREE.MeshStandardMaterial({ color: 0xd9908a, roughness: 1 })
      );
      inner.position.set(sx * 0.46, 3.16, 0.06);
      inner.rotation.set(0.1, Math.PI / 4, sx * 0.12);
      cat.add(inner);

      // 大眼睛 + 高光
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), new THREE.MeshBasicMaterial({ color: 0x201d1a }));
      eye.position.set(sx * 0.29, 2.64, 0.7);
      cat.add(eye);
      const glint = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      glint.position.set(sx * 0.29 + 0.035, 2.68, 0.79);
      cat.add(glint);

      // 白爪
      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.23, 14, 10), catWhite);
      paw.scale.set(1.15, 0.72, 1.4);
      paw.position.set(sx * 0.5, 0.46, 0.82);
      paw.castShadow = true;
      cat.add(paw);

      // 胡须
      const wg = new THREE.BufferGeometry();
      const pts = [];
      for (let k = 0; k < 3; k++) {
        const y = 2.5 - k * 0.09;
        pts.push(sx * 0.18, y, 0.76, sx * 0.85, y + 0.03 - k * 0.02, 0.72);
      }
      wg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pts), 3));
      const whisker = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }));
      cat.add(whisker);
    }

    // 白脸颊 + 口鼻
    const cheekL = new THREE.Mesh(new THREE.SphereGeometry(0.3, 14, 10), catWhite);
    cheekL.scale.set(1.1, 0.7, 0.5);
    cheekL.position.set(-0.36, 2.36, 0.6);
    cat.add(cheekL);
    const cheekR = cheekL.clone();
    cheekR.position.x = 0.36;
    cat.add(cheekR);

    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.22, 14, 10), catWhite);
    muzzle.scale.set(1.1, 0.8, 0.7);
    muzzle.position.set(0, 2.38, 0.7);
    cat.add(muzzle);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), new THREE.MeshStandardMaterial({ color: 0xd98b8b, roughness: 0.7 }));
    nose.scale.set(1.25, 0.8, 0.8);
    nose.position.set(0, 2.42, 0.85);
    cat.add(nose);

    // 卷在身侧的尾巴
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
  scene.add(cat);
  const catPaw = cat.children.find(o => o.geometry && o.geometry.type === 'SphereGeometry' && o.position.y < 0.6);
  const catPawBase = catPaw ? catPaw.position.clone() : new THREE.Vector3();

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
    osc.start(t);
    lfo.start(t);
    osc.stop(t + 0.62);
    lfo.stop(t + 0.62);
  }

  audio.registerSounds({
    stretch(ctx, dest, { pitch = 1 } = {}) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 * pitch, t);
      osc.frequency.linearRampToValueAtTime(620 * pitch, t + 0.08);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.045, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.11);
    },
    shoot(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1200;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.24, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.1);

      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(700, t);
      osc.frequency.exponentialRampToValueAtTime(240, t + 0.28);
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.06, t + 0.02);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      osc.connect(g2).connect(dest);
      osc.start(t);
      osc.stop(t + 0.31);
    },
    land(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, t);
      osc.frequency.exponentialRampToValueAtTime(66, t + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.21);
    },
    flip(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2400;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.1, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.06);
    },
    meow(ctx, dest) { meow(ctx, dest, true); },
    aow(ctx, dest) { meow(ctx, dest, false); },
  });

  // ---------- 状态 ----------
  let core = createGame();
  let turn = 'b';
  let over = false;
  let dragging = false;
  let dragStart = { x: 0, y: 0 };
  let dragNow = { x: 0, y: 0 };
  let flight = null; // { stone, mesh, t, isCat, start }
  let catSwing = 0;
  let catTimer = null;
  let catShootTimer = null;
  let lastResult = null;
  let dirty = true;
  let stretchAt = 0;

  function updateStatus() {
    statusEl.textContent = i18n.t(turn === 'b' ? 'yourTurn' : 'catTurn');
  }

  function applyLang() {
    lang = i18n.lang;
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    shareBtn.textContent = i18n.t('shareBtn');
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
    shareBtn.textContent = i18n.t('shareBtn');
    againBtn.textContent = i18n.t('playAgain');
  }

  function clearTimers() {
    clearTimeout(catTimer);
    clearTimeout(catShootTimer);
    catTimer = catShootTimer = null;
  }

  function reset() {
    clearTimers();
    if (flight) { scene.remove(flight.mesh); flight = null; }
    for (const m of meshOf.values()) scene.remove(m);
    meshOf.clear();
    flipAnims.clear();
    core = createGame();
    turn = 'b';
    over = false;
    lastResult = null;
    dragging = false;
    catSwing = 0;
    hidePrediction();
    panelEl.classList.remove('on');
    hintEl.classList.remove('off');
    updateStatus();
    syncStones();
    dirty = true;
  }

  function endGame() {
    clearTimers();
    over = true;
    const c = core.count();
    lastResult = { b: c.b, w: c.w };
    renderPanel(lastResult);
    panelEl.classList.add('on');
    dirty = true;
  }

  function nextTurn() {
    if (over) return;
    const c = core.count();
    if (c.over) { endGame(); return; }
    if (turn === 'b') {
      if (c.bShots === 0) { turn = 'w'; nextTurn(); return; }
      updateStatus();
    } else {
      if (c.wShots === 0) { turn = 'b'; nextTurn(); return; }
      updateStatus();
      clearTimeout(catTimer);
      catTimer = setTimeout(catPlay, 1100);
    }
  }

  function catPlay() {
    if (over || turn !== 'w' || flight) return;
    const mv = core.catMove();
    catSwing = 1;
    audio.play('stretch', { pitch: 0.85 });
    catShootTimer = setTimeout(() => {
      if (over || turn !== 'w' || flight) return;
      const s = core.shoot(mv.aim, mv.power, 'w');
      if (!s) { turn = 'b'; nextTurn(); return; }
      audio.play('shoot');
      startFlight(s, true, landingFor(mv.aim, mv.power));
    }, 320);
  }

  // ---------- 飞行与结算 ----------
  function startFlight(stone, isCat, target) {
    const mesh = new THREE.Mesh(stoneGeo, stone.color === 'b' ? blackMat : whiteMat);
    const start = isCat ? new THREE.Vector3(0, 1.3, -4.8) : new THREE.Vector3(0, 2.5, 6.6);
    mesh.position.copy(start);
    scene.add(mesh);
    flight = {
      stone, mesh, t: 0, isCat, start,
      target: target ? new THREE.Vector3(target.x, BOARD_TOP, target.z) : null,
    };
    syncStones();
    dirty = true;
  }

  function finalizeFlight() {
    const { stone, mesh, isCat } = flight;
    scene.remove(mesh);
    flight = null;
    if (stone.on) {
      audio.play('land');
      const flips = core.resolve(stone);
      if (flips.length) {
        audio.play('flip');
        for (const f of flips) flipAnims.set(f, 0.001);
        if (isCat) audio.play('meow');
      } else if (isCat) {
        audio.play('aow');
      }
    }
    syncStones();
    turn = isCat ? 'b' : 'w';
    nextTurn();
    dirty = true;
  }

  // ---------- 输入 ----------
  canvas.addEventListener('pointerdown', e => {
    if (turn !== 'b' || over || flight) return;
    e.preventDefault();
    audio.ensure();
    dragging = true;
    dragStart = { x: e.clientX, y: e.clientY };
    dragNow = { ...dragStart };
    hintEl.classList.add('off');
    if (heldStone) heldStone.visible = true;
    dirty = true;
  }, { passive: false });

  canvas.addEventListener('pointermove', e => {
    if (!dragging) return;
    dragNow = { x: e.clientX, y: e.clientY };
    const dx = dragNow.x - dragStart.x;
    const dy = dragNow.y - dragStart.y;
    const pull = Math.hypot(dx, dy);
    const now = performance.now();
    if (pull > 20 && now - stretchAt > 130) {
      stretchAt = now;
      audio.play('stretch', { pitch: clamp(0.8 + pull / 500, 0.8, 1.5) });
    }
    updateSling(dx, dy);
    dirty = true;
  });

  const releaseDrag = () => {
    if (!dragging) return;
    dragging = false;
    updateSling(0, 0);
    if (heldStone) heldStone.visible = false;
    const dx = dragNow.x - dragStart.x;
    const dy = dragNow.y - dragStart.y;
    const pull = Math.hypot(dx, dy);
    if (pull < 20 || turn !== 'b' || over || flight) { dirty = true; return; }
    const aim = Math.atan2(-dx, dy);
    const power = clamp(pull / MAX_PULL_PX, 0, 1);
    const s = core.shoot(aim, power, 'b');
    if (!s) { nextTurn(); return; }
    audio.play('shoot');
    startFlight(s, false);
  };
  window.addEventListener('pointerup', releaseDrag);
  window.addEventListener('pointercancel', releaseDrag);

  shareBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const key = lastResult.b > lastResult.w ? 'win' : lastResult.b < lastResult.w ? 'lose' : 'draw';
    const text = i18n.t('share', lastResult.b, lastResult.w, i18n.t(key));
    const url = 'https://x.com/intent/post?text=' + encodeURIComponent(text)
      + '&url=' + encodeURIComponent(location.href);
    window.open(url, '_blank', 'noopener');
  });
  againBtn.addEventListener('click', reset);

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

    if (flight) {
      core.step(dt);
      flight.t += dt;
      const s = flight.stone;
      const arc = Math.sin(Math.min(flight.t / 0.9, 1) * Math.PI) * 1.15;
      if (flight.isCat && flight.target) {
        const k = clamp(flight.t / 0.75, 0, 1);
        const e = 1 - Math.pow(1 - k, 2);
        flight.mesh.position.set(
          flight.start.x + (flight.target.x - flight.start.x) * e,
          BOARD_TOP + 0.1 + Math.sin(k * Math.PI) * 1.25,
          flight.start.z + (flight.target.z - flight.start.z) * e
        );
      } else {
        flight.mesh.position.set(s.x, BOARD_TOP + 0.1 + arc, s.z);
      }
      flight.mesh.rotation.x += dt * 22;
      if (!s.flying) finalizeFlight();
      animating = true;
    }

    if (flipAnims.size) {
      for (const [s, t] of flipAnims) {
        const nt = t + dt;
        if (nt >= 0.4) flipAnims.delete(s);
        else flipAnims.set(s, nt);
      }
      animating = true;
    }

    if (catSwing > 0) {
      catSwing = Math.max(0, catSwing - dt * 3);
      if (catPaw) {
        catPaw.position.set(
          catPawBase.x,
          catPawBase.y + Math.sin(catSwing * Math.PI) * 0.25,
          catPawBase.z + Math.sin(catSwing * Math.PI) * 0.2
        );
      }
      animating = true;
    }

    if (dragging) animating = true;

    if (animating || dirty) {
      syncStones();
      renderer.render(scene, camera);
      dirty = false;
    }
  }

  syncStones();
  updateStatus();
  applyLang();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
