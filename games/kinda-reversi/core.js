// games/kinda-reversi/core.js — 无格黑白棋核心（纯逻辑，零依赖，Node 可测）
// 真实抛物线物理：38° 仰角射出 → 落盘弹跳 → 摩擦滑行 → 全部静止后才判定翻面。
// 棋子间弹性碰撞会把被撞的静止子撞飞（可能撞出盘）；出盘的子落到榻榻米上淡出。
// 猫 AI 用「力度→滑停距离」物理试算表校准发射，角上加权重，偶尔故意撞飞边缘的对手子。

export const BOARD_HALF = 4.5;
export const STONE_RADIUS = 0.4;
export const STONE_H = 0.11;
export const BOARD_TOP = 1.0;                  // 棋盘面高度
export const REST = BOARD_TOP + STONE_H / 2;  // 盘上棋子中心高度
export const FLOOR_Y = 0;                     // 榻榻米高度
export const FLOOR_REST = FLOOR_Y + STONE_H / 2;
export const PLAYER_Z = 6.8;                  // 双方弹弓的 z（对称）
export const LAUNCH_Y = 1.3;                   // 皮兜离地高度（发射点）
export const SHOTS_PER_SIDE = 12;

const G = 98;                       // 重力（场景单位 ≈ 0.1m）
const ELEV = 38 * Math.PI / 180;    // 发射仰角
const COS2 = Math.cos(ELEV) ** 2;
const TAN = Math.tan(ELEV);
const FRICT = 42;                   // 盘面滑动减速度
const FLOOR_FRICT = 80;             // 榻榻米滑动减速度
const BOUNCE_VY = 3.5;              // 低于此落地速度直接停住改滑行
const SLIDE_STOP = 0.15;            // 滑动停止阈值
const CAPTURE_W = STONE_RADIUS * 0.9; // 共线判定宽度
const CAPTURE_GAP = 1.5;            // 连续两子允许的最大间隔
const CORNER_AT = 3;                // 角/边区域阈值

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const onSlab = s => Math.abs(s.x) <= BOARD_HALF && Math.abs(s.z) <= BOARD_HALF;
const nearCorner = (x, z) => Math.abs(x) > CORNER_AT && Math.abs(z) > CORNER_AT;
const nearEdge = (x, z) => Math.abs(x) > CORNER_AT || Math.abs(z) > CORNER_AT;

// 力度 → 首次落点的水平距离
export const distOf = p => 1.2 + clamp(p, 0, 1) * 11.5;
// 要飞出距离 D（从高度 h0 处以 38° 仰角射出）所需的初速
export const speedFor = (D, h0) => Math.sqrt(G * D * D / (2 * COS2 * (h0 + D * TAN)));
const dirOf = yaw => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });

// 夹住判定：新子与己方子的连线上，对方子无空档地排满 → 翻面
function flipsFrom(stones, x, z, color, self) {
  const pts = stones.filter(s => s.live && s.mode === 'cell' && s !== self);
  const out = new Set();
  for (const c of pts) {
    if (c.color !== color) continue;
    const dx = c.x - x, dz = c.z - z, L = Math.hypot(dx, dz);
    if (L < 1e-6) continue;
    const ux = dx / L, uz = dz / L, mids = [];
    let blocked = false;
    for (const b of pts) {
      if (b === c) continue;
      const px = b.x - x, pz = b.z - z, t = px * ux + pz * uz;
      if (t <= 0 || t >= L || Math.abs(px * uz - pz * ux) > CAPTURE_W) continue;
      if (b.color === color) { blocked = true; break; }
      mids.push({ b, t });
    }
    if (blocked || !mids.length) continue;
    mids.sort((a, b) => a.t - b.t);
    let prev = 0, ok = true;
    for (const m of mids) { if (m.t - prev > CAPTURE_GAP) { ok = false; break; } prev = m.t; }
    if (ok && L - prev <= CAPTURE_GAP) for (const m of mids) out.add(m.b);
  }
  return [...out];
}

