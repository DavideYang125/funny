// games/cat-knead/main.js — 猫爪揉面团、揉捏进度、烘烤（渲染与交互层）
// 面团是会形变的网格：预揉的凹凸随揉捏变光滑；按过的地方留下爪印、擦掉面粉、变湿润。
// 烤的就是你揉的那块面团：着色器上烤色 + 膨起 + 蒸汽。
import * as THREE from '../../vendor/three/build/three.module.min.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rnd = (a, b) => a + Math.random() * (b - a);

export function start(L) {
  const i18n = initI18n({ zh: L.zh, en: L.en });
  renderHeader({ prefix: 'cat-knead' });
  preventLongPressDefaults();
  const audio = makeAudio('cat-knead');

  const canvas = document.getElementById('cv');
  const hintEl = document.getElementById('hint');
  const toastEl = document.getElementById('toast');
  const bakeBtn = document.getElementById('bake');
  const shareBtn = document.getElementById('share');

  // ---------- 渲染器 / 相机 ----------
  const coarse = matchMedia('(pointer: coarse)').matches;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 1.75));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.92;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe6d8c4);
  scene.fog = new THREE.Fog(0xe6d8c4, 8, 20);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.05, 60);
  const CAM_BASE = new THREE.Vector3(0, 2.5, 1.95);
  const CAM_LOOK = new THREE.Vector3(0, 0.2, -0.1);
  camera.position.copy(CAM_BASE);
  camera.lookAt(CAM_LOOK);

  scene.add(new THREE.HemisphereLight(0xdcecff, 0x8a6648, 0.3));
  const sun = new THREE.DirectionalLight(0xffe0b8, 2.2);
  sun.position.set(-4.6, 4.6, -1.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: 1, far: 16 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const texOf = (c, srgb = true) => {
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };

  // ---------- 木桌 ----------
  function woodCanvas() {
    const c = mkCanvas(1024, 1024), g = c.getContext('2d');
    g.fillStyle = 'rgb(176,128,86)';
    g.fillRect(0, 0, 1024, 1024);
    for (let k = 0; k < 260; k++) {
      const x = Math.random() * 1024, amp = rnd(3, 12), ph = rnd(0, 6), fr = rnd(0.003, 0.008);
      g.strokeStyle = `rgba(${rnd(95, 120)},${rnd(60, 78)},${rnd(35, 48)},${rnd(0.04, 0.11)})`;
      g.lineWidth = rnd(0.8, 2.6);
      g.beginPath();
      for (let y = -16; y <= 1040; y += 16) {
        const xx = x + Math.sin(y * fr + ph) * amp;
        y > -16 ? g.lineTo(xx, y) : g.moveTo(xx, y);
      }
      g.stroke();
    }
    return c;
  }
  const woodC = woodCanvas();
  const woodTex = texOf(woodC);
  woodTex.wrapS = woodTex.wrapT = THREE.RepeatWrapping;
  woodTex.repeat.set(1.6, 1.6);
  const woodBump = texOf(woodC, false);
  woodBump.wrapS = woodBump.wrapT = THREE.RepeatWrapping;
  woodBump.repeat.set(1.6, 1.6);
  const counter = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 12),
    new THREE.MeshStandardMaterial({ map: woodTex, bumpMap: woodBump, bumpScale: 0.6, roughness: 0.66, envMapIntensity: 0.5 })
  );
  counter.rotation.x = -Math.PI / 2;
  counter.position.z = -1.5;
  counter.receiveShadow = true;
  scene.add(counter);

  // 台面上洒落的打ち粉
  function flourSpillCanvas() {
    const c = mkCanvas(1024, 1024), g = c.getContext('2d');
    for (let k = 0; k < 900; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.pow(Math.random(), 0.7) * 470;
      const x = 512 + Math.cos(a) * r, y = 512 + Math.sin(a) * r * 0.9;
      const rad = rnd(6, 40) * (1 - r / 600);
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      const al = rnd(0.05, 0.22) * (1 - r / 520);
      gr.addColorStop(0, `rgba(255,253,248,${al})`);
      gr.addColorStop(1, 'rgba(255,253,248,0)');
      g.fillStyle = gr;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    for (let k = 0; k < 9000; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.pow(Math.random(), 0.6) * 500;
      g.fillStyle = `rgba(255,252,246,${rnd(0.15, 0.6) * (1 - r / 520)})`;
      g.fillRect(512 + Math.cos(a) * r, 512 + Math.sin(a) * r * 0.9, rnd(0.8, 2.2), rnd(0.8, 2.2));
    }
    return c;
  }
  const spill = new THREE.Mesh(
    new THREE.PlaneGeometry(4.6, 4.6),
    new THREE.MeshStandardMaterial({ map: texOf(flourSpillCanvas()), transparent: true, depthWrite: false, roughness: 1, envMapIntensity: 0.3 })
  );
  spill.rotation.x = -Math.PI / 2;
  spill.position.set(0.05, 0.004, 0.05);
  spill.receiveShadow = true;
  scene.add(spill);

  // 墙
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 6), new THREE.MeshStandardMaterial({ color: 0xece3d6, roughness: 0.9 }));
  wall.position.set(0, 3, -4.6);
  wall.receiveShadow = true;
  scene.add(wall);

  // ---------- 面团（形变网格） ----------
  const DR = 1.15, DH = 0.62, GN = coarse ? 84 : 112;
  const prof = (() => {
    // 断面：上圆山、下微收，按弧长重采样
    const M = 600, pts = [];
    const P = 2.15, tuck = 0.2;
    for (let i = 0; i <= M; i++) {
      const t = Math.PI / 2 - (Math.PI / 2 + 0.45) * i / M;
      const c = Math.pow(Math.max(Math.cos(t), 0), 2 / P);
      const y = t >= 0 ? DH * Math.sin(t) : DH * tuck * Math.sin(t);
      pts.push([DR * c, y]);
    }
    const minY = pts[pts.length - 1][1];
    const acc = [0];
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const total = acc[acc.length - 1];
    const T = 1024, out = new Float32Array((T + 1) * 2);
    let j = 0;
    for (let k = 0; k <= T; k++) {
      const s = total * k / T;
      while (j < acc.length - 2 && acc[j + 1] < s) j++;
      const f = (s - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
      out[k * 2] = pts[j][0] + (pts[j + 1][0] - pts[j][0]) * f;
      out[k * 2 + 1] = pts[j][1] + (pts[j + 1][1] - pts[j][1]) * f - minY;
    }
    return s => {
      const k = Math.min(T, Math.max(0, Math.round(s * T)));
      return [out[k * 2], out[k * 2 + 1]];
    };
  })();

  const NV = (GN + 1) * (GN + 1);
  const R0 = new Float32Array(NV * 3);
  const RN = new Float32Array(NV * 3);
  const LUMP = new Float32Array(NV);
  const REST = new Float32Array(NV * 3);
  const D = new Float32Array(NV * 3);
  const DT = new Float32Array(NV * 3);
  const AL = new Float32Array(NV * 3), AR = new Float32Array(NV * 3);
  const restNy = new Float32Array(NV);
  const uvs = new Float32Array(NV * 2);
  const UV_SPAN = 2.3;
  {
    const ph = Array.from({ length: 9 }, () => rnd(0, 6.28));
    for (let i = 0; i <= GN; i++) for (let j = 0; j <= GN; j++) {
      const a = 2 * i / GN - 1, b = 2 * j / GN - 1;
      let r, phi;
      if (a === 0 && b === 0) { r = 0; phi = 0; }
      else if (Math.abs(a) > Math.abs(b)) { r = a; phi = (Math.PI / 4) * (b / a); }
      else { r = b; phi = Math.PI / 2 - (Math.PI / 4) * (a / b); }
      const [pr, py] = prof(Math.abs(r));
      const sg = Math.sign(r) || 1;
      const x = Math.cos(phi) * sg * pr, z = Math.sin(phi) * sg * pr;
      const v = i * (GN + 1) + j;
      R0[v * 3] = x; R0[v * 3 + 1] = py; R0[v * 3 + 2] = z;
      uvs[v * 2] = x / UV_SPAN + 0.5;
      uvs[v * 2 + 1] = z / UV_SPAN + 0.5;
      // 揉之前的凹凸（低频波叠加），越揉越平
      const n = Math.sin(x * 5.1 + ph[0]) * Math.sin(z * 4.7 + ph[1]) * 0.5
        + Math.sin(x * 9.3 + z * 7.1 + ph[2]) * 0.3 + Math.sin(-x * 13.7 + z * 11.9 + ph[3]) * 0.2
        + Math.sin(x * 21 + ph[4]) * Math.sin(z * 19 + ph[5]) * 0.12;
      LUMP[v] = n * 0.03 * Math.min(1, py / 0.11);
    }
  }
  const doughGeo = new THREE.BufferGeometry();
  {
    const idx = new Uint32Array(GN * GN * 6);
    let k = 0;
    for (let i = 0; i < GN; i++) for (let j = 0; j < GN; j++) {
      const a = i * (GN + 1) + j, b = a + 1, c = a + GN + 1, d = c + 1;
      idx[k++] = a; idx[k++] = b; idx[k++] = c;
      idx[k++] = c; idx[k++] = b; idx[k++] = d;
    }
    doughGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    doughGeo.setAttribute('position', new THREE.BufferAttribute(R0.slice(), 3));
    doughGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    doughGeo.computeVertexNormals();
    const n = doughGeo.attributes.normal.array;
    RN.set(n);
    for (let v = 0; v < NV; v++) restNy[v] = n[v * 3 + 1];
    doughGeo.attributes.position.setUsage(THREE.DynamicDrawUsage);
    doughGeo.attributes.normal.setUsage(THREE.DynamicDrawUsage);
  }
  const posArr = doughGeo.attributes.position.array;
  const nrmArr = doughGeo.attributes.normal.array;

  let knead = 0, presses = 0, dirty = true, lastCommit = -100;
  let phase = 'dough'; // dough | baking | baked | swap
  function updateRest() {
    const lump = 1 - 0.85 * knead;
    for (let v = 0; v < NV; v++) {
      const l = LUMP[v] * lump;
      REST[v * 3] = R0[v * 3] + RN[v * 3] * l;
      REST[v * 3 + 1] = R0[v * 3 + 1] + RN[v * 3 + 1] * l;
      REST[v * 3 + 2] = R0[v * 3 + 2] + RN[v * 3 + 2] * l;
    }
  }
  updateRest();

  // 顶点按位置分箱：按压时只查附近
  const BC = 0.15, BN = 16;
  const BOX = Array.from({ length: BN * BN }, () => []);
  for (let v = 0; v < NV; v++) {
    const bi = Math.min(BN - 1, Math.max(0, Math.floor((R0[v * 3] + 1.2) / BC)));
    const bj = Math.min(BN - 1, Math.max(0, Math.floor((R0[v * 3 + 2] + 1.2) / BC)));
    BOX[bi * BN + bj].push(v);
  }
  const BOXI = BOX.map(a => Int32Array.from(a));
  function near(x, z, r, fn) {
    const i0 = Math.max(0, Math.floor((x - r + 1.2) / BC)), i1 = Math.min(BN - 1, Math.floor((x + r + 1.2) / BC));
    const j0 = Math.max(0, Math.floor((z - r + 1.2) / BC)), j1 = Math.min(BN - 1, Math.floor((z + r + 1.2) / BC));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = BOXI[i * BN + j];
      for (let k = 0; k < a.length; k++) fn(a[k]);
    }
  }
  function surfaceAt(x, z) {
    let best = -1;
    const nr = 0.065 * 0.065;
    near(x, z, 0.17, v => {
      if (phase !== 'dough') {
        const dx = posArr[v * 3] - x, dz = posArr[v * 3 + 2] - z;
        if (dx * dx + dz * dz < nr && posArr[v * 3 + 1] > best) best = posArr[v * 3 + 1];
        return;
      }
      const dx = REST[v * 3] + D[v * 3] - x, dz = REST[v * 3 + 2] + D[v * 3 + 2] - z;
      if (dx * dx + dz * dz < nr) {
        const y = REST[v * 3 + 1] + D[v * 3 + 1];
        if (y > best) best = y;
      }
    });
    return best < 0 ? 0.42 : best;
  }

  // ---------- 面团的贴图：底色 / 打粉 / 气孔 ----------
  const TS = coarse ? 512 : 1024, TR = TS / 2;
  const doughBase = mkCanvas(TS, TS), flourC = mkCanvas(TS, TS), mapC = mkCanvas(TS, TS), roughC = mkCanvas(TR, TR);
  function paintDough() {
    const g = doughBase.getContext('2d');
    g.fillStyle = '#cfb486';
    g.fillRect(0, 0, TS, TS);
    for (let k = 0; k < 500; k++) {
      const x = rnd(0, TS), y = rnd(0, TS), r = rnd(20, 120) * TS / 1024;
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const c = Math.random() < 0.5 ? '255,244,222' : '214,188,146';
      gr.addColorStop(0, `rgba(${c},${rnd(0.04, 0.12)})`);
      gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let k = 0; k < 1400; k++) {
      const x = rnd(0, TS), y = rnd(0, TS), r = rnd(0.6, 2.6) * Math.max(0.6, TS / 1024);
      g.fillStyle = `rgba(255,250,236,${rnd(0.2, 0.5)})`;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = `rgba(170,140,100,${rnd(0.1, 0.25)})`;
      g.beginPath(); g.arc(x + r * 0.4, y + r * 0.4, r * 0.6, 0, Math.PI * 2); g.fill();
    }
    const f = flourC.getContext('2d');
    f.clearRect(0, 0, TS, TS);
    for (let k = 0; k < 260; k++) {
      const a = Math.random() * Math.PI * 2, rr = Math.pow(Math.random(), 0.8) * TS * 0.5;
      const x = TS / 2 + Math.cos(a) * rr, y = TS / 2 + Math.sin(a) * rr, r = rnd(10, 70) * TS / 1024;
      const gr = f.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(255,254,250,${rnd(0.06, 0.28)})`);
      gr.addColorStop(1, 'rgba(255,254,250,0)');
      f.fillStyle = gr;
      f.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let k = 0; k < 12000 * TS / 1024; k++) {
      const a = Math.random() * Math.PI * 2, rr = Math.pow(Math.random(), 0.7) * TS * 0.5;
      f.fillStyle = `rgba(255,254,250,${rnd(0.15, 0.6)})`;
      f.fillRect(TS / 2 + Math.cos(a) * rr, TS / 2 + Math.sin(a) * rr, rnd(0.8, 2.5), rnd(0.8, 2.5));
    }
  }
  paintDough();
  const doughMap = texOf(mapC), doughRough = texOf(roughC, false);
  function composeDough() {
    const fa = 1 - 0.8 * knead;
    const g = mapC.getContext('2d');
    g.globalAlpha = 1;
    g.drawImage(doughBase, 0, 0);
    g.globalAlpha = fa;
    g.drawImage(flourC, 0, 0);
    g.globalAlpha = 1;
    const r = roughC.getContext('2d');
    r.globalAlpha = 1;
    r.fillStyle = '#b8b8b8';
    r.fillRect(0, 0, TR, TR);
    r.globalAlpha = fa;
    r.drawImage(flourC, 0, 0, TR, TR);
    r.drawImage(flourC, 0, 0, TR, TR);
    r.globalAlpha = 1;
    doughMap.needsUpdate = true;
    doughRough.needsUpdate = true;
  }
  composeDough();

  function poreCanvas() {
    const c = mkCanvas(512, 512), g = c.getContext('2d');
    g.fillStyle = '#808080';
    g.fillRect(0, 0, 512, 512);
    for (let k = 0; k < 3000; k++) {
      const x = rnd(0, 512), y = rnd(0, 512), r = rnd(1, 5);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      const dark = Math.random() < 0.6;
      gr.addColorStop(0, dark ? 'rgba(40,40,40,0.35)' : 'rgba(220,220,220,0.3)');
      gr.addColorStop(1, 'rgba(128,128,128,0)');
      g.fillStyle = gr;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let k = 0; k < 60; k++) {
      g.strokeStyle = Math.random() < 0.5 ? 'rgba(60,60,60,0.12)' : 'rgba(200,200,200,0.12)';
      g.lineWidth = rnd(2, 6);
      g.beginPath();
      const x = rnd(0, 512), y = rnd(0, 512);
      g.moveTo(x, y);
      g.bezierCurveTo(x + rnd(-80, 80), y + rnd(-80, 80), x + rnd(-80, 80), y + rnd(-80, 80), x + rnd(-120, 120), y + rnd(-120, 120));
      g.stroke();
    }
    return c;
  }
  const poreTex = texOf(poreCanvas(), false);
  poreTex.wrapS = poreTex.wrapT = THREE.RepeatWrapping;
  poreTex.repeat.set(3, 3);

  const doughMat = new THREE.MeshPhysicalMaterial({
    map: doughMap, roughnessMap: doughRough, roughness: 0.95, bumpMap: poreTex, bumpScale: 1.4,
    sheen: 0.25, sheenColor: new THREE.Color(0xfff1dc), sheenRoughness: 0.8,
    clearcoat: 0, clearcoatRoughness: 0.45, envMapIntensity: 0.35,
  });
  // 烘焙：上浓下淡的烤色 + 粉残留处保持白 + 简易次表面散射暖色
  const bakeU = { value: 0 };
  doughMat.onBeforeCompile = sh => {
    sh.uniforms.uBake = bakeU;
    sh.vertexShader = 'varying vec3 vOP; varying vec3 vON;\n' + sh.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vOP = transformed; vON = objectNormal;');
    sh.fragmentShader = 'uniform float uBake; varying vec3 vOP; varying vec3 vON;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        if (uBake > 0.0) {
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float top = clamp(normalize(vON).y, 0.0, 1.0);
          float nz = 0.5 + 0.25 * sin(vOP.x * 17.0 + vOP.z * 5.0) * sin(vOP.z * 15.0 - vOP.x * 7.0) + 0.25 * sin(vOP.x * 41.0) * sin(vOP.z * 37.0);
          float brown = clamp(pow(top, 1.3) * 0.6 + smoothstep(0.3, 0.7, vOP.y) * 0.3 + (nz - 0.5) * 0.25, 0.0, 1.0);
          vec3 crust = mix(vec3(0.50, 0.20, 0.045), vec3(0.17, 0.055, 0.012), brown);
          crust = mix(vec3(0.66, 0.42, 0.20), crust, smoothstep(0.03, 0.22, vOP.y));
          float flour = smoothstep(0.55, 0.85, lum);
          vec3 baked = mix(crust, diffuseColor.rgb * vec3(0.97, 0.88, 0.74), flour * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, baked, uBake);
        }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { float wrapL = 0.0;
          #if NUM_DIR_LIGHTS > 0
            wrapL = clamp((dot(normal, directionalLights[0].direction) + 0.5) / 1.5, 0.0, 1.0) * (1.0 - clamp(dot(normal, directionalLights[0].direction), 0.0, 1.0));
            reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(1.0, 0.55, 0.3) * directionalLights[0].color * wrapL * 0.18;
          #endif
        }`);
  };
  const dough = new THREE.Mesh(doughGeo, doughMat);
  dough.castShadow = true;
  dough.receiveShadow = true;
  dough.frustumCulled = false;
  scene.add(dough);

  // 面团下的接地软影
  {
    const c = mkCanvas(256, 256), g = c.getContext('2d');
    const gr = g.createRadialGradient(128, 128, 60, 128, 128, 128);
    gr.addColorStop(0, 'rgba(40,24,10,0.55)');
    gr.addColorStop(0.55, 'rgba(40,24,10,0.25)');
    gr.addColorStop(1, 'rgba(40,24,10,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, 256, 256);
    const ao = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.6), new THREE.MeshBasicMaterial({ map: texOf(c), transparent: true, depthWrite: false }));
    ao.rotation.x = -Math.PI / 2;
    ao.position.y = 0.006;
    scene.add(ao);
  }

  function setKnead() {
    knead = 1 - Math.exp(-presses / 90);
    doughMat.roughness = 0.95 - 0.42 * knead;
    doughMat.clearcoat = 0.32 * knead;
    doughMat.bumpScale = 1.4 * (1 - 0.7 * knead);
    doughMat.sheen = 0.25 - 0.15 * knead;
    updateRest();
    composeDough();
  }

  // ---------- 猫爪（爪垫形状参与面团形变，按出真实爪印） ----------
  function stripeCanvas() {
    const c = mkCanvas(256, 256), g = c.getContext('2d');
    g.fillStyle = '#d9a875';
    g.fillRect(0, 0, 256, 256);
    for (let k = 0; k < 9; k++) {
      g.fillStyle = 'rgba(120,74,38,.55)';
      const y = k * 30 + Math.random() * 8;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= 256; x += 16) g.lineTo(x, y + Math.sin(x * 0.04 + k) * 6);
      g.lineTo(256, y + 10);
      for (let x = 256; x >= 0; x -= 16) g.lineTo(x, y + 10 + Math.sin(x * 0.05 + k) * 4);
      g.fill();
    }
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `rgba(${Math.random() < 0.5 ? '90,55,28' : '235,210,175'},${Math.random() * 0.12})`;
      g.fillRect(Math.random() * 256, Math.random() * 256, 1, 3);
    }
    return c;
  }
  const furTex = texOf(stripeCanvas());
  furTex.wrapS = furTex.wrapT = THREE.RepeatWrapping;
  furTex.repeat.set(1, 1.6);
  const furMat = new THREE.MeshStandardMaterial({ map: furTex, roughness: 0.95 });
  const pawMat = new THREE.MeshStandardMaterial({ color: 0xf3e2cb, roughness: 0.95 });
  const clawMat = new THREE.MeshPhysicalMaterial({ color: 0xf1e8dc, roughness: 0.25, clearcoat: 0.8, transmission: 0.25, thickness: 0.02 });

  const PADS = [[0, 0.05, 0.17, 0.14]]; // 主肉垫 [x, z, rx, rz]（爪局部坐标）
  const TOES = [[-0.2175, -0.24], [-0.0725, -0.27], [0.0725, -0.27], [0.2175, -0.24]];
  const SOLE = 0.165;  // 爪中心到肉垫最底
  const DMAX = 0.07;   // 普通按下的深度

  const cylY = new THREE.CylinderGeometry(1, 1, 1, 10);
  const _up = new THREE.Vector3(0, 1, 0), _v = new THREE.Vector3();
  function setSeg(m, a, b, r) {
    _v.subVectors(b, a);
    const len = _v.length();
    m.position.addVectors(a, b).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(_up, _v.divideScalar(len || 1));
    m.scale.set(r, Math.max(0.01, len), r);
  }

  const SH = [new THREE.Vector3(-0.55, 1.5, 2.7), new THREE.Vector3(0.55, 1.5, 2.7)]; // 肩（画面外）
  function makePaw(side) {
    const g = new THREE.Group();
    g.rotation.order = 'YXZ';
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 14), pawMat);
    pad.scale.set(1.25, 0.55, 1.15);
    pad.position.set(0, 0, -0.16);
    pad.castShadow = true;
    g.add(pad);
    for (let i = 0; i < 4; i++) {
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), pawMat);
      toe.scale.set(1, 0.75, 1.3);
      toe.position.set((i - 1.5) * 0.145, -0.02, -0.4);
      toe.castShadow = true;
      g.add(toe);
    }
    // 粉色肉垫（掌垫 + 四颗趾豆，抬爪时能看到）
    const padPinkMat = new THREE.MeshStandardMaterial({ color: 0xe89aa2, roughness: 0.6 });
    const metaPad = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 10), padPinkMat);
    metaPad.scale.set(1.12, 0.5, 1.0);
    metaPad.position.set(0, -0.272, -0.15);
    g.add(metaPad);
    for (let i = 0; i < 4; i++) {
      const bean = new THREE.Mesh(new THREE.SphereGeometry(0.048, 10, 8), padPinkMat);
      bean.scale.set(1, 0.5, 1.15);
      bean.position.set((i - 1.5) * 0.145, -0.305, -0.41);
      g.add(bean);
    }
    const claws = [];
    const cg = new THREE.ConeGeometry(0.02, 0.07, 8);
    cg.rotateX(-Math.PI / 2 - 0.4);
    for (let i = 0; i < 4; i++) {
      const x = (i - 1.5) * 0.145;
      const m = new THREE.Mesh(cg, clawMat);
      m.userData.base = new THREE.Vector3(x, -0.03, -0.5);
      m.userData.dir = new THREE.Vector3(x * 1.6, -0.2, -1).normalize();
      g.add(m);
      claws.push(m);
    }
    scene.add(g);
    const arm = new THREE.Mesh(cylY, furMat);
    arm.castShadow = true;
    scene.add(arm);
    const sx = side ? 0.34 : -0.34, sz = 0.2;
    const p = {
      side, g, arm, claws, x: sx, z: sz, y: 0, surf: 0, phase: 'rest', t: 0,
      held: false, released: false, depth: 0, pen: 0, d0: 0, pitch: 0, yaw: 0,
      fromX: sx, fromZ: sz, fromY: 0, toX: sx, toZ: sz, arc: 0, dur: 0.1, go: false,
      A: side ? AR : AL, touching: false, claw: 0, lastBox: null,
    };
    p.surf = surfaceAt(sx, sz);
    p.y = p.surf + SOLE;
    return p;
  }
  const paws = [makePaw(0), makePaw(1)];

  // 画面下缘的猫胸毛（暗示身后还有一只猫）
  {
    const chest = new THREE.Mesh(new THREE.SphereGeometry(0.62, 20, 14), new THREE.MeshStandardMaterial({ color: 0xf3e7d2, map: furTex, roughness: 1 }));
    chest.scale.set(1.5, 0.85, 0.8);
    chest.position.set(0, 0.8, 2.75);
    scene.add(chest);
  }

  function padMask(lx, lz) {
    let m = 0;
    for (const [x, z, sx, sz] of PADS) {
      const a = (lx - x) / sx, b = (lz - z) / sz, r2 = a * a + b * b;
      m = Math.max(m, Math.exp(-r2 * r2 * r2 * 1.2));
    }
    for (const [x, z] of TOES) {
      const a = (lx - x) / 0.052, b = (lz - z) / 0.05, r2 = a * a + b * b;
      m = Math.max(m, Math.exp(-r2 * r2 * r2 * 1.2));
    }
    return m;
  }
  function soleRel(lx, lz) {
    const e = Math.sqrt((lx / 0.24) ** 2 + (lz / 0.3) ** 2);
    const rise = Math.max(0, e - 0.62);
    return 0.078 * (1 - padMask(lx, lz)) + 0.84 * rise * rise;
  }
  function collide(p) {
    const A = p.A;
    const ys = p.y - SOLE;
    const pen = p.surf - ys;
    p.pen = Math.max(0, pen);
    if (pen < -0.04) {
      if (p.touching) { A.fill(0); p.touching = false; p.lastBox = null; dirty = true; }
      return;
    }
    if (p.lastBox) near(p.lastBox[0], p.lastBox[1], 0.8, v => { A[v * 3] = A[v * 3 + 1] = A[v * 3 + 2] = 0; });
    else A.fill(0);
    p.lastBox = [p.x, p.z];
    p.touching = true;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw); // 爪尖朝向
    const rx = -fz, rz = fx;
    const bulge = Math.max(0, pen);
    near(p.x, p.z, 0.8, v => {
      const i = v * 3;
      const bx = REST[i] + D[i], bz = REST[i + 2] + D[i + 2];
      const dx = bx - p.x, dz = bz - p.z;
      if (dx > 0.7 || dx < -0.7 || dz > 0.7 || dz < -0.7) return;
      const by = REST[i + 1] + D[i + 1];
      const lx = dx * rx + dz * rz, lz = -(dx * fx + dz * fz);
      const e = Math.sqrt((lx / 0.24) ** 2 + (lz / 0.3) ** 2);
      const nd = Math.hypot(dx, dz) + 1e-4;
      if (e < 1.5 && restNy[v] > 0.05) {
        const s = ys + soleRel(lx, lz);
        if (by > s) {
          const push = s - by;
          A[i + 1] = push;
          const spread = -push * 0.3 * Math.min(1, nd / 0.11);
          A[i] = dx / nd * spread;
          A[i + 2] = dz / nd * spread;
          return;
        }
      }
      if (bulge > 0 && e > 0.8 && e < 2.4) {
        const w = Math.exp(-(((e - 1.2) / 0.4) ** 2));
        A[i + 1] += 0.31 * bulge * w;
        A[i] += dx / nd * 0.28 * bulge * w;
        A[i + 2] += dz / nd * 0.28 * bulge * w;
      }
    });
    dirty = true;
  }
  // 松手：把这次按压固化成凹痕（一部分慢慢回弹）
  function commit(p) {
    if (phase !== 'dough') return;
    const A = p.A;
    for (let i = 0; i < NV * 3; i++) D[i] += 0.8 * A[i];
    for (let i = 1; i < NV * 3; i += 3) { if (D[i] < -0.105) D[i] = -0.105; else if (D[i] > 0.063) D[i] = 0.063; }
    for (let i = 0; i < NV * 3; i += 3) {
      D[i] = Math.max(-0.085, Math.min(0.085, D[i]));
      D[i + 2] = Math.max(-0.085, Math.min(0.085, D[i + 2]));
    }
    lastCommit = now;
    dirty = true;
    presses++;
    setKnead();
    // 按过的地方擦掉面粉、面团变湿润色深一点
    const g = flourC.getContext('2d');
    const k = TS / UV_SPAN, px = (p.x / UV_SPAN + 0.5) * TS, py = (1 - (p.z / UV_SPAN + 0.5)) * TS;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw), rx = -fz, rz = fx;
    g.save();
    g.setTransform(rx * k, -rz * k, -fx * k, fz * k, px, py);
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = 'rgba(0,0,0,0.3)';
    g.beginPath(); g.ellipse(0, 0, 0.24, 0.3, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(0,0,0,0.85)';
    for (const [x, z, sx, sz] of PADS) { g.beginPath(); g.ellipse(x, z, sx * 0.85, sz * 0.85, 0, 0, Math.PI * 2); g.fill(); }
    for (const [x, z] of TOES) { g.beginPath(); g.ellipse(x, z, 0.05, 0.048, 0, 0, Math.PI * 2); g.fill(); }
    g.restore();
    const b = doughBase.getContext('2d');
    b.save();
    b.setTransform(rx * k, -rz * k, -fx * k, fz * k, px, py);
    b.fillStyle = 'rgba(170,128,78,0.16)';
    for (const [x, z, sx, sz] of PADS) { b.beginPath(); b.ellipse(x, z, sx * 0.9, sz * 0.9, 0, 0, Math.PI * 2); b.fill(); }
    for (const [x, z] of TOES) { b.beginPath(); b.ellipse(x, z, 0.052, 0.05, 0, 0, Math.PI * 2); b.fill(); }
    b.restore();
    composeDough();
  }

  // ---------- 猫爪动作 ----------
  const ease = u => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
  const easeOut = u => 1 - (1 - u) ** 3;
  function clampTarget(side, x, z) {
    const lo = side ? -0.3 : -1.0, hi = side ? 1.0 : 0.3;
    x = Math.min(hi, Math.max(lo, x));
    const r = Math.hypot(x, z), mr = 0.95;
    if (r > mr) { x *= mr / r; z *= mr / r; }
    return [x, z];
  }
  function press(p, x, z) {
    [x, z] = clampTarget(p.side, x, z);
    p.fromX = p.x; p.fromZ = p.z; p.fromY = p.y;
    p.toX = x; p.toZ = z;
    p.surf = surfaceAt(x, z);
    const dist = Math.hypot(x - p.x, z - p.z);
    p.arc = Math.min(0.34, 0.1 + dist * 0.55);
    p.dur = Math.min(0.2, 0.1 + dist * 0.25);
    if (p.phase === 'hold' || p.phase === 'down') commit(p);
    p.phase = 'move';
    p.t = 0;
    p.held = true;
    p.released = false;
    p.go = false;
  }
  function goTo(p, x, z, surf) {
    if (p.phase === 'hold' || p.phase === 'down') commit(p);
    p.fromX = p.x; p.fromZ = p.z; p.fromY = p.y;
    p.toX = x; p.toZ = z;
    p.surf = surf;
    const dist = Math.hypot(x - p.x, z - p.z);
    p.arc = Math.min(0.4, 0.11 + dist * 0.4);
    p.dur = Math.min(0.5, 0.22 + dist * 0.3);
    p.phase = 'move';
    p.t = 0;
    p.go = true;
    p.held = false;
    p.released = true;
  }
  function release(p) { p.held = false; p.released = true; }
  function updatePaw(p, dt) {
    p.t += dt;
    let pitchT = 0;
    if (p.phase === 'move') {
      const u = Math.min(1, p.t / p.dur), e = ease(u);
      p.x = p.fromX + (p.toX - p.fromX) * e;
      p.z = p.fromZ + (p.toZ - p.fromZ) * e;
      p.y = p.fromY + (p.surf + SOLE + 0.007 - p.fromY) * e + p.arc * Math.sin(Math.PI * u);
      pitchT = -0.35 * Math.sin(Math.PI * u);
      p.depth = 0;
      if (u >= 1) {
        if (p.go) { p.go = false; p.phase = 'rest'; p.depth = 0; p.d0 = 0; }
        else {
          p.phase = 'down';
          p.t = 0;
          if (phase === 'baked') { audio.play('pat'); puff(p, 0.35); }
          else { audio.play('squish', { s: 0.9 }); puff(p, 1); }
        }
      }
    } else if (p.phase === 'down') {
      const u = Math.min(1, p.t / 0.09);
      p.depth = DMAX * (phase === 'baked' ? 0.13 : 1) * easeOut(u);
      if (u >= 1) { p.phase = 'hold'; p.t = 0; }
    } else if (p.phase === 'hold') {
      p.depth += (DMAX * (phase === 'baked' ? 0.15 : 1.15) - p.depth) * (1 - Math.exp(-dt * 1.4));
      if (p.released && p.t > 0.04) {
        commit(p);
        p.d0 = p.depth;
        p.phase = 'up';
        p.t = 0;
        if (phase === 'dough') audio.play('unstick');
      }
    } else if (p.phase === 'up') {
      const u = Math.min(1, p.t / 0.17), e = ease(u);
      p.depth = p.d0 * (1 - e) + p.d0 * 0.5 * e - 0.06 * Math.sin(Math.PI * u);
      pitchT = -0.2 * Math.sin(Math.PI * u);
      if (u >= 1) { p.phase = 'rest'; p.depth = p.d0 * 0.5; }
    }
    if (p.phase !== 'move') p.y = p.surf + SOLE - p.depth;
    p.pitch += (pitchT - p.pitch) * (1 - Math.exp(-dt * 18));
    // 爪尖朝向背离肩的方向
    const sh = SH[p.side];
    const fx = p.x - sh.x * 0.55, fz = p.z - 2.2;
    p.yaw = Math.atan2(-fx, -fz);
    const ct = (p.phase === 'hold' || p.phase === 'down') ? Math.min(1, p.depth / DMAX) : 0;
    p.claw += (ct - p.claw) * (1 - Math.exp(-dt * (ct > p.claw ? 10 : 14)));
  }
  const tmpV = new THREE.Vector3(), tmpD = new THREE.Vector3();
  function placePaw(p) {
    const spread = 1 + 0.06 * Math.min(1, p.pen / DMAX);
    p.g.position.set(p.x, p.y, p.z);
    p.g.rotation.set(p.pitch, p.yaw, 0);
    p.g.scale.set(spread, 1 - 0.04 * Math.min(1, p.pen / DMAX), 1 + 0.02 * Math.min(1, p.pen / DMAX));
    for (const c of p.claws) {
      const ext = -0.02 + 0.06 * p.claw;
      c.position.copy(c.userData.base).addScaledVector(c.userData.dir, ext);
      c.visible = p.claw > 0.05;
    }
    // 手腕 → 肩 的手臂
    tmpV.set(0, 0.03, 0.16).applyEuler(p.g.rotation).add(p.g.position);
    const sh = SH[p.side];
    tmpD.set(sh.x, sh.y, sh.z).sub(tmpV);
    const len = tmpD.length();
    setSeg(p.arm, tmpV, sh, Math.max(0.09, 0.16 - len * 0.02));
  }

  // ---------- 舞动的面粉 / 蒸汽（软圆贴图 Sprites） ----------
  function cloudTex() {
    const c = mkCanvas(128, 128), g = c.getContext('2d');
    for (let k = 0; k < 14; k++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 30;
      const x = 64 + Math.cos(a) * r, y = 64 + Math.sin(a) * r, rad = rnd(14, 34);
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.5)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    }
    g.globalCompositeOperation = 'destination-in';
    const m = g.createRadialGradient(64, 64, 20, 64, 64, 63);
    m.addColorStop(0, 'rgba(0,0,0,1)');
    m.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = m;
    g.fillRect(0, 0, 128, 128);
    return texOf(c);
  }
  const clouds = [0, 1, 2, 3].map(cloudTex);
  const parts = [];
  for (let k = 0; k < 60; k++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: clouds[k % 4], depthWrite: false, transparent: true, opacity: 0,
      color: 0xfffaf0, toneMapped: false, fog: false,
    }));
    s.visible = false;
    s.renderOrder = 100;
    s.userData = { life: 0, max: 1, v: new THREE.Vector3(), damp: 1.6, size: 0.1, op: 0.3, rot: 0 };
    scene.add(s);
    parts.push(s);
  }
  let partI = 0;
  function puff(p, str) {
    const amount = (1 - 0.75 * knead) * str;
    const n = Math.round(4 + 5 * amount);
    for (let k = 0; k < n; k++) {
      const s = parts[partI++ % parts.length], u = s.userData;
      const a = Math.random() * Math.PI * 2;
      const ex = Math.cos(a), ez = Math.sin(a);
      s.position.set(p.x + ex * 0.28, p.surf + 0.02, p.z + ez * 0.32);
      u.v.set(ex * rnd(0.17, 0.5), rnd(0.11, 0.31), ez * rnd(0.17, 0.5));
      u.damp = 1.6;
      u.life = 0;
      u.max = rnd(1.0, 1.9);
      u.size = rnd(0.1, 0.2);
      u.op = rnd(0.25, 0.5) * (0.35 + 0.65 * amount);
      s.material.rotation = rnd(0, 6.28);
      u.rot = rnd(-0.6, 0.6);
      s.visible = true;
    }
  }
  let steamLeft = 0, steamT = 0;
  function steam(k) {
    const s = parts[partI++ % parts.length], u = s.userData;
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.6;
    s.position.set(Math.cos(a) * r, breadTop * 0.9, Math.sin(a) * r);
    u.v.set(rnd(-0.05, 0.05), rnd(0.25, 0.42), rnd(-0.05, 0.05));
    u.life = 0;
    u.max = rnd(2.4, 3.6);
    u.size = rnd(0.3, 0.5);
    u.op = rnd(0.12, 0.22) * k;
    u.damp = 0.25;
    s.material.rotation = rnd(0, 6.28);
    u.rot = rnd(-0.3, 0.3);
    s.visible = true;
  }
  function updateParts(dt) {
    let alive = false;
    for (const s of parts) {
      if (!s.visible) continue;
      alive = true;
      const u = s.userData;
      u.life += dt;
      const f = u.life / u.max;
      if (f >= 1) { s.visible = false; continue; }
      s.position.addScaledVector(u.v, dt);
      u.v.multiplyScalar(Math.exp(-dt * (u.damp ?? 1.6)));
      u.v.y += dt * 0.02;
      const sc = u.size * (0.5 + 1.5 * Math.sqrt(f));
      s.scale.set(sc, sc, sc);
      s.material.opacity = u.op * (f < 0.15 ? f / 0.15 : Math.pow(1 - (f - 0.15) / 0.85, 1.5));
      s.material.rotation += u.rot * dt;
    }
    return alive;
  }

  // ---------- 音效（棕噪声做「噗叽」） ----------
  let whiteBuf = null, brownBuf = null;
  const getBuf = (ctx, brown) => {
    if (brown ? !brownBuf : !whiteBuf) {
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const d = buf.getChannelData(0);
      if (brown) {
        let last = 0;
        for (let i = 0; i < len; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5; }
        brownBuf = buf;
      } else {
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        whiteBuf = buf;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = brown ? brownBuf : whiteBuf;
    return src;
  };
  function noiseHit(ctx, dest, freq, q, type, vol, attack, decay, rate = 1, delay = 0, brown = false) {
    const t0 = ctx.currentTime + delay;
    const s = getBuf(ctx, brown);
    s.loop = true;
    s.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    s.connect(f).connect(g).connect(dest);
    s.start(t0, Math.random() * 1.5);
    s.stop(t0 + attack + decay + 0.05);
    return f;
  }
  audio.registerSounds({
    // 按面团的「噗叽」：闷软的棕噪，慢起慢落
    squish(ctx, dest, { s = 1 } = {}) {
      const r = 0.85 + Math.random() * 0.3;
      const f = noiseHit(ctx, dest, 380 * r, 0.8, 'lowpass', 0.34 * s, 0.045, 0.26, 1, 0, true);
      f.frequency.setTargetAtTime(170 * r, ctx.currentTime + 0.03, 0.08);
      noiseHit(ctx, dest, 700 * r, 3, 'bandpass', 0.04 * s, 0.05, 0.18, r);
    },
    unstick(ctx, dest, { s = 1 } = {}) {
      noiseHit(ctx, dest, 900, 1.2, 'lowpass', 0.06 * s, 0.01, 0.07, 1, 0.01, true);
    },
    oven(ctx, dest, { dur = 5 } = {}) {
      const t0 = ctx.currentTime;
      const s = getBuf(ctx, true);
      s.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 220;
      f.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.8);
      g.gain.setValueAtTime(0.12, t0 + dur - 0.9);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      s.connect(f).connect(g).connect(dest);
      s.start(t0);
      s.stop(t0 + dur + 0.1);
    },
    ding(ctx, dest) {
      const t0 = ctx.currentTime;
      for (const [fr, v, d] of [[2093, 0.13, 1.4], [2093 * 2.76, 0.05, 0.6], [2093 * 5.4, 0.025, 0.3]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = fr;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(v, t0 + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
        o.connect(g).connect(dest);
        o.start(t0);
        o.stop(t0 + d + 0.05);
      }
    },
    pat(ctx, dest) {
      const r = 0.9 + Math.random() * 0.2;
      noiseHit(ctx, dest, 600 * r, 0.8, 'lowpass', 0.22, 0.006, 0.09, 1, 0, true);
      noiseHit(ctx, dest, 1800 * r, 1.5, 'bandpass', 0.03, 0.003, 0.05, r);
    },
  });

  // ---------- 输入：点哪儿揉哪儿 ----------
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.32);
  const hit = new THREE.Vector3();
  function targetFromScreen(cx, cy) {
    ndc.set(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(plane, hit)) return [0, 0];
    return [hit.x, hit.z];
  }
  let lastUser = -10, demoT = 0, demoSide = 0, demoHeld = null, now = 0;
  function userInput() {
    lastUser = now;
    if (demoHeld) { release(demoHeld); demoHeld = null; }
  }
  const ptrPaw = new Map();
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio.ensure();
    if (phase === 'baking' || phase === 'swap') return;
    userInput();
    if (phase === 'baked') {
      // 戳烤好的面包
      audio.play('pat');
      breadPoke = 1;
      return;
    }
    const side = e.clientX < innerWidth / 2 ? 0 : 1;
    const [x, z] = targetFromScreen(e.clientX, e.clientY);
    ptrPaw.set(e.pointerId, side);
    press(paws[side], x, z);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 老浏览器 */ }
    hintEl.classList.add('off');
  }, { passive: false });
  canvas.addEventListener('pointermove', e => {
    const side = ptrPaw.get(e.pointerId);
    if (side === undefined || phase !== 'dough') return;
    const p = paws[side];
    if (p.phase !== 'hold' && p.phase !== 'down' && p.phase !== 'move') return;
    const [x, z] = targetFromScreen(e.clientX, e.clientY);
    // 拖着走 = 一路按过去（走出一小段就换下一按）
    if (Math.hypot(x - p.toX, z - p.toZ) > 0.34) press(p, x, z);
  });
  const up = e => {
    const side = ptrPaw.get(e.pointerId);
    if (side !== undefined) {
      release(paws[side]);
      ptrPaw.delete(e.pointerId);
    }
  };
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);

  // 没人碰时，猫自己慢慢踩奶
  function demo(dt) {
    const idle = now - lastUser;
    if (idle < 6 || phase !== 'dough') return;
    if (idle > 46) { if (demoHeld) { release(demoHeld); demoHeld = null; } return; }
    demoT -= dt;
    if (demoHeld && demoT < 0.42) { release(demoHeld); demoHeld = null; }
    if (demoT <= 0) {
      demoT = 0.62 + rnd(0, 0.1);
      demoSide ^= 1;
      const p = paws[demoSide];
      if (p.phase === 'rest') {
        press(p, (demoSide ? 0.3 : -0.3) + rnd(-0.08, 0.08), 0.12 + rnd(-0.08, 0.08));
        demoHeld = p;
      }
    }
  }

  // ---------- 烘烤 ----------
  const BAKE_DUR = 5;
  const BAKE0 = new Float32Array(NV * 3);
  const ovenLight = new THREE.PointLight(0xff8a3c, 0, 7, 1.2);
  ovenLight.position.set(0, 1.1, 0.35);
  scene.add(ovenLight);
  let bakeT = 0, swapT = 0, swapped = false, breadTop = 0.7, mat0 = null, breadPoke = 0;
  const smooth01 = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  function setBakedShape(r) {
    const sx = 1 + 0.07 * r, sy = 1 + 0.28 * r;
    for (let i = 0; i < NV * 3; i += 3) {
      posArr[i] = BAKE0[i] * sx;
      posArr[i + 1] = BAKE0[i + 1] * sy;
      posArr[i + 2] = BAKE0[i + 2] * sx;
    }
    doughGeo.attributes.position.needsUpdate = true;
    gridNormals();
  }
  function startBake() {
    if (phase !== 'dough') return;
    if (demoHeld) { release(demoHeld); demoHeld = null; }
    for (const p of paws) { p.held = false; p.released = true; if (p.phase === 'hold' || p.phase === 'down') commit(p); }
    for (let i = 0; i < NV * 3; i++) BAKE0[i] = REST[i] + D[i];
    D.fill(0); AL.fill(0); AR.fill(0);
    lastCommit = -100;
    for (const p of paws) { p.touching = false; p.lastBox = null; p.pen = 0; }
    mat0 = { r: doughMat.roughness, c: doughMat.clearcoat, s: doughMat.sheen, b: doughMat.bumpScale };
    phase = 'baking';
    bakeT = 0;
    drawBake();
    goTo(paws[0], -0.55, 1.05, 0);
    goTo(paws[1], 0.55, 1.05, 0);
    audio.play('oven', { dur: BAKE_DUR });
    lastUser = now;
  }
  function newDough() {
    phase = 'swap';
    swapT = 0;
    swapped = false;
    steamLeft = 0;
    breadPoke = 0;
    drawBake();
    goTo(paws[0], -0.55, 1.05, 0);
    goTo(paws[1], 0.55, 1.05, 0);
    lastUser = now;
  }
  function bakeUpdate(dt) {
    if (phase === 'baking') {
      bakeT += dt;
      const u = Math.min(1, bakeT / BAKE_DUR);
      const rise = smooth01(0.08, 0.7, u), col = smooth01(0.25, 0.95, u);
      setBakedShape(rise);
      bakeU.value = col;
      doughMat.roughness = mat0.r + (0.6 - mat0.r) * col;
      doughMat.clearcoat = mat0.c + (0.12 - mat0.c) * col;
      doughMat.sheen = mat0.s * (1 - col);
      doughMat.bumpScale = mat0.b + (0.5 - mat0.b) * col;
      ovenLight.intensity = 16 * smooth01(0, 0.15, u) * (1 - smooth01(0.8, 1, u));
      needRender = 2;
      if (u >= 1) {
        breadTop = 0;
        for (let i = 1; i < NV * 3; i += 3) breadTop = Math.max(breadTop, posArr[i]);
        phase = 'baked';
        audio.play('ding');
        toastEl.textContent = i18n.t('baked');
        toastEl.classList.add('on');
        steamLeft = 9;
        steamT = 0;
        drawBake();
      }
    } else if (phase === 'swap') {
      swapT += dt;
      if (swapT < 0.3) {
        dough.scale.setScalar(Math.max(0.001, 1 - ease(swapT / 0.3)));
      } else {
        if (!swapped) {
          swapped = true;
          D.fill(0); AL.fill(0); AR.fill(0);
          presses = 0;
          setKnead();
          bakeU.value = 0;
          paintDough();
          dirty = true;
          toastEl.classList.remove('on');
        }
        const u = Math.min(1, (swapT - 0.3) / 0.45);
        const b = 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2); // 有点弹劲地冒出来
        dough.scale.setScalar(Math.max(0.001, b));
        if (u >= 1) {
          dough.scale.setScalar(1);
          phase = 'dough';
          drawBake();
          for (const p of paws) {
            const x = p.side ? 0.34 : -0.34;
            goTo(p, x, 0.2, surfaceAt(x, 0.2));
          }
        }
      }
      needRender = 2;
    }
    if (steamLeft > 0) {
      steamLeft -= dt;
      steamT -= dt;
      if (steamT <= 0) { steamT = 0.12; steam(Math.min(1, steamLeft / 4)); }
    }
  }

  function drawBake() {
    const again = phase === 'baked';
    bakeBtn.textContent = i18n.t(again ? 'again' : 'bake');
    bakeBtn.disabled = phase === 'baking' || phase === 'swap';
    shareBtn.textContent = i18n.t('share');
    shareBtn.hidden = !again;
  }
  bakeBtn.addEventListener('click', () => {
    audio.ensure();
    lastUser = now;
    if (phase === 'dough') startBake();
    else if (phase === 'baked') newDough();
  });

  // ---------- 分享 ----------
  function shareBread() {
    renderer.render(scene, camera);
    const s = Math.min(canvas.width, canvas.height);
    const out = document.createElement('canvas');
    out.width = out.height = 512;
    const g = out.getContext('2d');
    g.drawImage(canvas, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s, 0, 0, 512, 512);
    g.fillStyle = 'rgba(30,20,12,.45)';
    g.fillRect(0, 448, 512, 64);
    g.fillStyle = '#fff';
    g.font = 'bold 24px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    g.fillText('🍞 ' + i18n.t('title'), 18, 490);
    out.toBlob(blob => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'kneading-cat-bread.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    }, 'image/png');
  }
  shareBtn.addEventListener('click', shareBread);

  // ---------- 语言 ----------
  function applyLang() {
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    drawBake();
    if (toastEl.classList.contains('on')) toastEl.textContent = i18n.t('baked');
    needRender = 2;
  }
  document.addEventListener('langchange', applyLang);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 1.75));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    needRender = 2;
  });

  // ---------- 法线：从网格邻差直接算（比逐三角形快） ----------
  function gridNormals() {
    const S = GN + 1, P = posArr, N = nrmArr;
    for (let i = 0; i <= GN; i++) {
      const i0 = i > 0 ? i - 1 : i, i1 = i < GN ? i + 1 : i;
      for (let j = 0; j <= GN; j++) {
        const j0 = j > 0 ? j - 1 : j, j1 = j < GN ? j + 1 : j;
        const a = (i1 * S + j) * 3, b = (i0 * S + j) * 3, c = (i * S + j1) * 3, d = (i * S + j0) * 3;
        const ux = P[a] - P[b], uy = P[a + 1] - P[b + 1], uz = P[a + 2] - P[b + 2];
        const vx = P[c] - P[d], vy = P[c + 1] - P[d + 1], vz = P[c + 2] - P[d + 2];
        const nx = vy * uz - vz * uy, ny = vz * ux - vx * uz, nz = vx * uy - vy * ux;
        const l = Math.hypot(nx, ny, nz) || 1, o = (i * S + j) * 3;
        N[o] = nx / l; N[o + 1] = ny / l; N[o + 2] = nz / l;
      }
    }
    doughGeo.attributes.normal.needsUpdate = true;
  }
  // 痕迹边缘慢慢变圆润、缓慢回弹；长时间不碰就停算
  const DECAY_TICK = Math.exp(-0.05 / 120);
  function smoothD() {
    if (now - lastCommit > 45) return false;
    DT.set(D);
    for (let i = 0; i < NV * 3; i++) DT[i] *= DECAY_TICK;
    D.set(DT);
    const S = GN + 1, k = 0.025;
    for (let i = 1; i < GN; i++) for (let j = 1; j < GN; j++) {
      const v = i * S + j;
      for (let c = 0; c < 3; c++) {
        const a = DT[(v - 1) * 3 + c] + DT[(v + 1) * 3 + c] + DT[(v - S) * 3 + c] + DT[(v + S) * 3 + c];
        D[v * 3 + c] = DT[v * 3 + c] + k * (a * 0.25 - DT[v * 3 + c]);
      }
    }
    return true;
  }

  // ---------- 主循环 ----------
  let needRender = 3;
  let lastT = performance.now(), smoothAcc = 0;
  const camBob = new THREE.Vector3();
  let camRoll = 0;

  function update(dt) {
    now += dt;
    demo(dt);
    for (const p of paws) updatePaw(p, dt);
    smoothAcc += dt;
    let tick = false;
    while (smoothAcc > 0.05) { smoothAcc -= 0.05; if (smoothD()) tick = true; }
    for (const p of paws) {
      const moving = p.phase !== 'rest' || Math.abs(p.y - (p.lastY ?? -9)) > 1e-5;
      if (phase === 'dough') { if (moving || tick || !p.touching) collide(p); }
      else p.pen = 0;
      p.lastY = p.y;
    }
    bakeUpdate(dt);
    if (dirty && phase === 'dough') {
      dirty = false;
      needRender = 2;
      for (let i = 0; i < NV * 3; i++) posArr[i] = REST[i] + D[i] + AL[i] + AR[i];
      doughGeo.attributes.position.needsUpdate = true;
      gridNormals();
      renderer.shadowMap.needsUpdate = true;
    }
    // 按压时猫的身体微沉 + 相机轻晃
    const pl = paws[0].pen / DMAX, pr = paws[1].pen / DMAX;
    const tx = (pr - pl) * 0.05, ty = -(pl + pr) * 0.04, tz = -(pl + pr) * 0.04;
    const kk = 1 - Math.exp(-dt * 7);
    if (Math.abs(tx - camBob.x) + Math.abs(ty - camBob.y) + Math.abs(tz - camBob.z) > 2e-5) needRender = 2;
    camBob.x += (tx - camBob.x) * kk;
    camBob.y += (ty - camBob.y) * kk;
    camBob.z += (tz - camBob.z) * kk;
    camRoll += ((pl - pr) * 0.025 - camRoll) * kk;
    camera.position.copy(CAM_BASE).add(camBob);
    camera.lookAt(CAM_LOOK.x + camBob.x * 0.5, CAM_LOOK.y, CAM_LOOK.z);
    camera.rotateZ(camRoll);
    for (const p of paws) placePaw(p);
    if (updateParts(dt)) needRender = 2;
    if (paws[0].phase !== 'rest' || paws[1].phase !== 'rest') needRender = 2;
    if (phase === 'baked' && breadPoke > 0) {
      breadPoke = Math.max(0, breadPoke - dt * 5);
      dough.scale.set(1 + breadPoke * 0.06, 1 - breadPoke * 0.1, 1 + breadPoke * 0.06);
      needRender = 2;
    }
  }

  function frame(t) {
    const dt = Math.min(0.05, (t - lastT) / 1000);
    lastT = t;
    update(dt);
    if (needRender > 0) {
      needRender--;
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }

  applyLang();
  drawBake();
  renderer.render(scene, camera);
  requestAnimationFrame(t => { lastT = t; frame(t); });
}
