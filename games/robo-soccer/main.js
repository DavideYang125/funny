// games/robo-soccer/main.js — 机器人足球：双足物理机器人 + 60 秒对抗赛
// 物理与双足控制在 robot.js（rapier，120Hz 固定步长）；这里做场景、外观、输入、AI、
// 比赛流程（读秒/进球/金球/终场）、踢球辅助、粒子与音效。渲染按 rAF 插值物理步。
import * as THREE from '../../vendor/three/build/three.module.min.js';
import R from '../../vendor/rapier/rapier.es.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';
import { createRobot, ROBOT_GROUPS, SIM_DT } from './robot.js';

// ---- 场地（半尺寸，米） ----
const HX = 4.5, HZ = 7;         // 球场半宽 / 半长
const GW = 1.5, GH = 1.5, GD = 1.0; // 球门半宽 / 横梁高 / 网深
const BALL_R = 0.26;
const GAME_T = 60;               // 一节 60 秒
const WALL_H = 0.6;
const SPAWN = [[0, -2.6], [0, 2.6]]; // 玩家 / 电脑 出生点（玩家攻 +z 球门）

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);

export function start(L) {
  const t0 = performance.now();
  const i18n = initI18n({ zh: L.zh, en: L.en });
  const head = renderHeader({ prefix: 'robo-soccer' });
  preventLongPressDefaults();
  const audio = makeAudio('robo-soccer');
  const T = i18n.t;

  const canvas = document.getElementById('cv');
  const hintEl = document.getElementById('hint');
  const msgEl = document.getElementById('msg');
  const scoreEl = document.getElementById('score');
  const clockEl = document.getElementById('clock');
  const camBtn = document.getElementById('cam');
  const kickBtn = document.getElementById('kickbtn');
  const restartBtn = document.getElementById('restart');
  const joyEl = document.getElementById('joy');
  const knobEl = document.getElementById('knob');
  const loadEl = document.getElementById('loading');

  // ---------- 渲染器 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const coarse = matchMedia('(pointer: coarse)').matches;
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0d16);
  scene.fog = new THREE.Fog(0x0a0d16, 30, 90);

  {
    const hemi = new THREE.HemisphereLight(0xbfd4ff, 0x1a2418, 0.75);
    scene.add(hemi);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(6, 14, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(coarse ? 1024 : 2048, coarse ? 1024 : 2048);
    key.shadow.camera.left = -HX - 1; key.shadow.camera.right = HX + 1;
    key.shadow.camera.top = HZ + 1.5; key.shadow.camera.bottom = -HZ - 1.5;
    key.shadow.camera.far = 40;
    key.shadow.bias = -0.002;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x88aaff, 0.5);
    fill.position.set(-8, 8, -6);
    scene.add(fill);
  }

  // ---------- 球场 ----------
  const pitchGroup = new THREE.Group();
  scene.add(pitchGroup);

  function pitchTexture() {
    const W = 512, H = 1024, c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    // 草皮条纹
    for (let i = 0; i < 10; i++) {
      g.fillStyle = i % 2 ? '#1d5c2c' : '#22692f';
      g.fillRect(0, i * H / 10, W, H / 10);
    }
    const im = g.getImageData(0, 0, W, H), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 10;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    g.putImageData(im, 0, 0);
    // 白线（球场坐标 → 贴图坐标：x∈[-HX,HX] → 0..W，z∈[-HZ,HZ] → H..0）
    const px = x => (x / (HX * 2) + 0.5) * W, pz = z => (1 - (z + HZ) / (HZ * 2)) * H;
    g.strokeStyle = '#e8f4e8'; g.lineWidth = 4; g.lineCap = 'round';
    g.strokeRect(px(-HX) + 2, pz(HZ) + 2, px(HX) - px(-HX) - 4, pz(-HZ) - pz(HZ) - 4);
    g.beginPath(); g.moveTo(px(-HX), pz(0)); g.lineTo(px(HX), pz(0)); g.stroke();
    g.beginPath(); g.arc(px(0), pz(0), px(1.6) - px(0), 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(px(0), pz(0), 5, 0, Math.PI * 2); g.fillStyle = '#e8f4e8'; g.fill();
    for (const s of [-1, 1]) {
      g.strokeRect(px(-2.6), s > 0 ? pz(-HZ) : pz(-HZ + 2.2), px(2.6) - px(-2.6), pz(-HZ + 2.2) - pz(-HZ));
      g.strokeRect(px(-1.1), s > 0 ? pz(s * HZ) : pz(s * HZ - 0.9), px(1.1) - px(-1.1), pz(s * (HZ - 0.9)) - pz(s * HZ));
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  {
    const ground = new THREE.Mesh(
      new THREE.BoxGeometry(HX * 2, 0.3, HZ * 2),
      new THREE.MeshStandardMaterial({ map: pitchTexture(), roughness: 0.95 })
    );
    ground.position.y = -0.15;
    ground.receiveShadow = true;
    pitchGroup.add(ground);
    // 球场外的地坪
    const apron = new THREE.Mesh(
      new THREE.BoxGeometry(HX * 2 + 7, 0.3, HZ * 2 + 5),
      new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 1 })
    );
    apron.position.y = -0.17;
    apron.receiveShadow = true;
    pitchGroup.add(apron);
  }

  // ---------- 广告板 + 围墙 + 灯 ----------
  const glowTexture = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const adMat = (() => {
    const c = document.createElement('canvas');
    c.width = 1024; c.height = 96;
    const g = c.getContext('2d');
    const cols = ['#17335f', '#7a2c14', '#155a4a', '#5c2168', '#6b5a12'];
    for (let i = 0; i < 8; i++) {
      g.fillStyle = cols[i % cols.length];
      g.fillRect(i * 128, 0, 128, 96);
    }
    g.fillStyle = '#fff';
    g.font = 'bold 44px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('FUNNY ROBO CUP', 512, 50);
    // 小猫脸点缀（站里全是猫，广告位也得是）
    for (const x of [90, 300, 724, 934]) {
      g.beginPath(); g.arc(x, 48, 20, 0, Math.PI * 2); g.fillStyle = '#ffd9a8'; g.fill();
      g.beginPath(); g.moveTo(x - 20, 40); g.lineTo(x - 24, 22); g.lineTo(x - 8, 32); g.fill();
      g.beginPath(); g.moveTo(x + 20, 40); g.lineTo(x + 24, 22); g.lineTo(x + 8, 32); g.fill();
      g.fillStyle = '#221a10';
      g.beginPath(); g.arc(x - 7, 45, 2.5, 0, Math.PI * 2); g.arc(x + 7, 45, 2.5, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#221a10'; g.lineWidth = 2;
      g.beginPath(); g.arc(x, 53, 6, 0.15, Math.PI - 0.15); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 });
  })();
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2a3242, roughness: 0.8 });
  const goalPostMat = new THREE.MeshStandardMaterial({ color: 0xf2f5f8, roughness: 0.3, metalness: 0.3 });
  {
    const adH = 0.62;
    for (const s of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.12, adH, HZ * 2 - 1.2), adMat);
      side.position.set(s * (HX + 0.2), adH / 2, 0);
      pitchGroup.add(side);
      for (const e of [-1, 1]) {
        const seg = (HX - GW) / 2;
        const end = new THREE.Mesh(new THREE.BoxGeometry(seg, adH, 0.12), adMat);
        end.position.set(e * (GW + seg / 2), adH / 2, s * (HZ + 0.2));
        pitchGroup.add(end);
        const corner = new THREE.Mesh(new THREE.BoxGeometry(1.3, adH, 0.12), wallMat);
        corner.position.set(s * (HX - 0.25), adH / 2, e * (HZ - 0.25));
        corner.rotation.y = s * e * Math.PI / 4;
        pitchGroup.add(corner);
      }
    }
    // 四根灯柱
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x39404e, roughness: 0.6 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff7d8, emissive: 0xfff2b0, emissiveIntensity: 2.2 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 9, 8), poleMat);
      pole.position.set(sx * (HX + 2.4), 4.5, sz * (HZ + 2));
      pitchGroup.add(pole);
      const head = new THREE.Group();
      for (let i = -1; i <= 1; i++) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 8), lampMat);
        lamp.position.x = i * 0.55;
        head.add(lamp);
      }
      head.position.set(sx * (HX + 2.4), 9, sz * (HZ + 2));
      head.lookAt(0, 0, 0);
      pitchGroup.add(head);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture, color: 0xfff2c0, transparent: true, opacity: 0.35, depthWrite: false,
      }));
      glow.scale.set(4, 4, 1);
      glow.position.copy(head.position);
      pitchGroup.add(glow);
    }
  }

  // ---------- 球门 ----------
  const netMat = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.strokeStyle = 'rgba(240,248,255,0.8)'; g.lineWidth = 2;
    for (let i = 0; i <= 128; i += 16) {
      g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke();
      g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    return new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
  })();
  const nets = []; // 每个球门一张网（受击会晃）
  function buildGoal(sz) {
    const g = new THREE.Group();
    const postGeo = new THREE.CylinderGeometry(0.05, 0.05, GH, 10);
    for (const sx of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, goalPostMat);
      post.position.set(sx * GW, GH / 2, 0);
      post.castShadow = true;
      g.add(post);
    }
    const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, GW * 2, 10), goalPostMat);
    bar.rotation.z = Math.PI / 2;
    bar.position.y = GH;
    g.add(bar);
    const net = new THREE.Group();
    const back = new THREE.Mesh(new THREE.PlaneGeometry(GW * 2, GH), netMat.clone());
    back.material.map = back.material.map.clone();
    back.material.map.repeat.set(6, 5);
    back.position.set(0, GH / 2, sz * (GD));
    back.rotation.y = Math.PI;
    net.add(back);
    for (const sx of [-1, 1]) {
      const sideNet = new THREE.Mesh(new THREE.PlaneGeometry(GD, GH), netMat.clone());
      sideNet.material.map = sideNet.material.map.clone();
      sideNet.material.map.repeat.set(4, 5);
      sideNet.rotation.y = Math.PI / 2;
      sideNet.position.set(sx * GW, GH / 2, sz * (GD / 2));
      net.add(sideNet);
    }
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(GW * 2, GD), netMat.clone());
    roof.material.map = roof.material.map.clone();
    roof.material.map.repeat.set(6, 3);
    roof.rotation.x = -sz * Math.PI / 2;
    roof.position.set(0, GH, sz * (GD / 2));
    net.add(roof);
    g.add(net);
    g.position.z = sz * HZ;
    pitchGroup.add(g);
    nets.push({ group: g, net, sz, shake: 0, phase: 0 });
  }
  buildGoal(1); buildGoal(-1);

  // ---------- 球 ----------
  function ballTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, 256, 256);
    const pent = (x, y, r, rot) => {
      g.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = rot + i * Math.PI * 2 / 5 - Math.PI / 2;
        g[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
      }
      g.closePath(); g.fillStyle = '#20242c'; g.fill();
    };
    for (const [x, y, r] of [[36, 60, 26], [130, 30, 24], [220, 70, 25], [70, 150, 27], [165, 130, 26], [250, 160, 22], [35, 230, 24], [130, 220, 27], [215, 225, 24], [250, 20, 18]]) pent(x, y, r, x * 0.7);
    g.strokeStyle = '#c9c9c4'; g.lineWidth = 3;
    for (const y of [0, 128, 256]) { g.beginPath(); g.moveTo(0, y === 256 ? 255 : y); g.lineTo(256, y === 256 ? 255 : y); g.stroke(); }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const ballMesh = new THREE.Mesh(
    new THREE.SphereGeometry(BALL_R, 26, 18),
    new THREE.MeshStandardMaterial({ map: ballTexture(), roughness: 0.45 })
  );
  ballMesh.castShadow = true;
  scene.add(ballMesh);
  const marker = new THREE.Mesh(
    new THREE.RingGeometry(0.32, 0.42, 28),
    new THREE.MeshBasicMaterial({ color: 0x7fe0ff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false })
  );
  marker.rotation.x = -Math.PI / 2;
  marker.position.y = 0.012;
  scene.add(marker);

  // ---------- 机器人外观 ----------
  const TEAM = [
    { body: 0x2f6fd8, accent: 0x59e2ff, dark: 0x27384e, num: '1' },
    { body: 0xd86a2b, accent: 0xffc21a, dark: 0x4e3327, num: '2' },
  ];
  function chestTexture(team) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const t = TEAM[team];
    g.fillStyle = '#' + t.body.toString(16).padStart(6, '0');
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#' + t.accent.toString(16).padStart(6, '0');
    g.fillRect(0, 92, 128, 36);
    g.fillStyle = '#ffffff';
    g.font = 'bold 64px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(t.num, 64, 56);
    const tx = new THREE.CanvasTexture(c);
    tx.colorSpace = THREE.SRGBColorSpace;
    return tx;
  }
  function buildRobotVisual(team) {
    const t = TEAM[team];
    const mat = { body: null, dark: null, accent: null };
    mat.body = new THREE.MeshStandardMaterial({ color: t.body, roughness: 0.55 });
    mat.dark = new THREE.MeshStandardMaterial({ color: t.dark, roughness: 0.7 });
    mat.accent = new THREE.MeshStandardMaterial({ color: t.accent, roughness: 0.35, emissive: t.accent, emissiveIntensity: 0.25 });
    const root = new THREE.Group();
    const meshes = {};
    function add(name, geo, m, x, y, z) {
      const mesh = new THREE.Mesh(geo, m);
      mesh.castShadow = true;
      mesh.position.set(x, y, z);
      mesh.userData.pp = new THREE.Vector3(); mesh.userData.pq = new THREE.Quaternion();
      mesh.userData.cp = new THREE.Vector3(x, y, z); mesh.userData.cq = new THREE.Quaternion();
      root.add(mesh);
      meshes[name] = mesh;
      return mesh;
    }
    add('pelvis', new THREE.BoxGeometry(0.3, 0.14, 0.2), mat.dark, 0, 0.92, 0);
    const torso = add('torso', new THREE.BoxGeometry(0.38, 0.44, 0.24), new THREE.MeshStandardMaterial({ map: chestTexture(team), roughness: 0.55 }), 0, 1.22, 0);
    // 肩部装饰
    for (const sx of [-1, 1]) {
      const sh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.14), mat.accent);
      sh.position.set(sx * 0.21, 0.18, 0);
      torso.add(sh);
    }
    const head = add('head', new THREE.BoxGeometry(0.24, 0.18, 0.2), mat.dark, 0, 1.6, 0);
    // 面板 + 眼睛 + 天线
    const face = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.12, 0.02), new THREE.MeshStandardMaterial({ color: 0x10141c, roughness: 0.3 }));
    face.position.set(0, 0.01, 0.105);
    head.add(face);
    const eyes = [];
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), new THREE.MeshStandardMaterial({ color: t.accent, emissive: t.accent, emissiveIntensity: 2.5 }));
      eye.position.set(sx * 0.05, 0.015, 0.118);
      head.add(eye);
      eyes.push(eye);
    }
    const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.16, 6), mat.accent);
    antenna.position.set(0.06, 0.16, -0.02);
    head.add(antenna);
    const bob = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), mat.accent);
    bob.position.set(0.06, 0.25, -0.02);
    head.add(bob);
    for (const s of [-1, 1]) {
      const k = s < 0 ? 'R' : 'L';
      add('thigh' + k, new THREE.CapsuleGeometry(0.1, 0.22, 6, 12), mat.body, s * 0.1, 0.67, 0);
      add('shin' + k, new THREE.CapsuleGeometry(0.09, 0.2, 6, 12), mat.dark, s * 0.1, 0.28, 0);
      const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), mat.accent);
      kneeCap.position.set(0, 0.2, 0);
      meshes['shin' + k].add(kneeCap);
      add('foot' + k, new THREE.BoxGeometry(0.14, 0.09, 0.25), mat.body, s * 0.1, 0.045, 0.03);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.02, 0.27), mat.accent);
      sole.position.set(0, -0.045, 0.01);
      meshes['foot' + k].add(sole);
      add('upper' + k, new THREE.CapsuleGeometry(0.07, 0.15, 6, 10), mat.body, s * 0.25, 1.235, 0);
      add('fore' + k, new THREE.CapsuleGeometry(0.06, 0.15, 6, 10), mat.dark, s * 0.25, 0.94, 0);
    }
    scene.add(root);
    return { root, meshes, eyes, team };
  }
  const visuals = [buildRobotVisual(0), buildRobotVisual(1)];

  // ---------- 音效 ----------
  function tone(ctx, dest, { type = 'sine', f0 = 440, f1, t = 0.2, g = 0.25, a = 0.004, vibF = 0, vibD = 0, filt, delay = 0 }) {
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + t);
    let node = o;
    if (vibF) {
      const v = ctx.createOscillator(), vg = ctx.createGain();
      v.frequency.value = vibF; vg.gain.value = vibD;
      v.connect(vg); vg.connect(o.frequency);
      v.start(t0); v.stop(t0 + t + 0.05);
    }
    if (filt) {
      const bq = ctx.createBiquadFilter();
      bq.type = filt.type; bq.frequency.value = filt.f; bq.Q.value = filt.q ?? 1;
      node.connect(bq); node = bq;
    }
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0, t0);
    gn.gain.linearRampToValueAtTime(g, t0 + a);
    gn.gain.exponentialRampToValueAtTime(0.001, t0 + t);
    node.connect(gn); gn.connect(dest);
    o.start(t0); o.stop(t0 + t + 0.05);
  }
  function noise(ctx, dest, { t = 0.3, g = 0.2, a = 0.01, f = 1200, q = 1, type = 'bandpass', f1, delay = 0 }) {
    const t0 = ctx.currentTime + delay;
    const len = Math.ceil(ctx.sampleRate * (t + 0.05));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bq = ctx.createBiquadFilter();
    bq.type = type; bq.frequency.setValueAtTime(f, t0); bq.Q.value = q;
    if (f1 !== undefined) bq.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t0 + t);
    const gn = ctx.createGain();
    gn.gain.setValueAtTime(0, t0);
    gn.gain.linearRampToValueAtTime(g, t0 + a);
    gn.gain.exponentialRampToValueAtTime(0.001, t0 + t);
    src.connect(bq); bq.connect(gn); gn.connect(dest);
    src.start(t0); src.stop(t0 + t + 0.05);
  }
  audio.registerSounds({
    clank(ctx, d, o) { // 金属磕碰
      for (const f of [rand(620, 760), rand(1050, 1250), rand(1700, 2100)])
        tone(ctx, d, { type: 'square', f0: f, f1: f * 0.98, t: 0.09 + (o?.s ?? 0.5) * 0.05, g: 0.05 * (0.4 + (o?.s ?? 0.5)), filt: { type: 'bandpass', f: 1400, q: 2 } });
    },
    kick(ctx, d, o) {
      tone(ctx, d, { type: 'sine', f0: 150, f1: 55, t: 0.18, g: 0.5 * (0.5 + (o?.s ?? 1)) });
      noise(ctx, d, { t: 0.08, g: 0.2, f: 2500, q: 0.8, type: 'lowpass' });
    },
    thump(ctx, d, o) {
      tone(ctx, d, { type: 'sine', f0: 110, f1: 45, t: 0.16, g: 0.4 * (o?.s ?? 1) });
    },
    post(ctx, d) {
      tone(ctx, d, { type: 'sine', f0: 620, f1: 615, t: 0.5, g: 0.22, vibF: 9, vibD: 8 });
      tone(ctx, d, { type: 'sine', f0: 940, f1: 930, t: 0.35, g: 0.1 });
    },
    net(ctx, d) {
      noise(ctx, d, { t: 0.3, g: 0.18, f: 700, q: 1.6 });
    },
    whistle(ctx, d, o) {
      const long = o?.long;
      const dur = long ? 0.75 : 0.32;
      tone(ctx, d, { type: 'sine', f0: 2900, t: dur, g: 0.16, a: 0.02, vibF: 38, vibD: 55 });
      tone(ctx, d, { type: 'square', f0: 2900, t: dur, g: 0.015, vibF: 38, vibD: 55, filt: { type: 'bandpass', f: 2900, q: 5 } });
      if (!long) tone(ctx, d, { type: 'sine', f0: 2900, t: 0.28, g: 0.16, a: 0.02, vibF: 38, vibD: 55, delay: 0.42 });
    },
    cheer(ctx, d) {
      noise(ctx, d, { t: 2.6, g: 0.3, a: 0.5, f: 850, q: 0.4 });
      for (let i = 0; i < 7; i++)
        tone(ctx, d, { type: 'sine', f0: rand(700, 1600), t: 0.15, g: 0.03, delay: rand(0.3, 1.6) });
    },
    servo(ctx, d, o) {
      tone(ctx, d, { type: 'square', f0: 320 + (o?.s ?? 0) * 180, f1: 420 + (o?.s ?? 0) * 180, t: 0.05, g: 0.03, filt: { type: 'lowpass', f: 900, q: 1 } });
    },
    beep(ctx, d, o) {
      tone(ctx, d, { type: 'square', f0: o?.hi ? 1320 : 880, t: o?.hi ? 0.3 : 0.12, g: 0.07, filt: { type: 'lowpass', f: 2400, q: 1 } });
    },
    boom(ctx, d) {
      tone(ctx, d, { type: 'sine', f0: 200, f1: 30, t: 0.8, g: 0.6 });
      noise(ctx, d, { t: 0.7, g: 0.35, f: 300, q: 0.6, type: 'lowpass' });
      noise(ctx, d, { t: 0.25, g: 0.2, f: 3000, q: 0.5 });
    },
    voice(ctx, d, o) { // 机器小人声：方波 + 音高滑线
      const kind = o?.kind || 'yay';
      if (kind === 'yay') {
        tone(ctx, d, { type: 'square', f0: 320, f1: 560, t: 0.12, g: 0.06, filt: { type: 'bandpass', f: 900, q: 2 } });
        tone(ctx, d, { type: 'square', f0: 560, f1: 700, t: 0.16, g: 0.06, filt: { type: 'bandpass', f: 1100, q: 2 }, delay: 0.13 });
      } else if (kind === 'ouch') {
        tone(ctx, d, { type: 'square', f0: 480, f1: 140, t: 0.3, g: 0.07, vibF: 30, vibD: 20, filt: { type: 'bandpass', f: 700, q: 1.5 } });
      } else if (kind === 'wail') {
        tone(ctx, d, { type: 'square', f0: 500, f1: 720, t: 0.35, g: 0.05, vibF: 22, vibD: 30, filt: { type: 'bandpass', f: 900, q: 2 } });
        tone(ctx, d, { type: 'square', f0: 720, f1: 380, t: 0.4, g: 0.05, vibF: 22, vibD: 30, filt: { type: 'bandpass', f: 900, q: 2 }, delay: 0.36 });
      } else if (kind === 'grumble') {
        for (let i = 0; i < 3; i++)
          tone(ctx, d, { type: 'sawtooth', f0: 150 - i * 15, f1: 120 - i * 15, t: 0.12, g: 0.05, filt: { type: 'lowpass', f: 500, q: 1 }, delay: i * 0.16 });
      }
    },
  });

  // ---------- 粒子 ----------
  const spriteTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const particles = [];
  function spawnParticle(kind, x, y, z, opts = {}) {
    let spr;
    if (kind === 'confetti') {
      spr = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.035), new THREE.MeshBasicMaterial({ color: opts.color ?? 0xffffff, side: THREE.DoubleSide }));
    } else {
      spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: spriteTex, color: opts.color ?? 0xffffff, transparent: true, depthWrite: false }));
    }
    spr.position.set(x, y, z);
    const p = {
      spr, kind, life: 0, ttl: opts.ttl ?? rand(0.5, 0.9),
      vx: opts.vx ?? rand(-1, 1), vy: opts.vy ?? rand(0.5, 2), vz: opts.vz ?? rand(-1, 1),
      g: opts.g ?? -9, size: opts.size ?? rand(0.1, 0.25), grow: opts.grow ?? 0,
      spin: kind === 'confetti' ? rand(-8, 8) : 0, sway: rand(0, 6.28), drag: opts.drag ?? 0,
    };
    spr.scale.set(p.size, p.size, 1);
    scene.add(spr);
    particles.push(p);
    return p;
  }
  function dustAt(x, y, z, n = 5, col = 0xbfae8f) {
    for (let i = 0; i < n; i++)
      spawnParticle('dust', x + rand(-0.06, 0.06), Math.max(0.03, y - 0.02), z + rand(-0.06, 0.06), {
        color: col, vy: rand(0.2, 0.9), vx: rand(-0.5, 0.5), vz: rand(-0.5, 0.5),
        ttl: rand(0.4, 0.8), size: rand(0.08, 0.2), grow: 0.5, g: -1, drag: 2,
      });
  }
  function sparksAt(x, y, z, n = 8, col = 0xffd080) {
    for (let i = 0; i < n; i++)
      spawnParticle('spark', x, y, z, {
        color: col, vx: rand(-3, 3), vy: rand(0.5, 3.5), vz: rand(-3, 3),
        ttl: rand(0.2, 0.5), size: rand(0.05, 0.14), g: -6,
      });
  }
  function confettiBurst() {
    const cols = [0xff5a5a, 0xffd23e, 0x53e0ff, 0x7dff6e, 0xff8ad0, 0xffffff];
    for (let i = 0; i < 110; i++) {
      const x = rand(-HX, HX), z = rand(-HZ, HZ);
      spawnParticle('confetti', x, rand(5, 8), z, {
        color: cols[i % cols.length], vx: rand(-0.5, 0.5), vy: rand(-0.2, 0.4), vz: rand(-0.5, 0.5),
        ttl: rand(2.4, 4), size: 1, g: -1.2,
      });
    }
  }
  function stepParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life += dt;
      if (p.life >= p.ttl || p.spr.position.y < -0.1) { scene.remove(p.spr); p.spr.material.dispose(); particles.splice(i, 1); continue; }
      const k = 1 - p.life / p.ttl;
      p.vy += p.g * dt;
      if (p.drag) { const f = Math.exp(-p.drag * dt); p.vx *= f; p.vz *= f; p.vy *= p.drag > 1 ? f : 1; }
      if (p.kind === 'confetti') { // 纸屑飘
        p.spr.position.x += (p.vx + Math.sin(p.life * 3 + p.sway) * 0.5) * dt;
        p.spr.position.y += Math.max(p.vy, -0.7) * dt;
        p.spr.position.z += p.vz * dt;
        p.spr.rotation.set(p.life * p.spin, p.life * p.spin * 0.7, p.sway);
      } else {
        p.spr.position.x += p.vx * dt;
        p.spr.position.y += p.vy * dt;
        p.spr.position.z += p.vz * dt;
        const s = p.size * (1 + p.grow * p.life);
        p.spr.scale.set(s, s, 1);
        p.spr.material.opacity = Math.min(1, k * 2);
      }
    }
  }

  // ---------- 物理世界 ----------
  let world = null, events = null, ball = null, sims = null;
  const staticMap = new Map(); // collider handle → 'ground'|'post'|'net'|'wall'
  function addStatic(cd, name) {
    const c = world.createCollider(cd.setCollisionGroups(ROBOT_GROUPS.GROUND));
    staticMap.set(c.handle, name);
    return c;
  }
  function buildPhysics() {
    world = new R.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = SIM_DT;
    events = new R.EventQueue(true);
    staticMap.clear();
    // 地面（球场 + 场外缓冲）
    addStatic(R.ColliderDesc.cuboid(HX + 3, 0.5, HZ + 3).setTranslation(0, -0.5, 0).setFriction(1.0), 'ground');
    // 围墙（留出球门口）
    for (const s of [-1, 1]) {
      addStatic(R.ColliderDesc.cuboid(0.15, WALL_H / 2, HZ).setTranslation(s * (HX + 0.15), WALL_H / 2, 0).setFriction(0.4).setRestitution(0.5), 'wall');
      const seg = (HX - GW) / 2;
      for (const e of [-1, 1])
        addStatic(R.ColliderDesc.cuboid(seg, WALL_H / 2, 0.15).setTranslation(e * (GW + seg / 2), WALL_H / 2, s * (HZ + 0.15)).setFriction(0.4).setRestitution(0.5), 'wall');
      // 角板（斜切四角，免得球卡死角）
      for (const e of [-1, 1]) {
        const q = { x: 0, y: Math.sin(s * e * Math.PI / 8), z: 0, w: Math.cos(s * e * Math.PI / 8) };
        addStatic(R.ColliderDesc.cuboid(0.75, WALL_H / 2, 0.1)
          .setTranslation(s * (HX - 0.35), WALL_H / 2, e * (HZ - 0.35)).setRotation(q).setRestitution(0.5), 'wall');
      }
      // 球门：立柱 / 横梁 / 网
      for (const e of [-1, 1])
        addStatic(R.ColliderDesc.cylinder(GH / 2, 0.06).setTranslation(e * GW, GH / 2, s * HZ).setRestitution(0.6), 'post');
      addStatic(R.ColliderDesc.cylinder(GW, 0.06)
        .setRotation({ x: 0, y: 0, z: Math.sin(Math.PI / 4), w: Math.cos(Math.PI / 4) })
        .setTranslation(0, GH, s * HZ).setRestitution(0.6), 'post');
      addStatic(R.ColliderDesc.cuboid(GW, GH / 2, 0.05).setTranslation(0, GH / 2, s * (HZ + GD)).setRestitution(0.05), 'net');
      for (const e of [-1, 1])
        addStatic(R.ColliderDesc.cuboid(0.05, GH / 2, GD / 2).setTranslation(e * GW, GH / 2, s * (HZ + GD / 2)).setRestitution(0.05), 'net');
      addStatic(R.ColliderDesc.cuboid(GW, 0.05, GD / 2).setTranslation(0, GH, s * (HZ + GD / 2)).setRestitution(0.05), 'net');
    }
    // 球
    const bb = world.createRigidBody(R.RigidBodyDesc.dynamic()
      .setTranslation(0, BALL_R, 0).setLinearDamping(0.3).setAngularDamping(0.05).setCcdEnabled(true));
    const bc = world.createCollider(R.ColliderDesc.ball(BALL_R).setMass(0.7)
      .setRestitution(0.55).setFriction(0.7).setCollisionGroups(ROBOT_GROUPS.BALL), bb);
    ball = { body: bb, collider: bc, mass: 0.7, pv: { x: 0, y: 0, z: 0 } };
    // 机器人
    sims = [
      createRobot(R, { world, team: 0, bit: 0x2, x: SPAWN[0][0], z: SPAWN[0][1], yaw: 0, balls: [ball], faceWalk: true, faceAuto: true }),
      createRobot(R, { world, team: 1, bit: 0x8, x: SPAWN[1][0], z: SPAWN[1][1], yaw: Math.PI, balls: [ball], faceWalk: true, faceAuto: false }),
    ];
    // 外观绑定到刚体
    for (let i = 0; i < 2; i++) {
      const v = visuals[i];
      for (const p of sims[i].partList) {
        const mesh = v.meshes[p.name];
        if (!mesh) continue; // ghost 关节球不渲染
        mesh.userData.body = p.body;
        mesh.userData.pp.copy(p.body.translation());
        mesh.userData.pq.copy(p.body.rotation());
        mesh.userData.cp.copy(mesh.userData.pp);
        mesh.userData.cq.copy(mesh.userData.pq);
      }
      sims[i].onStep = foot => { if (state === 'play') { const f = sims[i].parts['foot' + foot].body.translation(); dustAt(f.x, 0.04, f.z, 3); audio.play('servo', { s: i }); } };
      sims[i].onFall = () => { audio.play('ouch', { kind: Math.random() < 0.5 ? 'ouch' : 'wail' }); audio.play('thump', { s: 0.7 }); shake(0.15); };
      sims[i].onGetup = () => { audio.play('voice', { kind: 'grumble' }); };
    }
    // 插值注册（球）
    ballMesh.userData.pp = new THREE.Vector3(0, BALL_R, 0);
    ballMesh.userData.pq = new THREE.Quaternion();
    ballMesh.userData.cp = ballMesh.userData.pp.clone();
    ballMesh.userData.cq = ballMesh.userData.pq.clone();
    // AI 状态复位
    ai.st = { bx: 0, bz: 0, kickCool: 0, side: 0 };
    unstick.touchT = 0; unstick.on = false; unstick.t = 0;
  }

  // ---------- 输入 ----------
  const input = { walk: { x: 0, z: 0 }, keys: new Set() };
  let joyId = null, joyOrigin = { x: 0, y: 0 }, joyStartT = 0, joyMoved = 0;
  const JOY_R = 56;
  function setJoyVisual(x, y, show) {
    joyEl.style.display = show ? 'block' : 'none';
    if (show) {
      joyEl.style.left = x + 'px';
      joyEl.style.top = y + 'px';
      knobEl.style.display = 'block';
    } else knobEl.style.display = 'none';
  }
  function requestKick(sim) {
    if (!sims || state !== 'play' || sim.state !== 'stand') return;
    const b = ball.body.translation(), p = sim.parts.pelvis.body.translation();
    const sx = (b.x - p.x) * Math.cos(sim.yaw) - (b.z - p.z) * Math.sin(sim.yaw);
    sim.kickReq = { foot: sx >= 0 ? 'L' : 'R', t: sim.time };
  }
  canvas.addEventListener('pointerdown', e => {
    audio.ensure();
    if (state === 'over') return;
    if (joyId === null) {
      joyId = e.pointerId;
      joyOrigin = { x: e.clientX, y: e.clientY };
      joyStartT = performance.now();
      joyMoved = 0;
      setJoyVisual(e.clientX, e.clientY, true);
    } else requestKick(sims[0]); // 第二根手指 = 踢
  });
  canvas.addEventListener('pointermove', e => {
    if (e.pointerId !== joyId) return;
    const dx = e.clientX - joyOrigin.x, dy = e.clientY - joyOrigin.y;
    joyMoved = Math.max(joyMoved, Math.hypot(dx, dy));
    const d = Math.hypot(dx, dy) || 1;
    const m = d < 10 ? 0 : Math.min(1, (d - 6) / (JOY_R * 0.6)); // 10px 死区，约 34px 推满（原版手感）
    const nx = dx / d * m, ny = dy / d * m;
    knobEl.style.transform = `translate(${nx * JOY_R}px, ${ny * JOY_R}px)`;
    // 屏幕 → 世界（原版 toWorld）：上 = 相机前 f=(sin,cos)，右 = r=(-cos,sin)
    // （y 朝上的右手系里面朝 +z 时屏幕右是 -x）
    const cy = camYaw;
    input.walk.x = -Math.cos(cy) * nx - Math.sin(cy) * ny;
    input.walk.z = Math.sin(cy) * nx - Math.cos(cy) * ny;
  });
  function endJoy(e) {
    if (e.pointerId !== joyId) return;
    const quick = performance.now() - joyStartT < 260 && joyMoved < 14;
    joyId = null;
    input.walk.x = 0; input.walk.z = 0;
    setJoyVisual(0, 0, false);
    if (quick) requestKick(sims[0]); // 轻点 = 踢
  }
  canvas.addEventListener('pointerup', endJoy);
  canvas.addEventListener('pointercancel', endJoy);
  addEventListener('keydown', e => {
    if (e.repeat) return;
    input.keys.add(e.code);
    if (e.code === 'Space' || e.code === 'Enter') { audio.ensure(); requestKick(sims[0]); }
    if (e.code === 'KeyC') toggleCam();
  });
  addEventListener('keyup', e => input.keys.delete(e.code));
  addEventListener('blur', () => input.keys.clear()); // 切走窗口时松开全部按键，免得机器人一直走
  kickBtn.addEventListener('pointerdown', e => { e.stopPropagation(); audio.ensure(); requestKick(sims[0]); });
  camBtn.addEventListener('click', () => toggleCam());
  restartBtn.addEventListener('click', () => { audio.ensure(); newMatch(); });
  function keyWalk() {
    let x = 0, z = 0;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) z += 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) z -= 1;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) x -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) x += 1;
    if (x || z) {
      const l = Math.hypot(x, z), cy = camYaw;
      x /= l; z /= l;
      // W = 屏幕上 = 相机前 f=(sin,cos)；D = 屏幕右 = r=(-cos,sin)（y 朝上的右手系）
      input.walk.x = -Math.cos(cy) * x + Math.sin(cy) * z;
      input.walk.z = Math.sin(cy) * x + Math.cos(cy) * z;
    } else if (joyId === null) { input.walk.x = 0; input.walk.z = 0; }
  }

  // ---------- 相机 ----------
  let camYaw = 0, camMode = 'robot', camShake = 0;
  function toggleCam() { camMode = camMode === 'robot' ? 'ball' : 'robot'; }
  function shake(amp) { camShake = Math.max(camShake, amp); }
  const camPos = new THREE.Vector3(0, 3, -6), camLook = new THREE.Vector3();

  // ---------- AI ----------
  const ai = { st: null };
  function aiThink(dt) {
    const st = ai.st, me = sims[1];
    if (!st) return;
    if (me.state !== 'stand') { me.walk.x = 0; me.walk.z = 0; return; }
    const bp = ball.body.translation(), mp = me.parts.pelvis.body.translation();
    // 反应延迟：球的位置用平滑值
    const k = 1 - Math.exp(-dt * 3);
    st.bx += (bp.x - st.bx) * k;
    st.bz += (bp.z - st.bz) * k;
    st.kickCool = Math.max(0, st.kickCool - dt);
    const sd = -1;                            // 电脑攻 -z 球门
    const goalX = 0, goalZ = sd * HZ;
    const toGoalX = goalX - st.bx, toGoalZ = goalZ - st.bz;
    const gl = Math.hypot(toGoalX, toGoalZ) || 1;
    const behind = (mp.z - st.bz) * -sd > -0.05; // 电脑在球靠近自己球门的一侧
    const dist = Math.hypot(st.bx - mp.x, st.bz - mp.z);
    let tx, tz, tv = 1.0;
    if (dist < 3.4 && (behind || dist < 0.7)) {
      // 进攻：站到球后 0.3，再顶上去
      tx = st.bx - toGoalX / gl * 0.3;
      tz = st.bz - toGoalZ / gl * 0.3;
      const dl = Math.hypot(tx - mp.x, tz - mp.z);
      if (dl < 0.28) { tx = st.bx + toGoalX / gl * 0.5; tz = st.bz + toGoalZ / gl * 0.5; } // 顶着球推进
    } else {
      // 防守：卡在球与本方球门的连线上
      const ownX = 0, ownZ = -sd * HZ;
      const ox = ownX - st.bx, oz = ownZ - st.bz;
      const ol = Math.hypot(ox, oz) || 1;
      const dd = Math.min(1.8, ol * 0.45);
      tx = st.bx + ox / ol * dd;
      tz = st.bz + oz / ol * dd;
      tv = 0.8;
    }
    let wx = tx - mp.x, wz = tz - mp.z;
    const wl = Math.hypot(wx, wz) || 1;
    if (wl > 1.6) tv = 1.0;
    if (wl < 0.1) { me.walk.x = 0; me.walk.z = 0; } else {
      me.walk.x = wx / wl * Math.min(1, wl * 2) * tv;
      me.walk.z = wz / wl * Math.min(1, wl * 2) * tv;
    }
    // 朝向：一般看球；要踢时看球门
    me.holdYaw = Math.atan2(st.bx - mp.x, st.bz - mp.z);
    // 踢球时机：面朝球门、球在前方一拳、别贴脸
    const fc = { x: Math.sin(me.yaw), z: Math.cos(me.yaw) };
    const facing = (st.bx - mp.x) * fc.x + (st.bz - mp.z) * fc.z;
    const fwdDist = facing;
    const side = (st.bx - mp.x) * Math.cos(me.yaw) - (st.bz - mp.z) * Math.sin(me.yaw);
    if (st.kickCool <= 0 && dist < 0.9 && fwdDist > 0.2 && fwdDist < 0.65 && Math.abs(side) < 0.38 && fc.z * sd > 0.3) {
      me.kickReq = { foot: side >= 0 ? 'L' : 'R', t: me.time };
      st.kickCool = 1.0;
    }
  }

  // ---------- 踢球辅助 ----------
  function checkKicks() {
    for (const sim of sims) {
      const sw = sim.swing;
      if (!sw || !sw.kick || sw.hit || !sim.striking) continue;
      const footBody = sim.parts['foot' + sw.foot.k].body;
      const f = footBody.translation(), b = ball.body.translation();
      const fwd = { x: Math.sin(sim.yaw), z: Math.cos(sim.yaw) };
      const sd = { x: Math.cos(sim.yaw), z: -Math.sin(sim.yaw) };
      const ahead = (b.x - f.x) * fwd.x + (b.z - f.z) * fwd.z;
      const sideOff = (b.x - f.x) * sd.x + (b.z - f.z) * sd.z;
      if (ahead > -0.1 && ahead < 0.5 && Math.abs(sideOff) < 0.34 && b.y < 0.65) {
        sw.hit = true;
        let ang = sim.yaw;
        if (sim === sims[0]) {
          ang += clamp(sideOff / 0.12, -1, 1) * 0.18;   // 用脚内侧/外侧带出弧线
        } else {
          const gz = -HZ;
          const aim = Math.atan2(clamp(-b.x * 0.3, -0.6, 0.6) + rand(-0.3, 0.3) - b.x * 0.05, gz - b.z);
          let d = Math.atan2(Math.sin(aim - sim.yaw), Math.cos(aim - sim.yaw));
          ang = sim.yaw + clamp(d, -0.6, 0.6);
        }
        const pw = sim === sims[0] ? 10.5 : 8.5;
        ball.body.setLinvel({ x: Math.sin(ang) * pw, y: 1.0 + rand(0, 1.2), z: Math.cos(ang) * pw }, true);
        audio.play('kick', { s: 1 });
        sparksAt(b.x, 0.2, b.z, 6, 0xffffff);
      }
    }
  }

  // ---------- 解缠（两台机器人抱在一起时） ----------
  const unstick = { touchT: 0, on: false, t: 0 };
  function unstickStep(touching, apart) {
    if (unstick.on) {
      unstick.t += SIM_DT;
      if (apart > 0.5 || unstick.t > 2.5) {
        unstick.on = false; unstick.touchT = 0;
        for (const s of sims) s.setCollideOther(true);
      }
      return;
    }
    unstick.touchT = touching ? unstick.touchT + SIM_DT : 0;
    const fallen = sims[0].state !== 'stand' || sims[1].state !== 'stand';
    if (unstick.touchT > (fallen ? 1.0 : 2.5)) {
      unstick.on = true; unstick.t = 0;
      for (const s of sims) s.setCollideOther(false);
    }
  }

  // ---------- 比赛流程 ----------
  let state = 'load', stateT = 0, timeLeft = GAME_T, score = [0, 0], golden = false;
  let hitStop = 0, slowT = 0, lastScorer = null;
  function setState(s) { state = s; stateT = 0; }
  function fmtClock() {
    const s = Math.max(0, Math.ceil(timeLeft));
    return golden ? '★' : String(Math.floor(s / 60)) + ':' + String(s % 60).padStart(2, '0');
  }
  function updateHUD() {
    scoreEl.textContent = `${score[0]} : ${score[1]}`;
    clockEl.textContent = fmtClock();
    clockEl.classList.toggle('urgent', !golden && timeLeft < 10);
  }
  let msgTimer = 0;
  function flashMsg(text, dur = 1.4) {
    msgEl.textContent = text;
    msgEl.classList.add('show');
    msgTimer = dur;
  }
  function newMatch() {
    score = [0, 0]; golden = false; timeLeft = GAME_T; readyLast = -1; lastScorer = null;
    buildPhysics();
    restartBtn.style.display = 'none';
    updateHUD();
    camYaw = 0; // 相机直接落位（原版 snap 同款），别从上一局的朝向荡回来
    const hp = sims[0].parts.pelvis.body.translation();
    camPos.set(hp.x, 2.9, hp.z - 3.5);
    camLook.set(hp.x, 0.75, hp.z + 2.4);
    setState('ready');
  }
  function onGoal(forTeam) {
    score[forTeam]++;
    lastScorer = forTeam;
    updateHUD();
    // 爆炸冲击波：把两台机器人都掀翻
    const b = ball.body.translation();
    for (const sim of sims) {
      for (const p of sim.partList) {
        const t = p.body.translation();
        let dx = t.x - b.x, dy = t.y - 0.2, dz = t.z - b.z;
        const d = Math.hypot(dx, dy, dz) || 1;
        const J = 9 / (1 + d * d * 0.25);
        p.body.applyImpulse({ x: dx / d * J, y: Math.abs(dy / d) * J * 0.5 + J * 0.3, z: dz / d * J }, true);
      }
      sim.knockDown();
    }
    // 网 + 粒子 + 慢动作
    const net = nets.find(n => n.sz === Math.sign(b.z));
    if (net) { net.shake = 1; }
    for (let i = 0; i < 26; i++) sparksAt(b.x + rand(-0.4, 0.4), rand(0.1, 1.2), b.z + rand(-0.3, 0.3), 3, i % 2 ? 0xffe08a : 0xff9a3e);
    spawnParticle('dust', b.x, 0.3, b.z, { color: 0xfff1c8, size: 2.2, grow: 3, vy: 0.2, ttl: 0.5, g: 0 });
    confettiBurst();
    hitStop = 0.15; slowT = 0.9; shake(0.5);
    audio.play('boom'); audio.play('cheer');
    audio.play('whistle');
    audio.play('voice', { kind: forTeam === 0 ? 'yay' : 'wail' });
    flashMsg(T('goalMsg'), 2.6);
    if (golden) {
      setState('goal'); // 金球 → 庆祝后终场
    } else setState('goal');
  }
  function onOver() {
    setState('over');
    audio.play('whistle', { long: true });
    const win = score[0] > score[1];
    const tie = score[0] === score[1];
    msgEl.textContent = tie ? T('drawMsg') : (win ? T('winMsg') : T('loseMsg'));
    msgEl.classList.add('show');
    msgTimer = 1e9;
    restartBtn.style.display = '';
    restartBtn.textContent = T('restart');
    audio.play('voice', { kind: win ? 'yay' : 'wail' });
  }

  // ---------- 每物理步 ----------
  function stepGame(dt) {
    keyWalk();
    const play = state === 'play';
    // 输入
    const me = sims[0];
    me.walk.x = play ? input.walk.x : 0;
    me.walk.z = play ? input.walk.z : 0;
    if (play) aiThink(dt);
    else { sims[1].walk.x = 0; sims[1].walk.z = 0; }

    // 物理
    for (const s of sims) s.pre();
    checkKicks();
    world.step(events);
    const evs = [];
    events.drainCollisionEvents((h1, h2, started) => evs.push([h1, h2, started]));
    for (const s of sims) s.post(evs);

    // 球撞环境：音效 / 粒子（只处理 started）
    const bv = ball.body.linvel();
    const speed = Math.hypot(bv.x, bv.y, bv.z);
    for (const [h1, h2, started] of evs) {
      if (!started) continue;
      if (h1 !== ball.collider.handle && h2 !== ball.collider.handle) continue;
      const other = staticMap.get(h1 === ball.collider.handle ? h2 : h1);
      if (!other || speed < 1.5) continue;
      const b = ball.body.translation();
      if (other === 'post') { audio.play('post'); sparksAt(b.x, b.y, b.z, 6); shake(0.08); }
      else if (other === 'net') { audio.play('net'); }
      else if (speed > 3) { audio.play('thump', { s: Math.min(1, speed / 8) }); dustAt(b.x, 0.04, b.z, 2, 0x9fae94); }
    }
    // 机器人被球砸中
    for (const s of sims) for (const h of s.hits) {
      if (h.ball && h.part) audio.play('clank', { s: Math.min(1, speed / 8) });
    }
    // 解缠
    let touching = false;
    for (const [h1, h2, started] of evs) {
      if (!started) continue;
      const a = sims[0].colliderPart.has(h1) || sims[0].colliderPart.has(h2);
      const b = sims[1].colliderPart.has(h1) || sims[1].colliderPart.has(h2);
      if (a && b) { touching = true; break; }
    }
    const pa = sims[0].parts.pelvis.body.translation(), pb = sims[1].parts.pelvis.body.translation();
    unstickStep(touching, Math.hypot(pa.x - pb.x, pa.z - pb.z));

    // 插值锚点
    for (let i = 0; i < 2; i++) {
      for (const p of sims[i].partList) {
        const mesh = visuals[i].meshes[p.name];
        if (!mesh) continue;
        mesh.userData.pp.copy(mesh.userData.cp);
        mesh.userData.pq.copy(mesh.userData.cq);
        mesh.userData.cp.copy(p.body.translation());
        mesh.userData.cq.copy(p.body.rotation());
      }
    }
    ballMesh.userData.pp.copy(ballMesh.userData.cp);
    ballMesh.userData.pq.copy(ballMesh.userData.cq);
    ballMesh.userData.cp.copy(ball.body.translation());
    ballMesh.userData.cq.copy(ball.body.rotation());

    // 流程
    stateT += dt;
    if (state === 'ready') {
      const n = Math.ceil(2.8 - stateT);
      if (n !== readyLast && n >= 0) { readyLast = n; audio.play('beep', { hi: n === 0 }); if (n > 0) flashMsg(String(n), 0.7); }
      const begin = () => { setState('play'); audio.play('whistle'); flashMsg(T('goMsg'), 0.9); };
      if (input.walk.x || input.walk.z) begin(); // 推杆/按键直接开球（原版同款）
      else if (stateT >= 2.8) begin();
    } else if (state === 'play') {
      timeLeft -= dt;
      if (timeLeft <= 0) {
        timeLeft = 0;
        if (score[0] === score[1]) {
          if (!golden) {
            golden = true;
            audio.play('whistle');
            flashMsg(T('goldenMsg'), 2.2);
          }
        } else { onOver(); }
      }
      updateHUD();
      // 进球判定
      const b = ball.body.translation();
      if (Math.abs(b.z) > HZ + BALL_R * 0.6 && Math.abs(b.x) < GW && b.y < GH) {
        onGoal(b.z > 0 ? 0 : 1); // 球过 +z 线 = 玩家得分
      }
    } else if (state === 'goal') {
      if (stateT >= 3.4) {
        if (golden) onOver();
        else {
          buildPhysics();
          setState('ready');
          readyLast = -1;
        }
      }
    }
  }
  let readyLast = -1;

  // ---------- 渲染帧 ----------
  function render(alpha, dt) {
    // 插值放置
    for (let i = 0; i < 2; i++) {
      for (const p of sims[i].partList) {
        const mesh = visuals[i].meshes[p.name];
        if (!mesh) continue;
        const u = mesh.userData;
        mesh.position.lerpVectors(u.pp, u.cp, alpha);
        mesh.quaternion.slerpQuaternions(u.pq, u.cq, alpha);
      }
      // 眼睛：击晕/倒地时熄灭
      const s = sims[i];
      const lit = s.state === 'stand' ? 1 : s.state === 'getup' ? 0.5 : 0.15;
      for (const eye of visuals[i].eyes) eye.material.emissiveIntensity = 2.5 * lit * (s.stun > 0 ? 0.3 + 0.7 * Math.abs(Math.sin(s.time * 22)) : 1);
    }
    ballMesh.position.lerpVectors(ballMesh.userData.pp, ballMesh.userData.cp, alpha);
    ballMesh.quaternion.slerpQuaternions(ballMesh.userData.pq, ballMesh.userData.cq, alpha);
    marker.position.set(ballMesh.position.x, 0.012, ballMesh.position.z);

    // 网晃
    for (const n of nets) {
      if (n.shake > 0.005) {
        n.shake *= Math.exp(-dt * 2.2);
        n.phase += dt * 26;
        const a = n.shake * 0.09;
        n.net.position.x = Math.sin(n.phase) * a;
        n.net.position.y = Math.abs(Math.cos(n.phase * 0.7)) * a * 0.4;
        n.net.rotation.z = Math.sin(n.phase * 0.8) * a * 0.5;
      } else { n.net.position.set(0, 0, 0); n.net.rotation.z = 0; }
    }
    stepParticles(dt);
    if (msgTimer > 0 && msgTimer < 1e8) {
      msgTimer -= dt;
      if (msgTimer <= 0) msgEl.classList.remove('show');
    }

    // 相机
    const hp = sims[0].parts.pelvis.body.translation();
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const back = clamp(3.1 + (aspect < 1 ? 2.0 : 0.4) / Math.max(aspect, 0.01) * 0.7, 3.1, 5.6);
    // 相机跟随（原版参数）：机器人镜头只在「站着且在走」时以 1.4/s 慢慢绕到背后——
    // 跟太快会和 faceWalk 转身形成正反馈，机器人原地画圈走不出去；摔/爬时镜头不动
    const me0 = sims[0];
    if (camMode === 'ball') {
      const bb = ballMesh.position;
      const bd = Math.hypot(bb.x - hp.x, bb.z - hp.z);
      const want = bd > 0.9 ? Math.atan2(bb.x - hp.x, bb.z - hp.z) : camYaw; // 球贴脚时保持朝向
      camYaw += Math.atan2(Math.sin(want - camYaw), Math.cos(want - camYaw)) * (1 - Math.exp(-dt * 4));
    } else if (me0.state === 'stand' && Math.hypot(me0.walk.x, me0.walk.z) > 0.2) {
      camYaw += Math.atan2(Math.sin(me0.yaw - camYaw), Math.cos(me0.yaw - camYaw)) * (1 - Math.exp(-dt * 1.4));
    }
    const rx = Math.cos(camYaw), rz = -Math.sin(camYaw); // 相机右方向
    const sh = back * 0.16;
    const eyeY = 2.1 + back * 0.24;
    const ex = hp.x - Math.sin(camYaw) * back + rx * sh;
    const ez = hp.z - Math.cos(camYaw) * back + rz * sh;
    if (state === 'goal' || state === 'over') {
      // 进球镜头（原版同款）：切到被进球门的正面斜上方，看爆炸和被掀翻的机器人
      const gz = lastScorer === 1 ? -1 : 1; // 玩家(0)进的球在 +z 门
      const kk = 1 - Math.exp(-dt * 14);
      camPos.lerp({ x: -2.2, y: 4.2, z: gz * (HZ - 8) }, kk);
      camLook.lerp({ x: 0, y: 0.9, z: gz * (HZ - 1) }, kk);
    } else {
      camPos.lerp({ x: ex, y: eyeY, z: ez }, 1 - Math.exp(-dt * 5));
      if (camMode === 'robot') {
        camLook.lerp({ x: hp.x + Math.sin(camYaw) * 2.4, y: 0.75, z: hp.z + Math.cos(camYaw) * 2.4 }, 1 - Math.exp(-dt * 5));
      } else {
        const bb = ballMesh.position;
        camLook.lerp({ x: (hp.x * 2 + bb.x) / 3, y: 0.5, z: (hp.z * 2 + bb.z) / 3 }, 1 - Math.exp(-dt * 4));
      }
    }
    camera.position.copy(camPos);
    if (camShake > 0.003) {
      camShake *= Math.exp(-dt * 5);
      camera.position.x += rand(-1, 1) * camShake * 0.25;
      camera.position.y += rand(-1, 1) * camShake * 0.25;
    }
    camera.lookAt(camLook);
    // 慢动作时轻微拉远
    camera.fov = 55 + (slowT > 0 ? 4 : 0);
    camera.updateProjectionMatrix();

    renderer.render(scene, camera);
  }

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  // ---------- 主循环 ----------
  let last = performance.now(), acc = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (state === 'load') return;
    if (hitStop > 0) { hitStop -= dt; dt = 0; }
    const ts = slowT > 0 ? 0.32 : 1;
    if (slowT > 0) slowT -= dt;
    acc += dt * ts;
    let n = 0;
    while (acc >= SIM_DT && n < 6) { stepGame(SIM_DT); acc -= SIM_DT; n++; }
    if (n === 6) acc = 0;
    render(clamp(acc / SIM_DT, 0, 1), dt);
  }
  requestAnimationFrame(frame);

  // ---------- 启动 ----------
  hintEl.textContent = T('hint');
  kickBtn.textContent = T('kick');
  camBtn.textContent = T('cam');
  restartBtn.textContent = T('restart');
  setTimeout(() => hintEl.classList.add('off'), 6500);
  (async () => {
    await R.init();
    newMatch();
    loadEl.style.display = 'none';
    window.__bootMs = Math.round(performance.now() - t0);
    window.__game = { // 真机排查用：手机上无控制台时可以 adb/远程调试读取
      get state() { return state; },
      get score() { return score; },
      get timeLeft() { return timeLeft; },
      get sims() { return sims; },
      get ball() { return ball; },
    };
  })().catch(err => {
    loadEl.textContent = 'Load failed: ' + (err?.message || err);
  });
  window.__errs = window.__errs || [];
  return {};
}
