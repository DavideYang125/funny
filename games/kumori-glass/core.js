// games/kumori-glass/core.js — 起雾玻璃核心（纯逻辑，零依赖，Node 可测）
// 两张格子场：
//   F — 雾的浓度（0..1.4+，1 = 正常起雾，>1 = 呵过气的浓雾），会按 RATE 慢慢长回来
//   R — 被手指推到一边的水（擦雾时把水挤到擦痕边缘）
// 大水滴：吸收周围的雾与水长大 → 够重就滑落（留水痕）→ 底部汇进窗轨；
//   滑过的水痕又被重新起雾的雾气吃回去，偶尔再凝成水珠 —— 窗玻璃的呼吸循环。

const FW = 0.06;            // 一格雾折合多少水（R 的单位）
const M_SLIDE = 5.5;        // 超过这个质量就开始滑
const M_STOP = 2.3;         // 低于这个质量停下
const M_MAX = 11;            // 单颗水珠的质量上限
const VMAX = 62;             // 下滑最大速度（格/秒）
const LOSS = 0.08;           // 每滑 1 格掉在痕迹里的水量
const MAXD = 170;            // 大水滴数量上限

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const dropRadius = m => 0.95 * Math.sqrt(m);

export function createGlass(nx, ny, opts = {}) {
  const rng = opts.rng || Math.random;
  const aspect = opts.aspect || 0.9;      // 窗宽 / 窗高（RATE 用，按物理窗比例）
  let F = new Float32Array(nx * ny);
  let R = new Float32Array(nx * ny);
  let RATE = new Float32Array(nx * ny);
  let bytes = new Uint8Array(nx * ny * 2); // GPU 上传用（RG：雾、水）
  const drops = []; // { x, y, m, v, mov, wx, acc, tail, age, wait, seed }
  let bottomWater = 30;                    // 窗底轨里积的水
  let wipedTotal = 0;
  let resetT = null;                       // 重新起雾的呵气波（秒，null=不在进行）
  let simSteps = 0;

  // 每格重新起雾的速度：窗框附近更冷（快），上缘稍快，带点噪声的分布
  {
    const ph = [rng() * 9, rng() * 9, rng() * 9, rng() * 9];
    const cellM = (aspect * 1.2) / nx;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = i * cellM, y = j * cellM;
      const e = Math.min(i, nx - 1 - i, j, ny - 1 - j) * cellM;
      const n = Math.sin(x * 9 + ph[0]) * Math.sin(y * 7 + ph[1]) * 0.5
        + Math.sin(x * 23 + y * 5 + ph[2]) * 0.3
        + Math.sin(y * 31 - x * 11 + ph[3]) * 0.2;
      RATE[j * nx + i] = (1 / 55) * (0.75 + 0.3 * n)
        * (1 + 2.2 * Math.exp(-e / 0.05))
        * (1 + 0.5 * (1 - j / ny));
    }
  }

  // —— 场的读写（测试与渲染用） ——
  const fog = (i, j) => F[j * nx + i];
  const water = (i, j) => R[j * nx + i];

  // 双线性往 4 个格里加水
  function splat(x, y, m) {
    const fx = x - 0.5, fy = y - 0.5, i = Math.floor(fx), j = Math.floor(fy);
    const u = fx - i, v = fy - j;
    const add = (ii, jj, w) => {
      if (ii >= 0 && jj >= 0 && ii < nx && jj < ny) R[jj * nx + ii] += m * w;
    };
    add(i, j, (1 - u) * (1 - v)); add(i + 1, j, u * (1 - v));
    add(i, j + 1, (1 - u) * v); add(i + 1, j + 1, u * v);
  }

  // 手指擦：圈内去掉雾和水，把水甩到边缘（沿移动方向 + 径向外）
  function wipe(cx, cy, rc, mdx = 0, mdy = 0, strength = 0.99) {
    const i0 = Math.max(0, Math.floor(cx - rc)), i1 = Math.min(nx - 1, Math.ceil(cx + rc));
    const j0 = Math.max(0, Math.floor(cy - rc)), j1 = Math.min(ny - 1, Math.ceil(cy + rc));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = i + 0.5 - cx, dy = j + 0.5 - cy, d = Math.sqrt(dx * dx + dy * dy) / rc;
      if (d > 1) continue;
      const w = d < 0.86 ? strength : strength * (1 - (d - 0.86) / 0.14);
      const k = j * nx + i;
      const df = F[k] * w, dr = R[k] * w;
      F[k] -= df; R[k] -= dr;
      const m = df * FW + dr;
      if (m < 1e-4) continue;
      wipedTotal += df;
      let ux = dx / rc + mdx * 0.3, uy = dy / rc + mdy * 0.3;
      const l = Math.hypot(ux, uy) || 1;
      ux /= l; uy /= l;
      const rr = rc * (1.02 + rng() * 0.2);
      splat(cx + ux * rr, cy + uy * rr, m);
    }
  }

  // 呵气：按住不动，那个位置起浓雾
  function breath(cx, cy, rc, dt) {
    const i0 = Math.max(0, Math.floor(cx - rc)), i1 = Math.min(nx - 1, Math.ceil(cx + rc));
    const j0 = Math.max(0, Math.floor(cy - rc)), j1 = Math.min(ny - 1, Math.ceil(cy + rc));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = i + 0.5 - cx, dy = j + 0.5 - cy, d = Math.sqrt(dx * dx + dy * dy) / rc;
      if (d > 1) continue;
      const k = j * nx + i, fall = (1 - d * d) * (0.8 + 0.4 * rng());
      if (F[k] < 1.4) F[k] += (1.4 - F[k]) * Math.min(1, 3.2 * dt * fall);
    }
  }

  // 水珠周围雾被吸得淡一点（看起来透一圈）
  function clearFog(x, y, r) {
    const i0 = Math.max(0, Math.floor(x - r)), i1 = Math.min(nx - 1, Math.ceil(x + r));
    const j0 = Math.max(0, Math.floor(y - r)), j1 = Math.min(ny - 1, Math.ceil(y + r));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = i + 0.5 - x, dy = j + 0.5 - y;
      const w = clamp(r + 0.5 - Math.sqrt(dx * dx + dy * dy), 0, 1);
      if (w > 0) F[j * nx + i] *= 1 - 0.9 * w;
    }
  }

  // 水珠底下吸走雾和水
  function absorbAt(x, y, r) {
    let g = 0;
    const rr = r + 0.6;
    const i0 = Math.max(0, Math.floor(x - rr)), i1 = Math.min(nx - 1, Math.ceil(x + rr));
    const j0 = Math.max(0, Math.floor(y - rr)), j1 = Math.min(ny - 1, Math.ceil(y + rr));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const dx = i + 0.5 - x, dy = j + 0.5 - y;
      const w = clamp(r + 0.5 - Math.sqrt(dx * dx + dy * dy), 0, 1);
      if (w <= 0) continue;
      const k = j * nx + i;
      g += (F[k] * FW * 0.25 + R[k]) * w;
      F[k] *= 1 - 0.96 * w;
      R[k] *= 1 - w;
    }
    return g;
  }

  function addDrop(x, y, m) {
    if (drops.length >= MAXD) {
      // 满了：把最老的停着的水珠化回细水
      let oi = -1, oa = -1;
      for (let i = 0; i < drops.length; i++) if (!drops[i].mov && drops[i].age > oa) { oa = drops[i].age; oi = i; }
      if (oi < 0) return;
      const o = drops[oi];
      splat(o.x, o.y, Math.min(o.m, 1.3));
      drops.splice(oi, 1);
    }
    drops.push({
      x, y, m, v: 0, mov: false,
      wx: (rng() * 2 - 1) * 0.3, acc: 0, tail: 0, age: 0,
      wait: 0.1 + rng() * 0.5, seed: rng(),
    });
    clearFog(x, y, dropRadius(m) * 0.95);
  }

  function stepDrops(dt) {
    for (let n = drops.length - 1; n >= 0; n--) {
      const d = drops[n];
      d.age += dt;
      const r = dropRadius(d.m);
      if (!d.mov) {
        if (d.m > M_SLIDE) { d.wait -= dt; if (d.wait <= 0) d.mov = true; }
        d.tail += (0 - d.tail) * Math.min(1, dt * 6);
        continue;
      }
      // 干玻璃上会挂住，雾/水多的地方滑得快
      const ci = clamp(Math.floor(d.x), 0, nx - 1);
      const cj = clamp(Math.floor(d.y - r - 0.5), 0, ny - 1);
      const k = cj * nx + ci;
      const wet = clamp(F[k] * 0.9 + R[k] * 1.5, 0, 1);
      const target = VMAX * (1 - Math.exp(-(d.m - M_STOP) / 2.6)) * (0.3 + 0.7 * wet);
      d.v += (target - d.v) * Math.min(1, dt * (target > d.v ? 3.5 : 7));
      const dy = d.v * dt;
      d.y -= dy;
      d.wx += (rng() * 2 - 1) * 0.12 * Math.sqrt(dy + 1e-6);
      d.wx = clamp(d.wx * (1 - 0.02 * dy), -0.22, 0.22);
      d.x = clamp(d.x + d.wx * dy, 1, nx - 1);
      d.m += absorbAt(d.x, d.y, r * 0.24);
      if (d.m > M_MAX) { d.acc += d.m - M_MAX; d.m = M_MAX; }
      d.m -= LOSS * dy;              // 沿途留下水痕
      d.acc += LOSS * dy;
      if (d.acc > 1.3) {
        splat(d.x + (rng() * 2 - 1) * 0.5 * r, d.y + r * 0.7, d.acc * (0.7 + rng() * 0.7));
        d.acc = 0;
      }
      d.tail = clamp(d.v / VMAX * 2.4, 0, 2.4);
      if (d.m < M_STOP) { d.mov = false; d.v = 0; d.wait = 0.3 + rng() * 0.9; }
      if (d.y - r < 0.6) {            // 滑到底：汇进窗轨
        bottomWater += d.m;
        drops.splice(n, 1);
      }
    }
    // 碰到的水珠合并成一颗（沉到下面那颗头上）
    for (let a = 0; a < drops.length; a++) for (let b = a + 1; b < drops.length; b++) {
      const p = drops[a], q = drops[b];
      const ra = dropRadius(p.m), rb = dropRadius(q.m);
      const dx = p.x - q.x, dy = p.y - q.y, rr = (ra + rb) * 0.7;
      if (dx * dx + dy * dy > rr * rr) continue;
      const lo = p.y < q.y ? p : q, hi = lo === p ? q : p;
      const m = p.m + q.m;
      lo.x = (lo.x * lo.m + hi.x * hi.m * 0.6) / (lo.m + hi.m * 0.6);
      lo.y = lo.y + (hi.y - lo.y) * (hi.m / m) * 0.3;
      if (m > M_MAX) {
        splat(lo.x + (rng() * 2 - 1) * 2, lo.y + 2, (m - M_MAX) * 0.5);
        splat(lo.x + (rng() * 2 - 1) * 2, lo.y + 3.5, (m - M_MAX) * 0.5);
      }
      lo.m = Math.min(m, M_MAX);
      lo.v = Math.max(lo.v, hi.v);
      lo.age = Math.min(lo.age, hi.age);
      if (m > M_SLIDE && !lo.mov) lo.wait = Math.min(lo.wait, 0.05);
      drops.splice(drops.indexOf(hi), 1);
      if (hi === p) a--;
      break;
    }
    // 水积得多的地方凝成水珠（每 4 步查一次）
    if (++simSteps % 4 === 0) {
      for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        if (R[k] < 1.35) continue;
        let M = 0, sx = 0, sy = 0;
        for (let y = Math.max(0, j - 2); y <= Math.min(ny - 1, j + 2); y++)
          for (let x = Math.max(0, i - 2); x <= Math.min(nx - 1, i + 2); x++) {
            const w = R[y * nx + x];
            M += w; sx += (x + 0.5) * w; sy += (y + 0.5) * w;
          }
        if (M > 3.4) {
          for (let y = Math.max(0, j - 2); y <= Math.min(ny - 1, j + 2); y++)
            for (let x = Math.max(0, i - 2); x <= Math.min(nx - 1, i + 2); x++) R[y * nx + x] = 0;
          addDrop(sx / M, sy / M, Math.min(M, M_MAX));
        } else R[k] = 1.35;
      }
    }
    bottomWater = Math.max(12, bottomWater - dt * 0.4);
  }

  // 雾自己长回来（框边快，带分布噪声）
  function refog(dt) {
    const n = nx * ny;
    for (let k = 0; k < n; k++) {
      const f = F[k];
      if (f < 1) { const v = f + RATE[k] * dt; F[k] = v > 1 ? 1 : v; }
      else if (f > 1) { const v = f - (f - 0.98) * 0.05 * dt; F[k] = v < 1 ? 1 : v; }
    }
  }

  // 「重新起雾」按钮：从中心往外呵一大口气（1.5s 波前扫过全窗）
  function startReset() { resetT = 0; }
  function stepReset(dt) {
    if (resetT === null) return false;
    resetT += dt;
    const t = resetT, cx = nx / 2, cy = ny * 0.45;
    const md = Math.hypot(Math.max(cx, nx - cx), Math.max(cy, ny - cy));
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const nz = ((i * 73856093 ^ j * 19349663) >>> 0) % 1000 / 1000;
      const ta = Math.hypot(i - cx, j - cy) / md * 1.05 + nz * 0.12;
      if (t > ta && F[k] < 1.35) F[k] += (1.35 - F[k]) * Math.min(1, dt * 5);
    }
    if (t > 1.5) { resetT = null; return false; }
    return true;
  }

  // 开局：满窗的雾 + 底部水粒 + 几条旧滑痕
  function init() {
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      const e = Math.min(i, nx - 1 - i, j, ny - 1 - j) / nx;
      F[k] = 1.0 + 0.12 * Math.exp(-e / 0.04) + (rng() - 0.5) * 0.02;
    }
    for (let n = 0; n < nx * ny * 0.004; n++) {
      const y = ny * Math.pow(rng(), 2.6), x = rng() * nx;
      splat(x, y, (0.2 + rng() * 1.1) * (1.25 - y / ny));
    }
    // 旧滑痕：先放一批水珠跑一段（步数够滑到底即可，多了白烧启动时间），再让雾盖回去一部分
    const nTr = Math.round(1 + (aspect * 1.2) * 1.6);
    for (let n = 0; n < nTr; n++) {
      addDrop((0.08 + rng() * 0.84) * nx, (0.55 + rng() * 0.42) * ny, 5 + rng() * 4);
      drops[drops.length - 1].wait = 0;
    }
    for (let s = 0; s < 320; s++) stepDrops(1 / 60);
    refog(22);
    for (let n = 0; n < Math.max(1, Math.round(nTr / 3)); n++) {
      addDrop((0.08 + rng() * 0.84) * nx, (0.6 + rng() * 0.37) * ny, 4.5 + rng() * 2.5);
      drops[drops.length - 1].wait = 0;
    }
    for (let s = 0; s < 220; s++) stepDrops(1 / 60);
    refog(12);
  }

  // 改窗口尺寸：保留原有画面（按比例重采样旧场）
  function resize(nnx, nny) {
    if (nnx === nx && nny === ny) return;
    const oF = F, oR = R, ox = nx, oy = ny;
    F = new Float32Array(nnx * nny);
    R = new Float32Array(nnx * nny);
    RATE = new Float32Array(nnx * nny);
    bytes = new Uint8Array(nnx * nny * 2);
    const cellM = (aspect * 1.2) / nnx;
    for (let j = 0; j < nny; j++) for (let i = 0; i < nnx; i++) {
      const si = Math.min(ox - 1, Math.floor((i + 0.5) / nnx * ox));
      const sj = Math.min(oy - 1, Math.floor((j + 0.5) / nny * oy));
      F[j * nnx + i] = oF[sj * ox + si];
      R[j * nnx + i] = oR[sj * ox + si];
      const e = Math.min(i, nnx - 1 - i, j, nny - 1 - j) * cellM;
      RATE[j * nnx + i] = (1 / 55) * (1 + 2.2 * Math.exp(-e / 0.05)) * (1 + 0.5 * (1 - j / nny));
    }
    nx = nnx; ny = nny;
    for (const d of drops) { d.x = clamp(d.x, 1, nx - 1); d.y = clamp(d.y, 0, ny - 1); }
  }

  // GPU 纹理字节（RG8：F、R 各乘 127.5 削到 2）
  function fieldBytes() {
    const n = nx * ny;
    for (let k = 0; k < n; k++) {
      bytes[k * 2] = F[k] >= 2 ? 255 : F[k] * 127.5;
      bytes[k * 2 + 1] = R[k] >= 2 ? 255 : R[k] * 127.5;
    }
    return bytes;
  }

  return {
    get nx() { return nx; },
    get ny() { return ny; },
    get drops() { return drops; },
    get bottomWater() { return bottomWater; },
    get wipedTotal() { return wipedTotal; },
    fog, water, splat, wipe, breath, refog,
    addDrop, stepDrops, startReset, stepReset, init, resize, fieldBytes,
    dropRadius,
  };
}