export function createGame(opts = {}) {
  const rng = opts.rng || Math.random;
  const catColor = opts.catColor || 'w';
  const stones = [];
  const events = [];
  const shotsLeft = { b: SHOTS_PER_SIDE, w: SHOTS_PER_SIDE };
  let shotRef = null;
  let id = 0;

  function newStone(color) {
    const s = {
      id: id++, color, mode: 'cell', live: true,
      x: 0, y: REST, z: 0, px: 0, py: REST, pz: 0,
      vx: 0, vy: 0, vz: 0, air: false,
      yaw: rng() * 6.28, spin: 0, ang: color === 'b' ? 0 : Math.PI,
      flip: null, shrink: 1, floorT: 0, counted: false, shot: false, grip: 1,
    };
    stones.push(s);
    return s;
  }

  // 测试摆子用
  function place(x, z, color) {
    const s = newStone(color);
    s.x = x; s.z = z; s.px = x; s.pz = z;
    return s;
  }

  if (!opts.empty) {
    // 开局对角 4 子（黑白各占一条对角线）
    place(-0.5, -0.5, 'w');
    place(0.5, -0.5, 'b');
    place(-0.5, 0.5, 'b');
    place(0.5, 0.5, 'w');
  }

  function shoot(yaw, power, color) {
    if (shotsLeft[color] <= 0) return null;
    shotsLeft[color]--;
    const side = color === 'b' ? 1 : -1;
    const v = speedFor(distOf(power), LAUNCH_Y - REST);
    const d = dirOf(yaw);
    const s = newStone(color);
    Object.assign(s, {
      mode: 'free', air: true, shot: true,
      x: 0, y: LAUNCH_Y, z: side * PLAYER_Z,
      vx: d.x * v * Math.cos(ELEV),
      vy: v * Math.sin(ELEV),
      vz: d.z * v * Math.cos(ELEV),
      yaw,
      grip: 0.88 + rng() * 0.24,       // 摩擦手感抖动（猫也会失手的原因之一）
      spin: (rng() < 0.5 ? -1 : 1) * (8 + rng() * 8),
    });
    s.px = s.x; s.py = s.y; s.pz = s.z;
    shotRef = s;
    return s;
  }

  // 推进一颗子（fx=false 时不出事件，供试算表用）
  function integrate(s, h, fx = true) {
    if (s.mode === 'floor') {
      const sp = Math.hypot(s.vx, s.vz);
      if (sp > 0) { const ns = Math.max(0, sp - FLOOR_FRICT * h); s.vx *= ns / sp; s.vz *= ns / sp; }
      s.x += s.vx * h; s.z += s.vz * h;
      return;
    }
    if (s.air) {
      const wasAbove = s.y >= REST - 0.02;
      s.vy -= G * h;
      s.x += s.vx * h; s.y += s.vy * h; s.z += s.vz * h;
      if (onSlab(s) && s.y <= REST && wasAbove) {
        // 落到盘面：弹一下，保住一部分水平速度
        s.y = REST;
        const vy = -s.vy;
        if (vy > BOUNCE_VY) {
          const keep = 1 - 0.7 * (s.grip || 1) * Math.min(1, vy / 22);
          s.vx *= keep; s.vz *= keep; s.vy = vy * 0.2;
          if (fx) events.push({ type: 'knock', x: s.x, z: s.z, vy });
        } else {
          s.vy = 0; s.air = false;
        }
      } else if (s.y <= FLOOR_REST) {
        // 掉下盘外，落在榻榻米上
        s.y = FLOOR_REST; s.mode = 'floor'; s.air = false;
        s.vx *= 0.4; s.vz *= 0.4; s.vy = 0; s.floorT = 0;
        if (fx) events.push({ type: 'floor', x: s.x, z: s.z });
      }
    } else {
      // 盘面滑行
      const sp = Math.hypot(s.vx, s.vz);
      if (sp > 0) {
        const ns = Math.max(0, sp - FRICT * (s.grip || 1) * h);
        s.vx *= ns / sp; s.vz *= ns / sp;
        if (ns < SLIDE_STOP) s.vx = s.vz = 0;
      }
      s.x += s.vx * h; s.z += s.vz * h;
      if (!onSlab(s)) { s.air = true; s.vy = 0; } // 滑出边缘 → 掉落
    }
  }

  // 弹性碰撞：静止子被撞到会变成自由子（被撞飞）
  function collide() {
    const list = stones.filter(s => s.live && (s.mode === 'cell' || s.mode === 'free'));
    const D = 2 * STONE_RADIUS, D2 = D * D;
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (Math.abs(a.y - b.y) > STONE_H * 1.4) continue; // 高度差太大（飞跃而过）
        if (a.mode === 'cell' && b.mode === 'cell') continue;
        const dx = a.x - b.x, dz = a.z - b.z, d2 = dx * dx + dz * dz;
        if (d2 >= D2) continue;
        const d = Math.sqrt(d2) || 1e-6, nx = dx / d, nz = dz / d;
        const vr = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        for (const s of [a, b]) if (s.mode === 'cell') { s.mode = 'free'; s.air = false; }
        if (vr < 0) {
          const jn = -(1 + 0.85) * vr / 2;
          a.vx += jn * nx; a.vz += jn * nz;
          b.vx -= jn * nx; b.vz -= jn * nz;
          if (-vr > 3) events.push({ type: 'clack', x: (a.x + b.x) / 2, y: Math.max(a.y, b.y), z: (a.z + b.z) / 2, vr: -vr });
        }
        const o = (D - d) / 2 + 1e-4;
        a.x += nx * o; a.z += nz * o;
        b.x -= nx * o; b.z -= nz * o;
      }
    }
  }

  function step(h) {
    if (!(h > 0)) return;
    for (const s of stones) if (s.live) { s.px = s.x; s.py = s.y; s.pz = s.z; }
    for (const s of stones) if (s.live && (s.mode === 'free' || s.mode === 'floor')) integrate(s, h);
    collide();
    for (const s of stones) {
      if (!s.live) continue;
      if (s.air) s.yaw += s.spin * h;
      else s.spin *= Math.exp(-6 * h);
      if (s.mode === 'floor') {
        s.floorT += h;
        if (s.floorT > 0.6) {
          s.shrink = Math.max(0, 1 - (s.floorT - 0.6) / 0.35);
          if (s.shrink <= 0) s.live = false;
        }
      }
      if (s.flip) {
        s.flip.t += h;
        if (s.flip.t >= 0) {
          if (!s.flip.snd) {
            s.flip.snd = true;
            events.push({ type: 'pata', x: s.x, z: s.z, color: s.color });
          }
          const k = Math.min(1, s.flip.t / 0.3), e = k * k * (3 - 2 * k);
          s.ang = s.flip.from + (s.flip.to - s.flip.from) * e;
          s.y = REST + Math.sin(Math.PI * k) * 0.35;
          if (k >= 1) { s.ang = s.flip.to; s.y = REST; s.flip = null; }
        }
      }
    }
  }

  // 还有东西在动吗（供「飞行→结算」的切换）
  const moving = () => stones.some(s =>
    s.live && ((s.mode === 'free' && (s.air || s.vx || s.vz)) || (s.mode === 'floor' && s.floorT < 0.1)));

  // 全部静止后结算：固定自由子 → 按发射子实际落点判定夹翻 → 逐个排好翻面动画
  function settle() {
    for (const s of stones) {
      if (s.live && s.mode === 'free') {
        s.mode = 'cell'; s.vx = s.vy = s.vz = 0; s.air = false; s.y = REST;
      }
    }
    const lost = { b: 0, w: 0 };
    for (const s of stones) {
      if (s.live && s.mode === 'floor' && !s.counted) {
        s.counted = true;
        if (s !== shotRef) lost[s.color]++;
      }
    }
    let flips = [], corner = false;
    if (shotRef && shotRef.live && shotRef.mode === 'cell') {
      corner = nearCorner(shotRef.x, shotRef.z);
      flips = flipsFrom(stones, shotRef.x, shotRef.z, shotRef.color, shotRef)
        .sort((p, q) => Math.hypot(p.x - shotRef.x, p.z - shotRef.z) - Math.hypot(q.x - shotRef.x, q.z - shotRef.z));
      for (let k = 0; k < flips.length; k++) {
        const s = flips[k];
        s.color = shotRef.color;
        s.flip = { t: -(0.28 + k * 0.08), from: s.ang, to: s.ang + Math.PI, snd: false };
      }
    }
    shotRef = null;
    return { flips, corner, lostB: lost.b, lostW: lost.w };
  }

  function count() {
    let b = 0, w = 0;
    for (const s of stones) if (s.live && s.mode === 'cell') (s.color === 'b' ? b++ : w++);
    return { b, w, bShots: shotsLeft.b, wShots: shotsLeft.w };
  }

  // 力度试算表：每个力度完整模拟到滑停，得到真实停点距离（AI 用它反推力度）
  const restTable = [];
  for (let k = 0; k <= 60; k++) {
    const p = k / 60;
    const v = speedFor(distOf(p), LAUNCH_Y - REST);
    const sim = {
      mode: 'free', air: true, x: 0, y: LAUNCH_Y, z: PLAYER_Z,
      vx: 0, vy: v * Math.sin(ELEV), vz: -v * Math.cos(ELEV),
      grip: 1, floorT: 0, live: true, color: 'b', id: -1, spin: 0,
    };
    for (let i = 0; i < 3000; i++) {
      integrate(sim, 1 / 120, false);
      if (sim.mode === 'floor') break;
      if (!sim.air && sim.vx === 0 && sim.vz === 0) break;
    }
    restTable.push({ p, d: Math.abs(sim.z - PLAYER_Z) });
  }
  function powerForRest(dist) {
    for (let k = 1; k < restTable.length; k++) {
      const a = restTable[k - 1], b = restTable[k];
      if (b.d >= dist) return a.p + (b.p - a.p) * (dist - a.d) / Math.max(1e-6, b.d - a.d);
    }
    return 1;
  }

  // 猫的瞄准：17×17 细网格逐点试算翻子数；角上加大权重，翻不到就贴中心下子，
  // 偶尔故意瞄准边缘的对手子把它撞出盘。力度用试算表校准，带小抖动（会失手）。
  function catMove() {
    let best = null, bs = -Infinity;
    const rs = stones.filter(s => s.live && s.mode === 'cell');
    for (let ix = -8; ix <= 8; ix++) {
      for (let iz = -8; iz <= 8; iz++) {
        const x = ix * 0.5, z = iz * 0.5;
        if (rs.some(s => (s.x - x) ** 2 + (s.z - z) ** 2 < (2 * STONE_RADIUS + 0.04) ** 2)) continue;
        const f = flipsFrom(stones, x, z, catColor).length;
        let sc = f * 1.2 + rng() * 1.8;
        if (f > 0 && nearCorner(x, z)) sc += 6;
        else if (f > 0 && nearEdge(x, z)) sc += 1;
        if (f === 0) sc -= 3 + (Math.abs(x) + Math.abs(z)) * 0.4;
        if (sc > bs) { bs = sc; best = { x, z }; }
      }
    }
    const prey = rs.filter(s => s.color !== catColor && nearEdge(s.x, s.z));
    if (prey.length && rng() < 0.25) {
      const e = prey[Math.floor(rng() * prey.length)];
      best = { x: e.x * 1.05, z: e.z * 1.05 };
    }
    if (!best) best = { x: 0, z: 0 };
    const dx = best.x, dz = best.z + PLAYER_Z; // 猫从 (0, -PLAYER_Z) 发射
    const n = () => (rng() + rng() + rng() - 1.5) / 1.5;
    const yaw = Math.atan2(-dx, -dz) + n() * 0.07;
    const power = clamp(powerForRest(Math.hypot(dx, dz)) * (1 + n() * 0.08), 0.05, 1);
    return { yaw, power };
  }

  return {
    stones: () => stones,
    place,
    shoot,
    step,
    settle,
    moving,
    count,
    catMove,
    powerForRest,
    distOf,
    drain: () => events.splice(0),
    shots: () => ({ ...shotsLeft }),
  };
}
