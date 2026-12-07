// games/cat-knead/main.js — 猫爪揉面团、烘烤流程（渲染与交互层）
// 形变是纯数据计算（顶点高度场），方便以后移植。
import * as THREE from '../../vendor/three/build/three.module.js';
import { initI18n, renderHeader, makeAudio, preventLongPressDefaults } from '../../common.js';

const DOUGH_R = 1.15;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4e8d8);

  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(0, 3.55, 4.1);
  camera.lookAt(0, 0.78, 0.3);

  scene.add(new THREE.HemisphereLight(0xfff4e2, 0xb08a62, 1.1));
  const key = new THREE.DirectionalLight(0xfff1da, 1.65);
  key.position.set(4, 8, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdfeaff, 0.5);
  rim.position.set(-5, 6, -4);
  scene.add(rim);

  // ---------- 桌子 ----------
  function makeWoodTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    g.fillStyle = '#c79a6b';
    g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 24; i++) {
      const r = 30 + i * 19;
      g.beginPath();
      g.strokeStyle = `rgba(${130 + i * 2},${88 + i},${52 + i * 0.4},0.14)`;
      g.lineWidth = 2 + (i % 3);
      g.ellipse(130, 100, r, r * 0.58, -0.3, 0, Math.PI * 2);
      g.stroke();
    }
    for (let i = 0; i < 700; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      g.strokeStyle = `rgba(110,70,40,${0.04 + Math.random() * 0.09})`;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 10 + Math.random() * 34, y + (Math.random() - 0.5) * 3);
      g.stroke();
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const table = new THREE.Mesh(
    new THREE.PlaneGeometry(60, 60),
    new THREE.MeshStandardMaterial({ map: makeWoodTexture(), roughness: 0.9 })
  );
  table.rotation.x = -Math.PI / 2;
  scene.add(table);

  // ---------- 面团 ----------
  const doughGeo = new THREE.SphereGeometry(DOUGH_R, 56, 40);
  doughGeo.scale(1, 0.62, 1);
  doughGeo.computeVertexNormals();

  const posAttr = doughGeo.attributes.position;
  const vCount = posAttr.count;
  const basePos = new Float32Array(posAttr.array);
  const baseNrm = new Float32Array(doughGeo.attributes.normal.array);

  const colorAttr = new THREE.BufferAttribute(new Float32Array(vCount * 3), 3);
  const FLOUR = new THREE.Color(0xfff5e2);
  const WET = new THREE.Color(0xdcb98d);
  const baseCol = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    const by = basePos[i * 3 + 1];
    const v = (0.9 + Math.random() * 0.1) * (0.76 + 0.24 * clamp((by + 0.6) / 1.2, 0, 1));
    baseCol[i * 3] = FLOUR.r * v;
    baseCol[i * 3 + 1] = FLOUR.g * v;
    baseCol[i * 3 + 2] = FLOUR.b * v;
    colorAttr.array[i * 3] = baseCol[i * 3];
    colorAttr.array[i * 3 + 1] = baseCol[i * 3 + 1];
    colorAttr.array[i * 3 + 2] = baseCol[i * 3 + 2];
  }
  doughGeo.setAttribute('color', colorAttr);

  const dough = new THREE.Mesh(
    doughGeo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 })
  );
  dough.position.y = 0.74;
  scene.add(dough);

  // 爪印（面团局部坐标）
  const dents = [];

  function applyDeform() {
    const p = posAttr.array;
    const c = colorAttr.array;
    for (let i = 0; i < vCount; i++) {
      const bx = basePos[i * 3];
      const by = basePos[i * 3 + 1];
      const bz = basePos[i * 3 + 2];
      let d = 0;
      for (const dent of dents) {
        const dx = bx - dent.x;
        const dz = bz - dent.z;
        d += dent.depth * dent.strength * Math.exp(-(dx * dx + dz * dz) / (dent.r * dent.r));
      }
      d *= clamp((by + 0.5) / 0.8, 0, 1); // 底部少受影响
      p[i * 3] = bx - baseNrm[i * 3] * d;
      p[i * 3 + 1] = by - baseNrm[i * 3 + 1] * d;
      p[i * 3 + 2] = bz - baseNrm[i * 3 + 2] * d;

      const k = clamp(d * 3.1, 0, 1);
      c[i * 3] = baseCol[i * 3] * (1 - k) + WET.r * k;
      c[i * 3 + 1] = baseCol[i * 3 + 1] * (1 - k) + WET.g * k;
      c[i * 3 + 2] = baseCol[i * 3 + 2] * (1 - k) + WET.b * k;
    }
    posAttr.needsUpdate = true;
    colorAttr.needsUpdate = true;
    doughGeo.computeVertexNormals();
    doughGeo.computeBoundingSphere();
  }
  applyDeform();

  // ---------- 猫爪 ----------
  function makeStripeTexture() {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const g = c.getContext('2d');
    g.fillStyle = '#f3e2cb';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#b3825a';
    for (let i = 0; i < 6; i++) {
      g.globalAlpha = 0.75;
      g.fillRect(0, i * 22 + 6, 128, 7 + (i % 2) * 2);
    }
    g.globalAlpha = 1;
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 1);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }
  const stripeTex = makeStripeTexture();
  const furMat = new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.96 });
  const padMat = new THREE.MeshStandardMaterial({ color: 0xf6e7d2, roughness: 0.95 });
  const sockMat = new THREE.MeshStandardMaterial({ color: 0xfdfaf3, roughness: 0.95 });

  function makePaw() {
    const g = new THREE.Group();
    // 前臂从画面下方（+Z）伸向面团（-Z）
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.5, 6, 16), furMat);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, 0.06, 0.52);
    g.add(arm);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.255, 0.18, 14), sockMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.set(0, 0.04, 0.24);
    g.add(cuff);

    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12), padMat);
    pad.scale.set(1.25, 0.55, 1.15);
    pad.position.set(0, 0, -0.16);
    g.add(pad);

    for (let i = 0; i < 4; i++) {
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.095, 10, 8), padMat);
      toe.scale.set(1, 0.75, 1.3);
      toe.position.set((i - 1.5) * 0.145, -0.01, -0.4);
      g.add(toe);
    }

    // 毛边层壳
    const shell = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 16, 12),
      new THREE.MeshStandardMaterial({ color: 0xf6e7d2, transparent: true, opacity: 0.22, roughness: 1 })
    );
    shell.scale.set(1.18, 0.62, 1.1);
    shell.position.set(0, 0, -0.16);
    g.add(shell);
    return g;
  }

  const pawL = makePaw();
  pawL.position.set(-0.78, 1.24, 1.1);
  pawL.rotation.set(0.12, 0.16, -0.06);
  scene.add(pawL);
  const pawR = makePaw();
  pawR.position.set(0.78, 1.24, 1.1);
  pawR.rotation.set(0.12, -0.16, 0.06);
  scene.add(pawR);

  const PAW_BASE_Y = [1.24, 1.24];
  const pawDown = [0, 0];

  // ---------- 面粉 / 热气粒子 ----------
  const P_N = 90;
  const pPos = new Float32Array(P_N * 3);
  const pVel = new Float32Array(P_N * 3);
  const pLife = new Float32Array(P_N);
  for (let i = 0; i < P_N; i++) pPos[i * 3 + 1] = -50;
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const pMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 0.035, transparent: true, opacity: 0.85, depthWrite: false,
  });
  const particles = new THREE.Points(pGeo, pMat);
  scene.add(particles);

  function spawnParticle(x, y, z, spread, up) {
    let idx = -1;
    for (let i = 0; i < P_N; i++) if (pLife[i] <= 0) { idx = i; break; }
    if (idx < 0) idx = Math.floor(Math.random() * P_N);
    pLife[idx] = 1 + Math.random() * 0.6;
    pPos[idx * 3] = x + (Math.random() - 0.5) * spread;
    pPos[idx * 3 + 1] = y + (Math.random() - 0.5) * spread * 0.4;
    pPos[idx * 3 + 2] = z + (Math.random() - 0.5) * spread;
    pVel[idx * 3] = (Math.random() - 0.5) * 0.35;
    pVel[idx * 3 + 1] = up + Math.random() * 0.35;
    pVel[idx * 3 + 2] = (Math.random() - 0.5) * 0.35;
  }

  // ---------- 烤箱光 / 面包 ----------
  const ovenLight = new THREE.PointLight(0xff9a3c, 0, 9, 2);
  ovenLight.position.set(0, 1.3, -2.4);
  scene.add(ovenLight);
  const ovenGlow = new THREE.Mesh(
    new THREE.CircleGeometry(1.1, 32),
    new THREE.MeshBasicMaterial({ color: 0xffb35a, transparent: true, opacity: 0 })
  );
  ovenGlow.position.set(0, 1.3, -2.5);
  scene.add(ovenGlow);

  const bread = new THREE.Group();
  {
    const bunMat = new THREE.MeshStandardMaterial({ color: 0xc1813c, roughness: 0.72 });
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.85, 32, 24), bunMat);
    bun.scale.set(1.15, 0.6, 1);
    bread.add(bun);
    const topMat = new THREE.MeshStandardMaterial({ color: 0xdcae6c, roughness: 0.8 });
    const top = new THREE.Mesh(new THREE.SphereGeometry(0.7, 24, 18), topMat);
    top.scale.set(1.05, 0.35, 0.92);
    top.position.y = 0.26;
    bread.add(top);
    const scoreMat = new THREE.MeshStandardMaterial({ color: 0x9c6229, roughness: 0.9 });
    for (let i = -1; i <= 1; i++) {
      const score = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.03, 0.7), scoreMat);
      score.position.set(i * 0.26, 0.46, 0);
      score.rotation.y = 0.4;
      bread.add(score);
    }
  }
  bread.position.set(0, 0.5, 0);
  bread.visible = false;
  scene.add(bread);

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
    knead(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(105, t);
      osc.frequency.exponentialRampToValueAtTime(68, t + 0.18);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.21);

      const src = getNoise(ctx);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.05, t + 0.04);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      src.connect(lp).connect(g2).connect(dest);
      src.start(t);
      src.stop(t + 0.15);
    },

    release(ctx, dest) {
      const t = ctx.currentTime;
      const src = getNoise(ctx);
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 900;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.05, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      src.connect(hp).connect(g).connect(dest);
      src.start(t);
      src.stop(t + 0.06);
    },

    hum(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 55;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 240;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.07, t + 0.3);
      g.gain.setValueAtTime(0.07, t + 2.1);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
      osc.connect(lp).connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 2.55);
    },

    ding(ctx, dest) {
      const t = ctx.currentTime;
      for (const [f, v] of [[880, 0.12], [1320, 0.06], [1760, 0.03]]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(v, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        osc.connect(g).connect(dest);
        osc.start(t);
        osc.stop(t + 1.15);
      }
    },

    poke(ctx, dest) {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(150, t);
      osc.frequency.exponentialRampToValueAtTime(80, t + 0.13);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.13, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.16);
    },
  });

  // ---------- 状态 ----------
  let phase = 'dough'; // dough | baking | baked
  let dragging = false;
  let kneadTimer = 0;
  let kneadSide = 1;
  let lastInput = performance.now();
  let lastAuto = 0;
  let bakeT = 0;
  let breadT = 0;
  let breadPoke = 0;
  let deformClock = 0;
  let dirty = true;

  function applyLang() {
    document.title = i18n.t('title');
    hintEl.textContent = i18n.t('hint');
    bakeBtn.textContent = i18n.t('bake');
    shareBtn.textContent = i18n.t('share');
    if (toastEl.classList.contains('on')) toastEl.textContent = i18n.t('baked');
    dirty = true;
  }

  applyLang();

  function knead() {
    kneadSide = -kneadSide;
    const side = kneadSide;
    pawDown[side] = 1;
    const x = side * 0.45;
    const z = 0.42;
    dents.push({ x, z, depth: 0.26, r: 0.42, age: 0, strength: 1 });
    if (dents.length > 70) dents.shift();
    applyDeform();
    for (let k = 0; k < 4; k++) spawnParticle(x, 1.25, z, 0.4, 0.45);
    audio.play('knead');
    kneadTimer = 0.22;
    dirty = true;
  }

  // ---------- 输入 ----------
  canvas.addEventListener('pointerdown', e => {
    e.preventDefault();
    audio.ensure();
    lastInput = performance.now();
    if (phase === 'dough') {
      dragging = true;
      kneadTimer = 0;
      hintEl.classList.add('off');
      knead();
    } else if (phase === 'baked') {
      breadPoke = 1;
      audio.play('poke');
      dirty = true;
    }
  }, { passive: false });

  const stopDrag = () => {
    if (dragging) {
      dragging = false;
      audio.play('release');
      lastInput = performance.now();
    }
  };
  window.addEventListener('pointerup', stopDrag);
  window.addEventListener('pointercancel', stopDrag);
  window.addEventListener('blur', stopDrag);

  // ---------- 烘烤 ----------
  function startBake() {
    if (phase !== 'dough') return;
    phase = 'baking';
    bakeT = 0;
    dragging = false;
    bakeBtn.disabled = true;
    hintEl.classList.add('off');
    audio.play('hum');
    lastInput = performance.now();
    dirty = true;
  }
  bakeBtn.addEventListener('click', () => {
    audio.ensure();
    startBake();
  });

  function finishBake() {
    phase = 'baked';
    dough.visible = false;
    bread.visible = true;
    breadT = 0;
    toastEl.textContent = i18n.t('baked');
    toastEl.classList.add('on');
    bakeBtn.hidden = true;
    shareBtn.hidden = false;
    audio.play('ding');
    for (let k = 0; k < 18; k++) spawnParticle(0, 0.7, 0, 1.2, 0.6);
    dirty = true;
  }

  // ---------- 分享：截取面包方块图 ----------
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
    const now = performance.now();
    let animating = false;
    const idle = (now - lastInput) / 1000;

    // 爪按下/回弹
    for (let i = 0; i < 2; i++) {
      if (pawDown[i] > 0) {
        pawDown[i] = Math.max(0, pawDown[i] - dt * 6);
        animating = true;
      }
      const g = i === 0 ? pawL : pawR;
      g.position.y = PAW_BASE_Y[i] - pawDown[i] * 0.17;
      g.position.z = 1.1 - pawDown[i] * 0.1;
    }

    if (phase === 'dough') {
      if (dragging) {
        kneadTimer -= dt;
        if (kneadTimer <= 0) {
          kneadTimer = 0.22;
          knead();
        }
        animating = true;
      } else if (idle > 4 && idle < 10 && now - lastAuto > 900) {
        lastAuto = now;
        knead();
      }
    }

    // 凹痕回弹
    let dentSettling = false;
    for (const d of dents) {
      if (d.age < 2.5) {
        d.age += dt;
        d.strength = 0.45 + 0.55 * Math.exp(-d.age / 4);
        dentSettling = true;
      }
    }
    if (dentSettling) {
      deformClock += dt;
      if (deformClock > 0.08) {
        deformClock = 0;
        applyDeform();
      }
      animating = true;
    }

    // 粒子
    let particlesAlive = false;
    for (let i = 0; i < P_N; i++) {
      if (pLife[i] > 0) {
        pLife[i] -= dt;
        pPos[i * 3] += pVel[i * 3] * dt;
        pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt;
        pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
        pVel[i * 3 + 1] -= 0.5 * dt;
        if (pLife[i] <= 0) pPos[i * 3 + 1] = -50;
        particlesAlive = true;
      }
    }
    if (particlesAlive) {
      pGeo.attributes.position.needsUpdate = true;
      animating = true;
    }

    // 烘烤流程
    if (phase === 'baking') {
      bakeT += dt;
      const k = clamp(bakeT / 0.7, 0, 1);
      dough.scale.setScalar(1 - k);
      ovenLight.intensity = clamp(bakeT * 0.7, 0, 1.3);
      ovenGlow.material.opacity = clamp(bakeT * 0.25, 0, 0.35);
      ovenGlow.scale.setScalar(0.75);
      if (bakeT >= 2.5) finishBake();
      animating = true;
    } else if (phase === 'baked') {
      breadT += dt;
      // 弹出 + 两下弹跳
      const t = Math.min(breadT / 1.3, 1);
      const hop = Math.abs(Math.sin(t * Math.PI * 2.5)) * Math.exp(-t * 3) * 0.55;
      bread.position.y = 0.42 + hop;
      bread.rotation.z = Math.sin(t * Math.PI * 4) * 0.06 * (1 - t);
      if (breadPoke > 0) {
        breadPoke = Math.max(0, breadPoke - dt * 5);
        bread.scale.set(1 + breadPoke * 0.12, 1 - breadPoke * 0.22, 1 + breadPoke * 0.12);
        animating = true;
      } else {
        bread.scale.set(1, 1, 1);
      }
      if (breadT < 4) {
        if (Math.random() < 0.3) spawnParticle(0, 1.0, 0, 0.9, 0.5);
        animating = true;
      }
    }

    if (animating || dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
