// games/kinda-reversi/main.js — 榻榻米房间、弹弓、猫对手
// 规则与飞行结算全部在 core.js；这里只做场景、演出与回合驱动。
import * as THREE from '../../vendor/three/build/three.module.js';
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

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe8d9bd);

  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.position.set(0, 10.5, 13.5);
  camera.lookAt(0, 0.8, 0.4);

  scene.add(new THREE.HemisphereLight(0xfff6e4, 0x8f7a52, 1.1));
  const key = new THREE.DirectionalLight(0xfff0d6, 1.5);
  key.position.set(5, 12, 7);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xdfeaff, 0.4);
  fill.position.set(-6, 8, -6);
  scene.add(fill);

  // ---------- 榻榻米 ----------
  function makeTatamiTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#d8c795';
    g.fillRect(0, 0, 512, 512);
    // 草席编织
    for (let y = 0; y < 512; y += 8) {
      g.strokeStyle = `rgba(150,130,75,${0.12 + (y % 16 === 0 ? 0.1 : 0.04)})`;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(0, y);
      g.lineTo(512, y);
      g.stroke();
    }
    for (let x = 0; x < 512; x += 24) {
      g.strokeStyle = 'rgba(110,95,55,0.14)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 512);
      g.stroke();
    }
    // 席边黑条
    g.fillStyle = '#3c3428';
    g.fillRect(0, 0, 512, 10);
    g.fillRect(0, 502, 512, 10);
    g.fillRect(0, 0, 10, 512);
    g.fillRect(502, 0, 10, 512);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ map: makeTatamiTexture(), roughness: 0.95 })
  );
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // ---------- 障子 ----------
  function makeShojiTexture() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#f6f0e2';
    g.fillRect(0, 0, 512, 256);
    g.strokeStyle = '#8a6a44';
    g.lineWidth = 10;
    for (let x = 0; x <= 512; x += 128) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke();
    }
    for (let y = 0; y <= 256; y += 64) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke();
    }
    g.lineWidth = 18;
    g.strokeRect(0, 0, 512, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const shoji = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 8),
    new THREE.MeshStandardMaterial({ map: makeShojiTexture(), roughness: 0.9, emissive: 0x2a2418, emissiveIntensity: 0.15 })
  );
  shoji.position.set(0, 4, -9);
  scene.add(shoji);

  // ---------- 棋盘 ----------
  const pedestal = new THREE.Mesh(
    new THREE.CylinderGeometry(BOARD_HALF + 0.35, BOARD_HALF + 0.55, 0.85, 48),
    new THREE.MeshStandardMaterial({ color: 0x6d4a2c, roughness: 0.8 })
  );
  pedestal.position.y = 0.45;
  scene.add(pedestal);

  function makeFeltTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#2f7d4f';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `rgba(255,255,255,${Math.random() * 0.025})`;
      g.fillRect(Math.random() * 512, Math.random() * 512, 2, 2);
    }
    g.strokeStyle = '#1f4b33';
    g.lineWidth = 14;
    g.beginPath(); g.arc(256, 256, 238, 0, Math.PI * 2); g.stroke();
    // 四星点
    g.fillStyle = '#1f4b33';
    for (const [x, y] of [[176, 176], [336, 176], [176, 336], [336, 336]]) {
      g.beginPath(); g.arc(x, y, 11, 0, Math.PI * 2); g.fill();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const felt = new THREE.Mesh(
    new THREE.CircleGeometry(BOARD_HALF, 64),
    new THREE.MeshStandardMaterial({ map: makeFeltTexture(), roughness: 0.92 })
  );
  felt.rotation.x = -Math.PI / 2;
  felt.position.y = BOARD_TOP + 0.002;
  scene.add(felt);

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(BOARD_HALF, 0.08, 8, 64),
    new THREE.MeshStandardMaterial({ color: 0x3a2a1c, roughness: 0.7 })
  );
  rim.rotation.x = -Math.PI / 2;
  rim.position.y = BOARD_TOP;
  scene.add(rim);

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
  function updateSling(pullX = 0, pullY = 0) {
    pouchTarget.set(
      clamp(pullX * 0.004, -0.55, 0.55),
      0.12 - clamp(pullY, 0, 400) * 0.0012,
      clamp(Math.hypot(pullX, pullY) * 0.0035, 0, 0.95)
    );
    pouch.position.copy(pouchTarget);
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

  // ---------- 落点预测 ----------
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.26, 0.42, 30),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, side: THREE.DoubleSide })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = BOARD_TOP + 0.015;
  ring.visible = false;
  scene.add(ring);

  const dashGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
  const dashMat = new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.28, gapSize: 0.18, transparent: true, opacity: 0.7 });
  const dashLine = new THREE.Line(dashGeo, dashMat);
  dashLine.visible = false;
  scene.add(dashLine);

  function updatePrediction(aim, power) {
    const p = landingFor(aim, power);
    const inside = Math.abs(p.x) <= BOARD_HALF && Math.abs(p.z) <= BOARD_HALF;
    ring.visible = inside;
    dashLine.visible = inside;
    if (!inside) return;
    ring.position.set(p.x, BOARD_TOP + 0.015, p.z);
    const arr = dashGeo.attributes.position;
    arr.setXYZ(0, 0, 1.35, 6.6);
    arr.setXYZ(1, p.x, BOARD_TOP + 0.05, p.z);
    arr.needsUpdate = true;
    dashLine.computeLineDistances();
  }
  function hidePrediction() {
    ring.visible = false;
    dashLine.visible = false;
  }

  // ---------- 猫 ----------
  function makeStripeTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#d8a86a';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#8a5a30';
    for (let i = 0; i < 6; i++) g.fillRect(0, i * 22 + 5, 128, 8);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const catFur = new THREE.MeshStandardMaterial({ map: makeStripeTexture(), roughness: 0.95 });
  const catWhite = new THREE.MeshStandardMaterial({ color: 0xfaf5ea, roughness: 0.95 });
  const cat = new THREE.Group();
  cat.position.set(0, 0, -5.9);
  {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.95, 20, 16), catFur);
    body.scale.set(1, 1.15, 0.85);
    body.position.y = 1.05;
    cat.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 16), catFur);
    head.position.y = 2.15;
    cat.add(head);
    for (const sx of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.36, 4), catFur);
      ear.position.set(sx * 0.36, 2.98, 0);
      ear.rotation.y = Math.PI / 4;
      cat.add(ear);
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), new THREE.MeshBasicMaterial({ color: 0x1d1d22 }));
      eye.position.set(sx * 0.2, 2.22, 0.56);
      cat.add(eye);
      const paw = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), catWhite);
      paw.scale.set(1.15, 0.7, 1.35);
      paw.position.set(sx * 0.48, 0.36, 0.65);
      cat.add(paw);
    }
    const muzzle = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), catWhite);
    muzzle.scale.set(1.1, 0.8, 0.7);
    muzzle.position.set(0, 2.05, 0.55);
    cat.add(muzzle);
    const nose = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xd98b8b }));
    nose.position.set(0, 2.08, 0.68);
    cat.add(nose);
    const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.5, 10), catFur);
    tail.position.set(0, 0.9, -0.9);
    tail.rotation.x = 0.9;
    cat.add(tail);
  }
  scene.add(cat);
  const catPaw = cat.children.find(o => o.geometry && o.geometry.type === 'SphereGeometry' && o.position.y < 0.5);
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
    const pow = clamp(pull / MAX_PULL_PX, 0, 1);
    const aim = Math.atan2(-dx, dy);
    updatePrediction(aim, pow);
    dirty = true;
  });

  const releaseDrag = () => {
    if (!dragging) return;
    dragging = false;
    updateSling(0, 0);
    hidePrediction();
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
