// games/kumori-glass/main.js — 起雾玻璃：雪夜的窗、擦雾、呵气、水珠
// 模拟（雾场/水场/水珠）全部在 core.js；这里做场景、玻璃着色器、交互与音效。
// 窗外景色画进 canvas 当背景板，降采样链出清晰/中景/模糊三层，玻璃按雾浓度混叠；
// 擦出来的水珠当作透镜，把窗外的灯拉成倒转的小景象。
import * as THREE from '../../vendor/three/build/three.module.min.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';
import { createGlass, dropRadius } from './core.js';

const GH = 1.2;                 // 窗玻璃高（米）
const FR = 0.065;               // 窗框宽
const FOV = 40;
const GMAX = 200;               // 格子长边格数（雾场/水场分辨率；启动与每帧成本都随它平方增长）
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);

export function start(L) {
  const t0 = performance.now(); // 启动计时：window.__bootMs 可在真机上远程排查
  const i18n = initI18n({ zh: L.zh, en: L.en });
  const head = renderHeader({ prefix: 'kumori-glass' });
  preventLongPressDefaults();
  const audio = makeAudio('kumori-glass');

  const canvas = document.getElementById('cv');
  const hintEl = document.getElementById('hint');
  const sizeBtn = document.getElementById('size');
  const resetBtn = document.getElementById('reset');
  const photoBtn = document.getElementById('photo');

  const coarse = matchMedia('(pointer: coarse)').matches;

  // ---------- 渲染器 / 相机 ----------
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.05, 400);
  let GW = 0.9, ppw = 500;
  const res = new THREE.Vector2(1, 1);

  // ---------- 房间（墙 + 窗框 + 窗台） ----------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x2a2622);

  function plasterTex() {
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#f1ebe1';
    g.fillRect(0, 0, 256, 256);
    const im = g.getImageData(0, 0, 256, 256), d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (Math.random() - 0.5) * 14;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.repeat.set(2, 2);
    return t;
  }
  function woodTex() {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#a77b52';
    g.fillRect(0, 0, 512, 64);
    for (let i = 0; i < 46; i++) {
      const y = Math.random() * 64;
      g.strokeStyle = `rgba(${Math.random() < 0.5 ? '90,58,34' : '196,150,108'},${rand(0.15, 0.4)})`;
      g.lineWidth = rand(0.5, 2.5);
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 3 + rand(-0.6, 0.6));
      g.stroke();
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: plasterTex(), roughness: 0.95 });
  const alMat = new THREE.MeshStandardMaterial({ color: 0xc4c7cb, roughness: 0.38, metalness: 0.25 });
  const alDark = new THREE.MeshStandardMaterial({ color: 0x8a8e93, roughness: 0.45, metalness: 0.25 });
  const sillMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: woodTex(), roughness: 0.55 });
  const box = new THREE.BoxGeometry(1, 1, 1);
  const mk = mat => { const m = new THREE.Mesh(box, mat); scene.add(m); return m; };
  const room = { revL: mk(wallMat), revR: mk(wallMat), revT: mk(wallMat), frL: mk(alMat), frR: mk(alMat), frT: mk(alMat), frB: mk(alMat), lipL: mk(alDark), lipR: mk(alDark), lipT: mk(alDark), lipB: mk(alDark), sill: mk(sillMat) };
  const WALL_Z = 0.16;
  const wall = new THREE.Mesh(undefined, wallMat);
  wall.position.z = WALL_Z;
  scene.add(wall);
  function place(m, x0, x1, y0, y1, z0, z1) {
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    m.scale.set(Math.max(1e-3, x1 - x0), Math.max(1e-3, y1 - y0), Math.max(1e-3, z1 - z0));
  }
  function layoutRoom() {
    const hw = GW / 2, hh = GH / 2, ow = hw + FR, oh = hh + FR, BIG = 30;
    place(room.frL, -ow, -hw, -oh, oh, -0.03, 0.05);
    place(room.frR, hw, ow, -oh, oh, -0.03, 0.05);
    place(room.frT, -ow, ow, hh, oh, -0.03, 0.05);
    place(room.frB, -ow, ow, -oh, -hh, -0.03, 0.05);
    const lp = 0.012;
    place(room.lipL, -hw, -hw + lp, -hh, hh, 0, 0.022);
    place(room.lipR, hw - lp, hw, -hh, hh, 0, 0.022);
    place(room.lipT, -hw, hw, hh - lp, hh, 0, 0.022);
    place(room.lipB, -hw, hw, -hh, -hh + lp * 1.6, 0, 0.026);
    place(room.revL, -ow - 0.01, -ow, -oh, oh + 0.01, 0.05, WALL_Z);
    place(room.revR, ow, ow + 0.01, -oh, oh + 0.01, 0.05, WALL_Z);
    place(room.revT, -ow - 0.01, ow + 0.01, oh, oh + 0.01, 0.05, WALL_Z);
    place(room.sill, -ow - 0.08, ow + 0.08, -oh - 0.035, -oh, 0.05, WALL_Z + 0.12);
    const sh = new THREE.Shape([new THREE.Vector2(-BIG, -BIG), new THREE.Vector2(BIG, -BIG), new THREE.Vector2(BIG, BIG), new THREE.Vector2(-BIG, BIG)]);
    sh.holes.push(new THREE.Path([
      new THREE.Vector2(-ow - 0.01, -oh - 0.035), new THREE.Vector2(-ow - 0.01, oh + 0.01),
      new THREE.Vector2(ow + 0.01, oh + 0.01), new THREE.Vector2(ow + 0.01, -oh - 0.035),
    ]));
    if (wall.geometry) wall.geometry.dispose();
    wall.geometry = new THREE.ShapeGeometry(sh);
    room.sill.material.map.repeat.set(GW * 1.3, 1);
  }
  scene.add(new THREE.HemisphereLight(0xc8d2e8, 0xa08c78, 1.1));
  const lamp = new THREE.DirectionalLight(0xffdcb0, 2.6);
  lamp.position.set(-0.6, 2.6, 3.0);
  lamp.target.position.set(0, -0.2, 0);
  scene.add(lamp, lamp.target);

  // ---------- 窗外雪夜（画进 canvas 当背景板） ----------
  function paintNight() {
    const S = 1024, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d');
    // 夜空
    const sky = g.createLinearGradient(0, 0, 0, S);
    sky.addColorStop(0, '#0a0d1a');
    sky.addColorStop(0.45, '#141a2c');
    sky.addColorStop(0.72, '#232a3d');
    sky.addColorStop(1, '#2c3040');
    g.fillStyle = sky;
    g.fillRect(0, 0, S, S);
    // 星
    for (let i = 0; i < 220; i++) {
      const y = Math.random() * S * 0.55;
      g.fillStyle = `rgba(255,255,255,${rand(0.15, 0.8) * (1 - y / (S * 0.6))})`;
      g.fillRect(Math.random() * S, y, rand(0.6, 1.8), rand(0.6, 1.8));
    }
    // 月亮
    {
      const mx = S * 0.74, my = S * 0.2, r = 46;
      const halo = g.createRadialGradient(mx, my, r * 0.5, mx, my, r * 5);
      halo.addColorStop(0, 'rgba(220,225,240,0.25)');
      halo.addColorStop(1, 'rgba(220,225,240,0)');
      g.fillStyle = halo;
      g.fillRect(mx - r * 5, my - r * 5, r * 10, r * 10);
      g.fillStyle = '#e8ecf5';
      g.beginPath(); g.arc(mx, my, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(190,198,215,0.5)';
      g.beginPath(); g.arc(mx - 12, my - 8, 9, 0, Math.PI * 2); g.arc(mx + 14, my + 10, 6, 0, Math.PI * 2); g.fill();
    }
    // 远处城市：两排剪影楼 + 亮窗
    for (const [base, hMax, alpha] of [[S * 0.62, 90, 0.35], [S * 0.68, 140, 0.55]]) {
      let x = -20;
      while (x < S + 20) {
        const bw = rand(28, 70), bh = rand(hMax * 0.4, hMax);
        g.fillStyle = `rgba(8,10,18,${alpha})`;
        g.fillRect(x, base - bh, bw, bh + 40);
        for (let wy = base - bh + 8; wy < base - 6; wy += 12) {
          for (let wx = x + 5; wx < x + bw - 7; wx += 10) {
            if (Math.random() < 0.28) {
              const warm = Math.random() < 0.72;
              g.fillStyle = warm ? `rgba(255,196,120,${rand(0.35, 0.85)})` : `rgba(150,190,255,${rand(0.3, 0.7)})`;
              g.fillRect(wx, wy, rand(3, 5), rand(3, 6));
            }
          }
        }
        x += bw + rand(4, 18);
      }
    }
    // 积雪地
    const ground = g.createLinearGradient(0, S * 0.66, 0, S);
    ground.addColorStop(0, '#8d99b3');
    ground.addColorStop(0.5, '#aab6cc');
    ground.addColorStop(1, '#c4ccdd');
    g.fillStyle = ground;
    g.fillRect(0, S * 0.66, S, S * 0.34);
    for (let i = 0; i < 300; i++) { // 雪的起伏
      g.fillStyle = `rgba(255,255,255,${rand(0.02, 0.08)})`;
      const x = Math.random() * S, y = S * (0.66 + Math.random() * 0.34);
      g.beginPath(); g.ellipse(x, y, rand(20, 90), rand(4, 14), 0, 0, Math.PI * 2); g.fill();
    }
    // 路灯的光斑
    for (const lx of [S * 0.13, S * 0.5, S * 0.87]) {
      const ly = S * 0.72;
      const glow = g.createRadialGradient(lx, ly, 2, lx, ly, 70);
      glow.addColorStop(0, 'rgba(255,190,110,0.75)');
      glow.addColorStop(0.25, 'rgba(255,170,90,0.22)');
      glow.addColorStop(1, 'rgba(255,170,90,0)');
      g.fillStyle = glow;
      g.fillRect(lx - 70, ly - 70, 140, 140);
      g.fillStyle = 'rgba(30,30,40,0.9)';
      g.fillRect(lx - 2, ly - 55, 4, 55);
      g.fillStyle = '#ffe2b0';
      g.beginPath(); g.arc(lx, ly - 55, 4, 0, Math.PI * 2); g.fill();
    }
    // 雪人（戴围巾，猫脸）
    {
      const sx = S * 0.3, sy = S * 0.8;
      const ball = (bx, by, r) => {
        const gr = g.createRadialGradient(bx - r * 0.35, by - r * 0.4, r * 0.2, bx, by, r);
        gr.addColorStop(0, '#f4f7ff');
        gr.addColorStop(1, '#b9c3da');
        g.fillStyle = gr;
        g.beginPath(); g.arc(bx, by, r, 0, Math.PI * 2); g.fill();
      };
      ball(sx, sy, 74);
      ball(sx, sy - 92, 52);
      ball(sx, sy - 148, 36);
      // 围巾
      g.strokeStyle = '#a3322c';
      g.lineWidth = 14;
      g.lineCap = 'round';
      g.beginPath(); g.moveTo(sx - 46, sy - 116); g.quadraticCurveTo(sx, sy - 104, sx + 46, sy - 118); g.stroke();
      g.beginPath(); g.moveTo(sx + 34, sy - 112); g.lineTo(sx + 44, sy - 62); g.stroke();
      // 猫脸：眼、耳、鼻
      g.fillStyle = '#2b2320';
      g.beginPath(); g.ellipse(sx - 13, sy - 152, 4.5, 6, 0, 0, Math.PI * 2); g.ellipse(sx + 13, sy - 152, 4.5, 6, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#e89aa2';
      g.beginPath(); g.moveTo(sx - 3, sy - 141); g.lineTo(sx + 3, sy - 141); g.lineTo(sx, sy - 136); g.closePath(); g.fill();
      g.strokeStyle = '#2b2320';
      g.lineWidth = 2;
      for (const s of [-1, 1]) {
        g.beginPath(); g.moveTo(sx + s * 12, sy - 172); g.lineTo(sx + s * 26, sy - 188); g.stroke();
      }
      // 手臂树枝
      g.strokeStyle = '#5a4128';
      g.lineWidth = 5;
      g.beginPath(); g.moveTo(sx - 48, sy - 100); g.lineTo(sx - 92, sy - 128); g.moveTo(sx + 48, sy - 100); g.lineTo(sx + 92, sy - 126); g.stroke();
    }
    // 阳台栏杆（近景剪影）
    g.fillStyle = 'rgba(14,15,20,0.95)';
    g.fillRect(0, S * 0.78, S, 10);
    g.fillRect(0, S * 0.92, S, 14);
    for (let x = 20; x < S; x += 64) g.fillRect(x, S * 0.78, 7, S * 0.16);
    g.fillStyle = 'rgba(200,212,235,0.85)'; // 扶手上的积雪
    g.fillRect(0, S * 0.775, S, 5);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }

  // 外景渲染目标 + 雪
  const outScene = new THREE.Scene();
  let backdrop = null;
  {
    backdrop = new THREE.Mesh(
      new THREE.PlaneGeometry(30, 22),
      new THREE.MeshBasicMaterial({ map: paintNight(), toneMapped: false, fog: false })
    );
    backdrop.position.set(0, -0.5, -6);
    outScene.add(backdrop);
  }
  const snowFall = (() => {
    const N = 1200, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const z = -0.08 - Math.pow(Math.random(), 1.7) * 16;
      pos[i * 3] = rand(-1, 1) * (1.2 + (-z) * 0.5);
      pos[i * 3 + 1] = rand(-10, 4);
      pos[i * 3 + 2] = z;
      seed[i] = Math.random();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 } },
      vertexShader: `attribute float aSeed; uniform float uTime, uScale; varying float vA, vWarm;
        void main(){
          vec3 p = position; float sp = 0.22 + aSeed * 0.3;
          p.y = mod(p.y - uTime * sp + 10.0, 14.0) - 10.0;
          p.x += sin(uTime * (0.4 + aSeed * 0.5) + aSeed * 40.0) * 0.12;
          p.z += cos(uTime * 0.3 + aSeed * 17.0) * 0.05;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float d = -mv.z;
          gl_PointSize = max(1.0, (0.011 + aSeed * 0.008) * uScale / d);
          vA = clamp(1.6 / (1.0 + d * 0.08), 0.0, 1.0) * smoothstep(-9.5, -8.0, p.y);
          vWarm = exp(-max(0.0, -p.z - 0.2) * 0.6);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying float vA, vWarm;
        void main(){
          vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0;
          float a = smoothstep(1.0, 0.25, r) * vA;
          vec3 c = mix(vec3(0.55, 0.6, 0.78), vec3(1.25, 1.05, 0.85), vWarm);
          gl_FragColor = vec4(c * a * 0.9, a);
        }`,
    });
    const p = new THREE.Points(g, mat);
    p.frustumCulled = false;
    outScene.add(p);
    return mat;
  })();

  // 降采样 + 高斯模糊链（窗外景色的清晰/中景/模糊三档）
  const fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const fsScene = new THREE.Scene();
  const fsMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  fsMesh.frustumCulled = false;
  fsScene.add(fsMesh);
  const FS_V = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';
  const rtOpt = { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter };
  const downMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uTx: { value: new THREE.Vector2() } },
    vertexShader: FS_V, depthTest: false, depthWrite: false,
    fragmentShader: 'varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTx; void main(){ vec2 o = uTx; gl_FragColor = 0.25 * (texture2D(tSrc, vUv + vec2(-o.x,-o.y)) + texture2D(tSrc, vUv + vec2(o.x,-o.y)) + texture2D(tSrc, vUv + vec2(-o.x,o.y)) + texture2D(tSrc, vUv + vec2(o.x,o.y))); }',
  });
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: FS_V, depthTest: false, depthWrite: false,
    fragmentShader: `varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uDir;
      void main(){ vec4 c = texture2D(tSrc, vUv) * 0.2270;
        c += (texture2D(tSrc, vUv + uDir * 1.3846) + texture2D(tSrc, vUv - uDir * 1.3846)) * 0.3162;
        c += (texture2D(tSrc, vUv + uDir * 3.2308) + texture2D(tSrc, vUv - uDir * 3.2308)) * 0.0703;
        gl_FragColor = c; }`,
  });
  const rtOut = new THREE.WebGLRenderTarget(4, 4, rtOpt);
  const rtMid = new THREE.WebGLRenderTarget(4, 4, rtOpt);
  const rtS1 = new THREE.WebGLRenderTarget(4, 4, rtOpt);
  const rtS2 = new THREE.WebGLRenderTarget(4, 4, rtOpt);
  function pass(mat, target) { fsMesh.material = mat; renderer.setRenderTarget(target); renderer.render(fsScene, fsCam); }
  function renderOutside() {
    renderer.setRenderTarget(rtOut);
    renderer.render(outScene, camera);
    downMat.uniforms.tSrc.value = rtOut.texture; downMat.uniforms.uTx.value.set(1 / rtOut.width, 1 / rtOut.height); pass(downMat, rtMid);
    downMat.uniforms.tSrc.value = rtMid.texture; downMat.uniforms.uTx.value.set(1 / rtMid.width, 1 / rtMid.height); pass(downMat, rtS1);
    blurMat.uniforms.tSrc.value = rtS1.texture; blurMat.uniforms.uDir.value.set(1.6 / rtS1.width, 0); pass(blurMat, rtS2);
    blurMat.uniforms.tSrc.value = rtS2.texture; blurMat.uniforms.uDir.value.set(0, 1.6 / rtS1.height); pass(blurMat, rtS1);
    blurMat.uniforms.tSrc.value = rtS1.texture; blurMat.uniforms.uDir.value.set(1.0 / rtS1.width, 0); pass(blurMat, rtS2);
    blurMat.uniforms.tSrc.value = rtS2.texture; blurMat.uniforms.uDir.value.set(0, 1.0 / rtS1.height); pass(blurMat, rtS1);
    renderer.setRenderTarget(null);
  }

  // ---------- 凝珠纹样（无缝 DataTexture：法线/高度/出生阈值） ----------
  function dropTile(S, count, rMin, rMax, pow) {
    const H = new Float32Array(S * S), NX = new Float32Array(S * S), NY = new Float32Array(S * S), T = new Float32Array(S * S);
    for (let n = 0; n < count; n++) {
      const cx = Math.random() * S, cy = Math.random() * S;
      const r = rMin + (rMax - rMin) * Math.pow(Math.random(), pow), th = Math.random();
      const ex = rand(0.88, 1.12), R = Math.ceil(r * 1.15) + 1;
      for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
        const dx = (Math.floor(cx) + x + 0.5 - cx) / (r * ex), dy = (Math.floor(cy) + y + 0.5 - cy) / (r / ex);
        const q = dx * dx + dy * dy;
        if (q >= 1) continue;
        const h = Math.sqrt(1 - q);
        const px = ((Math.floor(cx) + x) % S + S) % S, py = ((Math.floor(cy) + y) % S + S) % S, k = py * S + px;
        if (h > H[k]) { H[k] = h; NX[k] = dx; NY[k] = dy; T[k] = th; }
      }
    }
    const d = new Uint8Array(S * S * 4);
    for (let k = 0; k < S * S; k++) {
      d[k * 4] = Math.round((NX[k] * 0.5 + 0.5) * 255);
      d[k * 4 + 1] = Math.round((NY[k] * 0.5 + 0.5) * 255);
      d[k * 4 + 2] = Math.round(H[k] * 255);
      d[k * 4 + 3] = Math.round(T[k] * 255);
    }
    const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  }
  const microTex = dropTile(512, 5200, 1.1, 4.6, 2.2);
  const beadTex = dropTile(512, 900, 2.6, 9.5, 1.6);

  // ---------- 雾 / 水模拟 ----------
  const core = createGlass(GMAX, GMAX, { aspect: 1 });
  core.init();
  let fieldTex = null;

  const shared = {
    uOut: { value: rtOut.texture }, uMid: { value: rtMid.texture }, uBlur: { value: rtS1.texture },
    uRes: { value: res }, uCam: { value: new THREE.Vector3() }, uGS: { value: new THREE.Vector2(1, 1) },
    uVeil: { value: new THREE.Color(0.11, 0.1, 0.095) }, uLamp: { value: new THREE.Vector3(-0.25, 0.55, 1).normalize() },
  };

  // 水珠透镜：偏移采样出倒转的小景象 + 上缘暗带 + 下缘亮月牙 + 电灯映点
  const LENS = `
    vec3 lensDrop(vec2 suv, vec2 n, float lensPx) {
      float rr = clamp(length(n), 0.0, 1.0);
      float bend = 0.55 + 1.6 * rr * rr;
      vec2 o = -n * lensPx * bend / uRes;
      vec3 c = mix(texture2D(uOut, suv + o).rgb, texture2D(uMid, suv + o).rgb, 0.45);
      c = c * 1.08 + uVeil * 0.12;
      float edge = smoothstep(0.7, 0.97, rr);
      c *= 1.0 - 0.8 * edge * smoothstep(-0.2, 0.7, n.y);
      float cres = smoothstep(0.5, 0.88, rr) * (1.0 - smoothstep(0.9, 1.0, rr)) * smoothstep(0.1, 0.85, -n.y);
      c += (texture2D(uBlur, suv).rgb * 1.6 + vec3(0.05, 0.04, 0.03)) * cres;
      c *= 1.0 - 0.35 * smoothstep(0.92, 1.0, rr);
      vec2 hp = n - vec2(-0.32, 0.42);
      c += vec3(1.0, 0.92, 0.8) * exp(-dot(hp, hp) * 140.0) * 1.6;
      return c;
    }`;

  const glassMat = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uField: { value: null }, uMicro: { value: microTex }, uBead: { value: beadTex },
      uMS: { value: new THREE.Vector2(1, 1) }, uBS: { value: new THREE.Vector2(1, 1) },
      uLensB: { value: 10 }, uBottom: { value: 0.01 }, uGlassPx: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D uField, uMicro, uBead;
      uniform vec2 uMS, uBS, uGlassPx;
      uniform float uLensB, uBottom;
      uniform vec2 uRes; uniform vec3 uCam, uVeil, uLamp; uniform vec2 uGS;
      uniform sampler2D uOut, uMid, uBlur;
      ${LENS}
      float born(vec4 m, float f, float bias, float spread) {
        float thr = m.a * spread + 0.03 + bias;
        float g = clamp((f - thr) / 0.1, 0.0, 1.0);
        float cover = m.b - (1.0 - g);
        float w = max(fwidth(m.b) * 1.2, 0.04);
        return smoothstep(0.0, w, cover) * step(0.004, m.b);
      }
      void main() {
        vec2 suv = gl_FragCoord.xy / uRes;
        vec2 fr = texture2D(uField, vUv).rg * 2.0;
        float f = fr.r, rw = fr.g;
        float fb = f < 1.0 ? pow(f, 1.7) : f;
        float haze = smoothstep(0.3, 0.55, f);
        vec4 m1 = texture2D(uMicro, vUv * uMS);
        vec4 m2 = texture2D(uMicro, vUv * uMS * 0.78 + vec2(0.37, 0.71));
        float a1 = born(m1, fb, 0.0, 0.9), a2 = born(m2, fb, 0.22, 0.75);
        a1 *= 0.35 + 0.65 * haze; a2 *= 0.35 + 0.65 * haze;
        vec4 m = a2 > a1 ? m2 : m1;
        float a = max(a1, a2);
        vec2 n = m.rg * 2.0 - 1.0;
        vec3 sharp = texture2D(uOut, suv).rgb;
        vec3 mid = texture2D(uMid, suv).rgb;
        vec3 blur = texture2D(uBlur, suv).rgb;
        vec3 gap = mix(sharp, mix(mid, blur, haze), haze);
        gap += uVeil * haze * 0.95;
        // 微小凝珠：白散 + 轻微透镜 + 灯光高光
        vec3 bl2 = texture2D(uBlur, suv + n * 0.012).rgb;
        vec3 dropC = bl2 * 1.12 + uVeil * (1.1 + 0.25 * (1.0 - m.b));
        vec3 N = normalize(vec3(n * 1.2, max(m.b, 0.05)));
        float sp = pow(max(dot(N, normalize(uLamp + vec3(0.0, 0.0, 1.0))), 0.0), 60.0);
        dropC += vec3(1.0, 0.9, 0.78) * sp * 0.18;
        dropC *= 1.0 - smoothstep(0.75, 1.0, length(n)) * 0.1;
        dropC = mix(dropC, lensDrop(suv, n, uLensB * 0.25), 0.35);
        vec3 col = mix(gap, dropC, a);
        float breath = clamp((f - 1.0) / 0.4, 0.0, 1.0);
        col = mix(col, blur * 1.1 + uVeil * 2.3, breath * 0.55);
        // 被推到一边的水：明显的小透镜
        vec4 mb = texture2D(uBead, vUv * uBS);
        float thrB = mb.a * 0.8 + 0.05;
        float gB = clamp((rw - thrB) / 0.22, 0.0, 1.0);
        float covB = mb.b - (1.0 - gB);
        float aB = smoothstep(0.0, max(fwidth(mb.b) * 1.5, 0.55), covB) * step(0.004, mb.b);
        vec2 nb = mb.rg * 2.0 - 1.0;
        col = mix(col, lensDrop(suv, nb, uLensB), aB);
        // 房间反光：越干净越明显
        vec3 v = normalize(vec3((vUv - 0.5) * uGS, 0.0) - uCam);
        float clear = 1.0 - max(a * 0.8, haze * 0.75);
        float frg = 0.04 + 0.96 * pow(1.0 - abs(v.z), 5.0);
        vec3 roomR = uVeil * 0.5 + vec3(1.0, 0.86, 0.66) * pow(max(dot(reflect(v, vec3(0.0, 0.0, 1.0)), uLamp), 0.0), 24.0) * 1.3;
        col += roomR * frg * (0.3 + 0.7 * clear);
        // 底部水线
        float by = vUv.y;
        if (by < uBottom) {
          float t = by / uBottom;
          vec3 w = texture2D(uOut, suv + vec2(0.0, (1.0 - t) * 18.0 / uRes.y)).rgb * 0.7 + uVeil * 0.6;
          w += vec3(1.0, 0.9, 0.78) * smoothstep(0.75, 1.0, t) * 0.6;
          col = mix(col, w, smoothstep(1.0, 0.85, t));
        }
        vec2 ep = min(vUv, 1.0 - vUv) * uGlassPx;
        col *= 0.82 + 0.18 * smoothstep(0.0, 14.0, min(ep.x, ep.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glassMat);
  scene.add(glass);

  // ---------- 大水珠（实例化小方块 + SDF 形状 + 透镜采样） ----------
  const MAXD = 170;
  const dropMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ...shared, uPxPerUnit: { value: 4 } },
    vertexShader: `
      attribute vec4 iD; // x, y（米）, r（米）, tail（r 的倍数）
      attribute float iS;
      varying vec2 vP; varying float vTail, vRpx, vSeed;
      uniform float uPxPerUnit;
      void main() {
        vec2 q = position.xy;
        float top = 1.25 + iD.w;
        vec2 lp = vec2(q.x * 1.25, q.y < 0.0 ? q.y * 1.25 : q.y * top);
        vP = lp; vTail = iD.w; vRpx = iD.z * uPxPerUnit; vSeed = iS;
        vec3 p = vec3(iD.xy + lp * iD.z, 0.004);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      varying vec2 vP; varying float vTail, vRpx, vSeed;
      uniform vec2 uRes; uniform vec3 uCam, uVeil, uLamp; uniform vec2 uGS;
      uniform sampler2D uOut, uMid, uBlur;
      ${LENS}
      float sdf(vec2 p) {
        vec2 q = vec2(p.x, p.y > 0.0 ? p.y * 1.1 : p.y * 0.95);
        float ang = atan(q.y, q.x);
        float c = length(q) - (1.0 + 0.05 * sin(ang * 3.0 + vSeed * 6.28) + 0.035 * sin(ang * 5.0 + vSeed * 17.0));
        if (vTail < 0.05) return c;
        float t = clamp(p.y / vTail, 0.0, 1.0);
        float rr = mix(0.62, 0.18, t);
        float tl = length(vec2(p.x, p.y - t * vTail)) - rr;
        float k = 0.35;
        float hh = clamp(0.5 + 0.5 * (tl - c) / k, 0.0, 1.0);
        return mix(tl, c, hh) - k * hh * (1.0 - hh);
      }
      void main() {
        float d = sdf(vP);
        float aa = 1.5 / max(vRpx, 1.0);
        float alpha = smoothstep(aa, -aa - 0.6, d);
        if (alpha <= 0.0) discard;
        float e = 0.02;
        vec2 gr = vec2(sdf(vP + vec2(e, 0.0)) - sdf(vP - vec2(e, 0.0)), sdf(vP + vec2(0.0, e)) - sdf(vP - vec2(0.0, e))) / (2.0 * e);
        vec2 n = normalize(gr + 1e-5) * clamp(1.0 + d, 0.0, 1.0);
        vec2 suv = gl_FragCoord.xy / uRes;
        float lensPx = max(vRpx, 3.0) * 2.2;
        vec3 c = lensDrop(suv, n, lensPx);
        gl_FragColor = vec4(c, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dropGeo = new THREE.InstancedBufferGeometry();
  {
    const plane = new THREE.PlaneGeometry(2, 2);
    dropGeo.index = plane.index;
    dropGeo.setAttribute('position', plane.getAttribute('position'));
  }
  const dropData = new Float32Array(MAXD * 4);
  const dropAttr = new THREE.InstancedBufferAttribute(dropData, 4);
  dropAttr.setUsage(THREE.DynamicDrawUsage);
  dropGeo.setAttribute('iD', dropAttr);
  const seedData = new Float32Array(MAXD);
  const seedAttr = new THREE.InstancedBufferAttribute(seedData, 1);
  seedAttr.setUsage(THREE.DynamicDrawUsage);
  dropGeo.setAttribute('iS', seedAttr);
  dropGeo.instanceCount = 0;
  const dropMesh = new THREE.Mesh(dropGeo, dropMat);
  dropMesh.frustumCulled = false;
  dropMesh.renderOrder = 2;
  scene.add(dropMesh);

  function updateDrops() {
    let n = 0;
    const cw = GW / core.nx;
    for (const d of core.drops) {
      dropData[n * 4] = (d.x / core.nx - 0.5) * GW;
      dropData[n * 4 + 1] = (d.y / core.ny - 0.5) * GH;
      dropData[n * 4 + 2] = dropRadius(d.m) * cw;
      dropData[n * 4 + 3] = d.tail;
      seedData[n] = d.seed;
      n++;
    }
    dropGeo.instanceCount = n;
    dropAttr.needsUpdate = true;
    seedAttr.needsUpdate = true;
    glassMat.uniforms.uBottom.value = clamp(0.004 + core.bottomWater * 0.00012, 0.004, 0.022) * (1.2 / GH);
  }

  // ---------- 布局 ----------
  const VIEW = { top: 0, bot: 0, w: 1, h: 1 };
  let quality = 1;
  const pixelRatio = () => Math.max(0.8, Math.min(devicePixelRatio || 1, 2) * quality);
  function resize() {
    const w = innerWidth, h = innerHeight, pr = pixelRatio();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    VIEW.w = w; VIEW.h = h;
    const top = 58, bot = h - 76;
    const availH = Math.max(120, bot - top), availW = Math.max(160, w - 16);
    VIEW.top = top; VIEW.bot = top + availH;
    GW = clamp((GH + 2 * FR) * availW / availH - 2 * FR, 0.55, 3.4);
    const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    ppw = Math.min(availH / (GH + 2 * FR), availW / (GW + 2 * FR));
    const D = h / (2 * tanH * ppw);
    camera.aspect = w / h;
    camera.position.set(0, ((top + availH / 2) - h / 2) / ppw, D);
    camera.lookAt(camera.position.x, camera.position.y, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    glass.scale.set(GW, GH, 1);
    glass.updateMatrixWorld(true);
    layoutRoom();
    shared.uCam.value.copy(camera.position);
    shared.uGS.value.set(GW, GH);
    // 格子：长边 GMAX
    const gx = GW >= GH ? GMAX : Math.round(GMAX * GW / GH);
    const gy = GW >= GH ? Math.round(GMAX * GH / GW) : GMAX;
    core.resize(gx, gy);
    if (!fieldTex) {
      fieldTex = new THREE.DataTexture(core.fieldBytes(), gx, gy, THREE.RGFormat, THREE.UnsignedByteType);
      fieldTex.magFilter = fieldTex.minFilter = THREE.LinearFilter;
      glassMat.uniforms.uField.value = fieldTex;
    } else {
      fieldTex.image.data = core.fieldBytes();
      fieldTex.image.width = gx;
      fieldTex.image.height = gy;
    }
    fieldTex.needsUpdate = true;
    // 珠纹样缩放（画面上同样的视觉大小）
    const gpx = GW * ppw, gpy = GH * ppw;
    const tileCss = coarse ? 300 : 360;
    glassMat.uniforms.uMS.value.set(gpx / tileCss, gpy / tileCss);
    glassMat.uniforms.uBS.value.set(gpx / (tileCss * 0.6), gpy / (tileCss * 0.6));
    glassMat.uniforms.uGlassPx.value.set(gpx, gpy);
    glassMat.uniforms.uLensB.value = 9 * pr;
    dropMat.uniforms.uPxPerUnit.value = ppw * pr;
    res.set(Math.round(w * pr), Math.round(h * pr));
    const os = 0.62;
    rtOut.setSize(Math.max(4, Math.round(res.x * os)), Math.max(4, Math.round(res.y * os)));
    rtMid.setSize(Math.max(4, Math.round(res.x / 4)), Math.max(4, Math.round(res.y / 4)));
    rtS1.setSize(Math.max(4, Math.round(res.x / 10)), Math.max(4, Math.round(res.y / 10)));
    rtS2.setSize(rtS1.width, rtS1.height);
    snowFall.uniforms.uScale.value = rtOut.height / (2 * tanH);
  }
  addEventListener('resize', resize);
  resize();

  // ---------- 音效 ----------
  // 持续声链（Web Audio 正常时）：擦的沙沙、吱嘎（stick-slip）、呵气、窗外的风
  let noiseBuf = null;
  let chains = null;
  function buildChains(ctx) {
    if (chains) return;
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    chains = { master };
    if (!noiseBuf) {
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const loopNoise = () => { const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.start(0, Math.random() * 2); return s; };
    // 擦：指腹蹭过湿玻璃的闷响
    const rl = ctx.createBiquadFilter(); rl.type = 'lowpass'; rl.frequency.value = 650; rl.Q.value = 0.5;
    const rh = ctx.createBiquadFilter(); rh.type = 'highpass'; rh.frequency.value = 110;
    chains.wipeG = ctx.createGain(); chains.wipeG.gain.value = 0;
    loopNoise().connect(rl); rl.connect(rh); rh.connect(chains.wipeG); chains.wipeG.connect(master);
    // 吱嘎：锯齿波过几组共振（指头挂住又滑脱）
    chains.squeakO = ctx.createOscillator();
    chains.squeakO.type = 'sawtooth';
    chains.squeakO.frequency.value = 1200;
    chains.squeakG = ctx.createGain(); chains.squeakG.gain.value = 0;
    for (const [f, q, g] of [[2100, 7, 1], [3500, 9, 0.75], [5100, 10, 0.4], [7200, 10, 0.15]]) {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const gg = ctx.createGain(); gg.gain.value = g;
      chains.squeakO.connect(bp); bp.connect(gg); gg.connect(chains.squeakG);
    }
    chains.squeakG.connect(master);
    chains.squeakO.start();
    // 呵气「哈——」：噪声过「啊」的共振
    chains.breathG = ctx.createGain(); chains.breathG.gain.value = 0;
    const bsrc = loopNoise();
    for (const [f, q, g] of [[750, 5, 1], [1200, 6, 0.6], [2600, 8, 0.25]]) {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q;
      const gg = ctx.createGain(); gg.gain.value = g;
      bsrc.connect(bp); bp.connect(gg); gg.connect(chains.breathG);
    }
    const bh = ctx.createBiquadFilter(); bh.type = 'highpass'; bh.frequency.value = 2500;
    const bhg = ctx.createGain(); bhg.gain.value = 0.25;
    bsrc.connect(bh); bh.connect(bhg); bhg.connect(chains.breathG);
    chains.breathG.connect(master);
    // 窗外的风（很低的底噪）
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 260; wf.Q.value = 0.4;
    chains.windG = ctx.createGain(); chains.windG.gain.value = 0;
    loopNoise().connect(wf); wf.connect(chains.windG); chains.windG.connect(master);
    chains.windG.gain.setTargetAtTime(0.09, ctx.currentTime, 1.5);
  }
  // 一次性音效（html5 兜底模式也走这些）
  audio.registerSounds({
    shutter(ctx, dest) {
      const t = ctx.currentTime;
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      for (const [tt, f] of [[0, 2600], [0.07, 1900]]) {
        const n = ctx.createBufferSource(); n.buffer = noiseBuf;
        const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 1.5;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.35, t + tt);
        g.gain.exponentialRampToValueAtTime(0.001, t + tt + 0.05);
        n.connect(bp); bp.connect(g); g.connect(dest);
        n.start(t + tt, Math.random()); n.stop(t + tt + 0.06);
      }
    },
    wipeHit(ctx, dest, { s = 1 } = {}) {
      const t = ctx.currentTime;
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      const src = ctx.createBufferSource(); src.buffer = noiseBuf;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 520;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.06 * s, t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
      src.connect(lp); lp.connect(g); g.connect(dest);
      src.start(t, Math.random()); src.stop(t + 0.32);
    },
  });

  // ---------- 输入 ----------
  const ptrs = new Map();
  let firstTouch = true, breathR = 0;
  let fogUnder = 1, wipeSpeed = 0, breathing = false, resetting = false;
  function toGlass(cx, cy) {
    const r = canvas.getBoundingClientRect();
    const nx = ((cx - r.left) / r.width) * 2 - 1, ny = -(((cy - r.top) / r.height) * 2 - 1);
    const tanH = Math.tan(THREE.MathUtils.degToRad(FOV / 2)), D = camera.position.z;
    const wx = camera.position.x + nx * D * tanH * camera.aspect;
    const wy = camera.position.y + ny * D * tanH;
    return { x: (wx / GW + 0.5) * core.nx, y: (wy / GH + 0.5) * core.ny };
  }
  const cellPx = () => GW * ppw / core.nx;
  const SIZES = [0.55, 1, 1.8];
  const store = { get: (k, d) => { try { const v = localStorage.getItem('kumori-glass:' + k); return v === null ? d : JSON.parse(v); } catch { return d; } }, set: (k, v) => { try { localStorage.setItem('kumori-glass:' + k, JSON.stringify(v)); } catch { } } };
  let sizeI = clamp(store.get('size', 1) | 0, 0, 2);
  function showSize() {
    const d = [8, 14, 22][sizeI];
    const i = sizeBtn.firstElementChild;
    i.style.width = i.style.height = d + 'px';
  }
  sizeBtn.addEventListener('click', () => {
    sizeI = (sizeI + 1) % 3;
    store.set('size', sizeI);
    showSize();
  });
  showSize();
  function brushCells(e) {
    let px = e.pointerType === 'mouse' ? 13 : 15;
    if (e.pointerType === 'touch' && e.width > 4) px = clamp(e.width * 0.55, 11, 22);
    return px * SIZES[sizeI] / cellPx();
  }
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio.ensure();
    if (audio.ctx) buildChains(audio.ctx);
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 合成事件 */ }
    const g = toGlass(e.clientX, e.clientY);
    ptrs.set(e.pointerId, { x: g.x, y: g.y, lx: g.x, ly: g.y, sx: e.clientX, sy: e.clientY, t0: performance.now(), mode: 'pend', speed: 0, rc: brushCells(e), q: [] });
    if (firstTouch) { firstTouch = false; hintEl.classList.add('off'); }
  }, { passive: false });
  canvas.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const g = toGlass(e.clientX, e.clientY);
    if (p.mode === 'pend' && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) > 5) {
      p.mode = 'wipe';
      p.q.push([p.x, p.y]);
    }
    p.x = g.x; p.y = g.y;
    if (p.mode === 'wipe') p.q.push([g.x, g.y]);
    if (p.mode === 'pend' || p.mode === 'breath') { p.lx = g.x; p.ly = g.y; }
  });
  function endPtr(e) {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    if (p.mode === 'pend') core.wipe(p.x, p.y, p.rc * 0.85, 0, 0, 0.97); // 轻触的指尖印
    ptrs.delete(e.pointerId);
  }
  canvas.addEventListener('pointerup', endPtr);
  canvas.addEventListener('pointercancel', endPtr);
  addEventListener('blur', () => ptrs.clear());

  let sqOn = false, sqBase = 560, sqS0 = 0;
  let wipeHitAt = 0;
  function handleInput(dt) {
    const now = performance.now();
    wipeSpeed = 0; breathing = false;
    for (const p of ptrs.values()) {
      if (p.mode === 'pend' && now - p.t0 > 600) { p.mode = 'breath'; breathR = p.rc * 1.2; p.bx = p.x; p.by = p.y; }
      if (p.mode === 'breath' && Math.hypot(p.x - p.bx, p.y - p.by) * cellPx() > 14) {
        p.mode = 'wipe'; p.lx = p.x; p.ly = p.y; p.q.length = 0;
      }
      if (p.mode === 'breath') {
        breathing = true;
        breathR = Math.min(breathR + dt * 28 / cellPx() * 3.2, 95 / cellPx());
        core.breath(p.x, p.y, breathR, dt);
        continue;
      }
      if (p.mode !== 'wipe' || p.q.length === 0) continue;
      let dist = 0;
      { const [qx, qy] = p.q[p.q.length - 1]; const k = clamp(Math.floor(qy), 0, core.ny - 1) * core.nx + clamp(Math.floor(qx), 0, core.nx - 1); p.fog = null; }
      for (const [qx, qy] of p.q) {
        const dx = qx - p.lx, dy = qy - p.ly, l = Math.hypot(dx, dy);
        const steps = Math.max(1, Math.ceil(l / (p.rc * 0.28)));
        const mx = l > 1e-3 ? dx / l : 0, my = l > 1e-3 ? dy / l : 0;
        for (let s = 1; s <= steps; s++) core.wipe(p.lx + dx * s / steps, p.ly + dy * s / steps, p.rc, mx, my);
        p.lx = qx; p.ly = qy; dist += l;
      }
      p.q.length = 0;
      p.speed += (dist * cellPx() / Math.max(dt, 1e-3) - p.speed) * 0.35;
      if (p.speed >= wipeSpeed) { wipeSpeed = p.speed; }
    }
    for (const p of ptrs.values()) if (p.mode === 'wipe' && p.q.length === 0) { p.speed *= 0.85; wipeSpeed = Math.max(wipeSpeed, p.speed); }

    // 声音：Web Audio 链 or html5 兜底单次音
    const mode = audio.__debug ? audio.__debug.mode : 'webaudio';
    if (chains && mode === 'webaudio' && audio.ctx) {
      const ctx = audio.ctx, t = ctx.currentTime;
      const on = head.isSoundOn() ? 1 : 0;
      chains.master.gain.setTargetAtTime(on, t, 0.05);
      const s = clamp(wipeSpeed / 700, 0, 1);
      chains.wipeG.gain.setTargetAtTime(Math.sqrt(s) * 0.07, t, 0.04);
      const clean = 1 - clamp(fogUnder / 0.4, 0, 1), moving = s > 0.05;
      if (!moving) sqOn = false;
      else if (!sqOn && Math.random() < 0.015 + 0.09 * clean) { sqOn = true; sqBase = rand(950, 1500); sqS0 = s; }
      else if (sqOn && Math.random() < 0.06 - 0.03 * clean) sqOn = false;
      if (sqOn) {
        const f = sqBase * (1 + 0.35 * (s - sqS0)) * (1 + (Math.random() - 0.5) * 0.04);
        chains.squeakO.frequency.setTargetAtTime(clamp(f, 700, 2600), t, 0.015);
        const chatter = Math.random() < 0.8 ? 1 : 0.3;
        chains.squeakG.gain.setTargetAtTime((0.1 + 0.12 * s) * chatter, t, 0.008);
      } else chains.squeakG.gain.setTargetAtTime(0, t, 0.012);
      chains.breathG.gain.setTargetAtTime(resetting ? 0.6 : breathing ? 0.42 : 0, t, (breathing || resetting) ? 0.12 : 0.18);
    } else if (mode === 'html5' && wipeSpeed > 120 && now - wipeHitAt > 260) {
      wipeHitAt = now;
      audio.play('wipeHit', { s: clamp(wipeSpeed / 700, 0.3, 1) });
    }
  }

  resetBtn.addEventListener('click', () => {
    audio.ensure();
    if (audio.ctx) buildChains(audio.ctx);
    core.startReset();
    resetting = true;
    if (firstTouch) { firstTouch = false; hintEl.classList.remove('off'); hintEl.classList.add('off'); }
  });

  // ---------- 照片（本地保存） ----------
  function savePhoto() {
    renderer.setRenderTarget(null);
    renderOutside();
    renderer.render(scene, camera);
    const s = Math.min(canvas.width, canvas.height);
    const out = document.createElement('canvas');
    out.width = out.height = 512;
    const g = out.getContext('2d');
    g.drawImage(canvas, (canvas.width - s) / 2, (canvas.height - s) / 2, s, s, 0, 0, 512, 512);
    g.fillStyle = 'rgba(20,22,30,.5)';
    g.fillRect(0, 452, 512, 60);
    g.fillStyle = '#fff';
    g.font = 'bold 26px -apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
    g.textAlign = 'center';
    g.fillText('🪟 ' + i18n.t('title'), 256, 490);
    out.toBlob(blob => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'foggy-window.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    }, 'image/png');
    audio.play('shutter');
  }
  photoBtn.addEventListener('click', () => { audio.ensure(); savePhoto(); });

  // ---------- 语言 ----------
  function applyLang() {
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    resetBtn.textContent = i18n.t('reset');
    photoBtn.textContent = i18n.t('photo');
    sizeBtn.setAttribute('aria-label', i18n.t('size'));
  }
  document.addEventListener('langchange', applyLang);
  applyLang();

  // ---------- 主循环 ----------
  const STEP = 1 / 60;
  let acc = 0, last = performance.now(), frames = 0, qT = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (document.hidden) return;
    handleInput(dt);
    acc += dt;
    let n = 0;
    while (acc >= STEP && n < 4) { core.stepDrops(STEP); acc -= STEP; n++; }
    if (n === 4) acc = 0;
    core.refog(dt);
    if (resetting && !core.stepReset(dt)) resetting = false;
    fieldTex.image.data = core.fieldBytes();
    fieldTex.needsUpdate = true;
    updateDrops();
    snowFall.uniforms.uTime.value = now / 1000;
    renderOutside();
    renderer.render(scene, camera);
    // 慢设备自动降分辨率
    frames++; qT += dt;
    if (qT > 2.5) {
      const fps = frames / qT;
      frames = 0; qT = 0;
      if (fps < 40 && quality > 0.55) { quality = Math.max(0.55, quality - 0.15); resize(); }
    }
  }
  resize();
  renderOutside();
  renderer.render(scene, camera);
  window.__bootMs = Math.round(performance.now() - t0);
  requestAnimationFrame(t => { last = t; frame(t); });
}
