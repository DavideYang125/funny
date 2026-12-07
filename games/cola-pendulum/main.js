// games/cola-pendulum/main.js — three.js 渲染与交互层
// core.js 负责物理与计分；这里只负责场景、输入、音效、结果面板。
import * as THREE from '../../vendor/three/build/three.module.js';
import { initI18n, renderHeader, makeAudio, makeStore, preventLongPressDefaults } from '../../common.js';
import { createPendulum } from './core.js';

const PIVOT_Y = 3.4;
const LINK_L = [0.95, 0.85, 0.75];
const FLIGHT_SECONDS = 4.0;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function start(L) {
  const i18n = initI18n({ zh: L.zh, en: L.en });
  renderHeader({ prefix: 'cola-pendulum' });
  preventLongPressDefaults();

  const store = makeStore('cola-pendulum');
  const audio = makeAudio('cola-pendulum');

  // ---------- DOM ----------
  const canvas = document.getElementById('cv');
  const hintEl = document.getElementById('hint');
  const hudEl = document.getElementById('hud');
  const panelEl = document.getElementById('panel');
  const rLabel = document.getElementById('r-label');
  const rNum = document.getElementById('r-num');
  const rUnit = document.getElementById('r-unit');
  const rBest = document.getElementById('r-best');
  const rNew = document.getElementById('r-new');
  const retryBtn = document.getElementById('retry');
  const shareBtn = document.getElementById('share');

  let lang = i18n.lang;
  const fmt = n => new Intl.NumberFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
    maximumFractionDigits: 0,
  }).format(Math.round(n));

  // ---------- 渲染器 / 相机 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 800);
  const CAM_CHARGE = new THREE.Vector3(0, 2.9, 8.4);
  const LOOK_CHARGE = new THREE.Vector3(0, 2.0, 0);
  camera.position.copy(CAM_CHARGE);
  camera.lookAt(LOOK_CHARGE);

  // ---------- 天空（球体渐变，随高度变暗） ----------
  const DAY_TOP = new THREE.Color(0x5fb4ff);
  const DAY_BOTTOM = new THREE.Color(0xe8f7ff);
  const SPACE_TOP = new THREE.Color(0x01020a);
  const SPACE_BOTTOM = new THREE.Color(0x0a1030);

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: DAY_TOP.clone() },
      bottomColor: { value: DAY_BOTTOM.clone() },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec3 vPos;
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      void main() {
        float h = normalize(vPos).y * 0.5 + 0.5;
        gl_FragColor = vec4(mix(bottomColor, topColor, smoothstep(0.0, 1.0, h)), 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // 星星（高度越高越明显）
  const starGeo = new THREE.BufferGeometry();
  {
    const N = 700;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const u = Math.random() * Math.PI * 2;
      const v = Math.acos(2 * Math.random() - 1);
      const r = 300;
      pos[i * 3] = Math.sin(v) * Math.cos(u) * r;
      pos[i * 3 + 1] = Math.cos(v) * r * 0.7 + 60;
      pos[i * 3 + 2] = Math.sin(v) * Math.sin(u) * r;
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  }
  const starMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);

  // ---------- 灯光 ----------
  scene.add(new THREE.HemisphereLight(0xd8ecff, 0x6f8f46, 1.15));
  const sunLight = new THREE.DirectionalLight(0xfff2d2, 1.7);
  sunLight.position.set(6, 11, 7);
  scene.add(sunLight);

  // ---------- 草地 ----------
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(90, 72),
    new THREE.MeshStandardMaterial({ color: 0x77c34f, roughness: 0.95 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  scene.add(ground);

  const groundInner = new THREE.Mesh(
    new THREE.CircleGeometry(26, 64),
    new THREE.MeshStandardMaterial({ color: 0x8fd35c, roughness: 0.95 })
  );
  groundInner.rotation.x = -Math.PI / 2;
  groundInner.position.y = 0;
  scene.add(groundInner);

  // 远山
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x5aa83f, roughness: 1 });
  for (let i = 0; i < 8; i++) {
    const hill = new THREE.Mesh(new THREE.SphereGeometry(8 + Math.random() * 6, 16, 12), hillMat);
    const a = (i / 8) * Math.PI * 2;
    hill.position.set(Math.cos(a) * 58, -6 + Math.random() * 2, Math.sin(a) * 58);
    hill.scale.y = 0.55;
    scene.add(hill);
  }

  // ---------- 云 ----------
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92, flatShading: true,
  });
  const cloudGeo = new THREE.SphereGeometry(1, 10, 8);
  const clouds = new THREE.Group();
  scene.add(clouds);
  for (let i = 0; i < 16; i++) {
    const cloud = new THREE.Group();
    const puffs = 4 + Math.floor(Math.random() * 4);
    for (let j = 0; j < puffs; j++) {
      const s = 0.7 + Math.random() * 1.5;
      const m = new THREE.Mesh(cloudGeo, cloudMat);
      m.position.set((j - puffs / 2) * 1.1 + Math.random() * 0.6, Math.random() * 0.5, Math.random() * 0.8 - 0.4);
      m.scale.set(s * 1.4, s * 0.7, s);
      cloud.add(m);
    }
    const a = Math.random() * Math.PI * 2;
    const r = 16 + Math.random() * 34;
    cloud.position.set(Math.cos(a) * r, 6 + Math.random() * 16, -Math.abs(Math.sin(a)) * r - 4);
    cloud.scale.setScalar(0.9 + Math.random() * 1.6);
    clouds.add(cloud);
  }

  // ---------- 小鸟 / 飞机 / 气球 ----------
  const birds = new THREE.Group();
  scene.add(birds);
  const birdMat = new THREE.MeshBasicMaterial({ color: 0x3c3a44, side: THREE.DoubleSide });
  for (let i = 0; i < 6; i++) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      0, 0, 0, -0.28, 0.10, 0, -0.18, 0, 0,
      0, 0, 0, 0.28, 0.10, 0, 0.18, 0, 0,
    ]), 3));
    const bird = new THREE.Mesh(geo, birdMat);
    bird.position.set(-8 + i * 2.6, 8 + Math.random() * 3, -16 - Math.random() * 8);
    birds.add(bird);
  }

  const plane = new THREE.Group();
  {
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf3f3f5, roughness: 0.4 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 2.6, 12), bodyMat);
    body.rotation.z = Math.PI / 2;
    plane.add(body);
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.1, 3.2), bodyMat);
    plane.add(wing);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 1.1), bodyMat);
    tail.position.x = -1.2;
    plane.add(tail);
  }
  plane.position.set(4, 15, -26);
  plane.visible = false;
  scene.add(plane);

  const balloon = new THREE.Group();
  {
    const skin = new THREE.Mesh(
      new THREE.SphereGeometry(0.9, 16, 14),
      new THREE.MeshStandardMaterial({ color: 0xe8543c, roughness: 0.6 })
    );
    skin.scale.y = 1.25;
    balloon.add(skin);
    const basket = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.4, 0.5),
      new THREE.MeshStandardMaterial({ color: 0x9a6b3f, roughness: 0.9 })
    );
    basket.position.y = -1.6;
    balloon.add(basket);
    const rope = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.8, 4),
      new THREE.MeshStandardMaterial({ color: 0x6f5a44 })
    );
    rope.position.y = -1.1;
    balloon.add(rope);
  }
  balloon.position.set(-7, 21, -22);
  balloon.visible = false;
  scene.add(balloon);

  // ---------- 摆锤 ----------
  const rodMat = new THREE.MeshStandardMaterial({ color: 0x9aa0ad, metalness: 0.75, roughness: 0.35 });
  const jointMat = new THREE.MeshStandardMaterial({ color: 0x414652, metalness: 0.6, roughness: 0.4 });
  const pivot = new THREE.Group();
  pivot.position.y = PIVOT_Y;
  scene.add(pivot);

  const beam = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 0.16, 0.16),
    new THREE.MeshStandardMaterial({ color: 0x6a5138, roughness: 0.85 })
  );
  beam.position.y = PIVOT_Y + 0.16;
  scene.add(beam);
  for (const sx of [-1, 1]) {
    const leg = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.09, PIVOT_Y + 0.16, 8),
      new THREE.MeshStandardMaterial({ color: 0x6a5138, roughness: 0.85 })
    );
    leg.position.set(sx * 1.1, (PIVOT_Y + 0.16) / 2, 0);
    scene.add(leg);
  }

  const linkGroups = [];
  let anchor = pivot;
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, LINK_L[i], 10), rodMat);
    rod.position.y = -LINK_L[i] / 2;
    g.add(rod);
    const joint = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), jointMat);
    g.add(joint);
    anchor.add(g);
    const next = new THREE.Group();
    next.position.y = -LINK_L[i];
    g.add(next);
    linkGroups.push(g);
    anchor = next;
  }

  function makeBottle() {
    const g = new THREE.Group();
    const glass = new THREE.MeshStandardMaterial({ color: 0x4b1308, roughness: 0.35, metalness: 0.1 });
    const red = new THREE.MeshStandardMaterial({ color: 0xd8232a, roughness: 0.5 });
    const white = new THREE.MeshStandardMaterial({ color: 0xf5efe6, roughness: 0.6 });

    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.13, 0.5, 18), glass);
    body.position.y = -0.3;
    g.add(body);

    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.131, 0.131, 0.2, 18), red);
    label.position.y = -0.31;
    g.add(label);

    const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.035, 18), white);
    stripe.position.y = -0.31;
    g.add(stripe);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.1, 0.12, 12), glass);
    neck.position.y = 0.0;
    g.add(neck);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.09, 12), red);
    cap.position.y = 0.09;
    g.add(cap);

    const shine = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 0.44, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })
    );
    shine.position.set(-0.075, -0.3, 0.06);
    g.add(shine);
    return g;
  }

  const bottleMesh = makeBottle();
  anchor.add(bottleMesh);

  // 飞出去的瓶子（发射时从摆锤末端接管）
  const flyingBottle = makeBottle();
  flyingBottle.visible = false;
  scene.add(flyingBottle);

  // 速度线
  const speedGroup = new THREE.Group();
  speedGroup.visible = false;
  {
    const segs = 26;
    const pos = new Float32Array(segs * 6);
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const r = 0.16 + Math.random() * 0.12;
      const len = 1.2 + Math.random() * 1.5;
      pos[i * 6] = Math.cos(a) * r;
      pos[i * 6 + 1] = -0.2;
      pos[i * 6 + 2] = Math.sin(a) * r;
      pos[i * 6 + 3] = Math.cos(a) * r * 1.7;
      pos[i * 6 + 4] = -0.2 - len;
      pos[i * 6 + 5] = Math.sin(a) * r * 1.7;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7, depthWrite: false });
    speedGroup.add(new THREE.LineSegments(geo, mat));
    speedGroup.userData.mat = mat;
  }
  scene.add(speedGroup);

  // ---------- 音效合成 ----------
  let noiseBuf = null;
  const getNoise = (ctx, seconds = 1) => {
    if (!noiseBuf) {
      const len = Math.floor(ctx.sampleRate * seconds);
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
    // 甩动风声：白噪 + 带通，截止频率随摆速
    whoosh(ctx, dest, { volume = 0.2, cutoff = 700 } = {}) {
      const src = getNoise(ctx);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = cutoff;
      bp.Q.value = 1.1;
      const gain = ctx.createGain();
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      src.connect(bp).connect(gain).connect(dest);
      src.start(t);
      src.stop(t + 0.26);
    },

    // 瓶塞"啵"
    pop(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(240, t);
      osc.frequency.exponentialRampToValueAtTime(70, t + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.3, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.11);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.12);

      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1800;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.25, t);
      g2.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
      src.connect(hp).connect(g2).connect(dest);
      src.start(t);
      src.stop(t + 0.06);
    },

    // 可乐"呲——"
    fizz(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2600;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.03, t + 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 1.45);
    },

    // 到顶"咻"下滑音
    descent(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1050, t);
      osc.frequency.exponentialRampToValueAtTime(320, t + 0.8);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.95);
    },
  });

  // ---------- 游戏状态 ----------
  let core = createPendulum();
  let phase = 'charge'; // charge | swing | flight | result
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let windTimer = 0;
  let flightT = 0;
  let displayHeight = 0;
  let finalHeight = 0;
  let flightStartY = 0;
  let lastResult = null;
  let dirty = true;

  const tmpVec = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();

  function applyPendulum() {
    const a = core.angles;
    linkGroups[0].rotation.z = a[0];
    linkGroups[1].rotation.z = a[1] - a[0];
    linkGroups[2].rotation.z = a[2] - a[1];
  }
  applyPendulum();

  function applyLang() {
    lang = i18n.lang;
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('chargeHint');
    retryBtn.textContent = i18n.t('retry');
    shareBtn.textContent = i18n.t('shareBtn');
    rUnit.textContent = i18n.t('unit');
    if (lastResult) renderPanel(lastResult);
    else {
      rLabel.textContent = i18n.t('result');
      rNum.textContent = '0';
      rBest.textContent = i18n.t('best', fmt(store.get('best', 0)));
    }
    if (hudEl.classList.contains('on')) hudEl.textContent = `${fmt(displayHeight)} ${i18n.t('unit')}`;
    dirty = true;
  }

  function renderPanel(res) {
    rLabel.textContent = i18n.t('result');
    rNum.textContent = fmt(res.h);
    rUnit.textContent = i18n.t('unit');
    rBest.textContent = i18n.t('best', fmt(res.best));
    rNew.hidden = !res.isNew;
    rNew.textContent = res.isNew ? i18n.t('newBest') : '';
    retryBtn.textContent = i18n.t('retry');
    shareBtn.textContent = i18n.t('shareBtn');
  }

  function reset() {
    core = createPendulum();
    phase = 'charge';
    dragging = false;
    windTimer = 0;
    flightT = 0;
    displayHeight = 0;
    finalHeight = 0;
    lastResult = null;
    applyPendulum();
    linkGroups.forEach(g => { g.rotation.z = 0; });
    applyPendulum();
    bottleMesh.visible = true;
    flyingBottle.visible = false;
    speedGroup.visible = false;
    panelEl.classList.remove('on');
    hudEl.classList.remove('on');
    hintEl.classList.remove('off');
    camera.position.copy(CAM_CHARGE);
    camera.lookAt(LOOK_CHARGE);
    updateSky(0);
    stars.material.opacity = 0;
    plane.visible = false;
    balloon.visible = false;
    applyLang();
    dirty = true;
  }

  const GROUND_DAY = new THREE.Color(0x77c34f);
  const GROUND_SPACE = new THREE.Color(0x22331a);
  const INNER_DAY = new THREE.Color(0x8fd35c);
  const INNER_SPACE = new THREE.Color(0x2c3f20);
  function updateSky(h) {
    const f = clamp(Math.log10(1 + h) / 5.4, 0, 1);
    skyMat.uniforms.topColor.value.copy(DAY_TOP).lerp(SPACE_TOP, f);
    skyMat.uniforms.bottomColor.value.copy(DAY_BOTTOM).lerp(SPACE_BOTTOM, f);
    starMat.opacity = clamp((f - 0.42) / 0.45, 0, 1);
    cloudMat.opacity = 0.92 * (1 - f * 0.6);
    plane.visible = h > 9000;
    balloon.visible = h > 25000;
    ground.material.color.copy(GROUND_DAY).lerp(GROUND_SPACE, f);
    groundInner.material.color.copy(INNER_DAY).lerp(INNER_SPACE, f);
  }

  function doLaunch() {
    const { height } = core.launch();
    finalHeight = height;
    phase = 'flight';
    flightT = 0;

    anchor.getWorldPosition(tmpVec);
    anchor.getWorldQuaternion(tmpQuat);
    flyingBottle.position.copy(tmpVec);
    flyingBottle.quaternion.copy(tmpQuat);
    flyingBottle.visible = true;
    bottleMesh.visible = false;
    flightStartY = tmpVec.y;

    speedGroup.position.copy(tmpVec);
    speedGroup.visible = true;
    speedGroup.userData.mat.opacity = 0.7;

    hudEl.classList.add('on');
    hintEl.classList.add('off');

    audio.play('pop');
    audio.play('fizz');
    dirty = true;
  }

  function updateFlight(dt) {
    flightT += dt;
    const p = clamp(flightT / FLIGHT_SECONDS, 0, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    displayHeight = finalHeight * ease;

    const alt = 3.2 * Math.log10(1 + displayHeight);
    flyingBottle.position.y = flightStartY + alt;
    flyingBottle.rotation.y += dt * 2.2;
    flyingBottle.rotation.z = Math.sin(flightT * 2.4) * 0.12;

    const camY = flyingBottle.position.y;
    const k = Math.min(1, dt * 4.5);
    camera.position.x += (0 - camera.position.x) * k;
    camera.position.y += (camY - 0.9 - camera.position.y) * k;
    camera.position.z += (7.4 - camera.position.z) * k;
    camera.lookAt(0, camY + 0.5, 0);

    updateSky(displayHeight);
    hudEl.textContent = `${fmt(displayHeight)} ${i18n.t('unit')}`;

    speedGroup.position.copy(flyingBottle.position);
    speedGroup.userData.mat.opacity = Math.max(0, 0.7 * (1 - flightT / 2.4));

    if (flightT >= FLIGHT_SECONDS + 0.25) showResult();
  }

  function showResult() {
    phase = 'result';
    hudEl.classList.remove('on');
    audio.play('descent');

    const h = Math.round(finalHeight);
    const best = Math.round(store.get('best', 0));
    const isNew = h > best;
    if (isNew) store.set('best', h);
    lastResult = { h, best: Math.max(best, h), isNew };
    renderPanel(lastResult);
    panelEl.classList.add('on');
    dirty = true;
  }

  function resetCameraAndState() {
    reset();
  }

  retryBtn.addEventListener('click', resetCameraAndState);
  shareBtn.addEventListener('click', () => {
    if (!lastResult) return;
    const text = i18n.t('share', fmt(lastResult.h));
    const url = 'https://x.com/intent/post?text=' + encodeURIComponent(text)
      + '&url=' + encodeURIComponent(location.href);
    window.open(url, '_blank', 'noopener');
  });

  // ---------- 输入 ----------
  canvas.addEventListener('pointerdown', e => {
    if (phase !== 'charge' || dragging) return;
    e.preventDefault();
    audio.ensure(); // 用户手势解锁音频
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件没有活动指针 */ }
    core.drag(0, 0); // 进入 drag 状态
    hintEl.classList.add('off');
    dirty = true;
  }, { passive: false });

  canvas.addEventListener('pointermove', e => {
    if (!dragging || phase !== 'charge') return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    core.drag(dx, dy);
    dirty = true;
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    if (phase === 'charge' && core.state === 'drag') {
      core.release();
      phase = 'swing';
      windTimer = 0;
    }
    dirty = true;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('lostpointercapture', endDrag);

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

  function tick() {
    requestAnimationFrame(tick);
    const dt = Math.min(clock.getDelta(), 0.05);
    let animated = false;

    if (phase === 'charge') {
      if (dragging) {
        core.step(dt);
        applyPendulum();
        animated = true;
      }
    } else if (phase === 'swing') {
      core.step(dt);
      applyPendulum();
      animated = true;

      // 摆速驱动的风声（节流触发）
      const ws = core.omegas;
      const speed = (Math.abs(ws[0]) + Math.abs(ws[1]) + Math.abs(ws[2])) / 3;
      windTimer += dt;
      if (windTimer > 0.16 && speed > 2.5) {
        windTimer = 0;
        audio.play('whoosh', {
          volume: clamp(speed / 40, 0.02, 0.16),
          cutoff: clamp(260 + speed * 90, 260, 2600),
        });
      }

      if (core.canLaunch()) doLaunch();
    } else if (phase === 'flight') {
      updateFlight(dt);
      animated = true;
    }

    if (animated || dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
  }

  // 初始
  updateSky(0);
  applyLang();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}
