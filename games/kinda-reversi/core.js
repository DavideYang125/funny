// games/kinda-reversi/core.js — 无格黑白棋核心（纯逻辑，零依赖）
// 规则：弹弓把棋子射到绿毡盘上，落点不吸附格子；按棋子实际位置判定直线夹住翻面。
// 弹道为简化匀减速模型；撞到盘上棋子会把它撞出盘（on=false）。

export const BOARD_HALF = 4.5;
export const STONE_RADIUS = 0.4;
// 共线判定容差（约为半子宽）：浮点落点下几乎不可能精确共线
export const CAPTURE_EPS = 0.32;

const MAX_GAP = STONE_RADIUS * 2.7; // 连续两子之间允许的最大间隔（防"隔着空档"夹住）
const ACCEL = 3.2;                   // 匀减速
const MIN_SPEED = 2.2;
const MAX_SPEED = 7.5;
const STOP_SPEED = 0.18;
const LAUNCH_Z = BOARD_HALF - STONE_RADIUS;
const SHOTS_PER_SIDE = 12;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hyp = (x, z) => Math.hypot(x, z);

// 弹弓射程表：AI 与瞄准辅助线共用
export const SHOTS = (() => {
  const aims = [];
  for (let i = 0; i < 16; i++) aims.push(-0.55 + (1.1 * i) / 15);
  const powers = [0.2, 0.32, 0.44, 0.56, 0.68, 0.8, 0.92, 1];
  return { aims, powers };
})();

export function landingFor(aim, power) {
  const speed = MIN_SPEED + clamp(power, 0, 1) * (MAX_SPEED - MIN_SPEED);
  const dist = (speed * speed) / (2 * ACCEL);
  return { x: Math.sin(aim) * dist, z: LAUNCH_Z - Math.cos(aim) * dist };
}

// 纯函数：给定棋盘与一颗新子，返回被夹住、应翻面的对方子
function capture(newStone, list) {
  const out = new Set();
  for (const ally of list) {
    if (!ally.on || ally === newStone || ally.color !== newStone.color) continue;
    const dx = ally.x - newStone.x;
    const dz = ally.z - newStone.z;
    const len = hyp(dx, dz);
    if (len < 1e-6) continue;
    const ux = dx / len;
    const uz = dz / len;

    const seq = [];
    for (const s of list) {
      if (!s.on || s === newStone || s === ally) continue;
      const rx = s.x - newStone.x;
      const rz = s.z - newStone.z;
      const t = rx * ux + rz * uz;
      if (t <= 1e-6 || t >= len - 1e-6) continue;
      const perp = Math.abs(rx * uz - rz * ux);
      if (perp > CAPTURE_EPS) continue;
      seq.push({ s, t });
    }
    if (!seq.length) continue;
    seq.sort((a, b) => a.t - b.t);

    let ok = true;
    let prev = 0;
    for (const { s, t } of seq) {
      if (s.color === newStone.color) { ok = false; break; } // 中间隔着自己人 → 不算
      if (t - prev > MAX_GAP) { ok = false; break; }         // 有空隙 → 不算
      prev = t;
    }
    if (!ok) continue;
    if (len - prev > MAX_GAP) continue; // 最后一子离锚点太远
    for (const { s } of seq) out.add(s);
  }
  return [...out];
}

export function createGame(opts = {}) {
  const rng = opts.rng || Math.random;
  const catColor = opts.catColor || 'w';

  const stones = [];
  const flying = new Set();
  let pending = null;
  const shotsLeft = { b: SHOTS_PER_SIDE, w: SHOTS_PER_SIDE };

  function place(x, z, color, on = true) {
    const s = {
      x, z, color, on,
      flying: false,
      vx: 0, vz: 0,
    };
    stones.push(s);
    pending = s;
    return s;
  }

  if (!opts.empty) {
    // 开局 4 子
    place(-0.9, 0, 'b');
    place(0.9, 0, 'w');
    place(0, -0.9, 'b');
    place(0, 0.9, 'w');
    pending = null;
  }

  function count() {
    let b = 0;
    let w = 0;
    let off = 0;
    for (const s of stones) {
      if (!s.on) off++;
      else if (s.color === 'b') b++;
      else w++;
    }
    const over = shotsLeft.b <= 0 && shotsLeft.w <= 0 && flying.size === 0;
    return { b, w, off, bShots: shotsLeft.b, wShots: shotsLeft.w, over };
  }

  function shoot(aim, power, color = 'b') {
    if (count().over) return null;
    if (shotsLeft[color] <= 0) return null;
    shotsLeft[color]--;
    const speed = MIN_SPEED + clamp(power, 0, 1) * (MAX_SPEED - MIN_SPEED);
    const s = {
      x: 0,
      z: LAUNCH_Z,
      vx: Math.sin(aim) * speed,
      vz: -Math.cos(aim) * speed,
      color,
      on: true,
      flying: true,
    };
    stones.push(s);
    flying.add(s);
    return s;
  }

  function land(s) {
    s.flying = false;
    s.vx = 0;
    s.vz = 0;
    flying.delete(s);
    pending = s;
  }

  function step(dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    for (const s of [...flying]) {
      let sp = hyp(s.vx, s.vz);
      if (sp <= STOP_SPEED) { land(s); continue; }

      const ns = Math.max(0, sp - ACCEL * dt);
      const k = sp > 0 ? ns / sp : 0;
      s.vx *= k;
      s.vz *= k;
      s.x += s.vx * dt;
      s.z += s.vz * dt;

      // 撞到盘上的静止棋子 → 把它撞出盘，飞行子减速继续
      for (const t of stones) {
        if (t === s || !t.on || t.flying) continue;
        const dx = t.x - s.x;
        const dz = t.z - s.z;
        if (dx * dx + dz * dz < (2 * STONE_RADIUS) * (2 * STONE_RADIUS)) {
          t.on = false;
          sp = hyp(s.vx, s.vz);
          if (sp > 0) {
            const nk = Math.max(0.18, 1 - 1.4 / sp);
            s.vx *= nk;
            s.vz *= nk;
          }
        }
      }

      if (Math.abs(s.x) > BOARD_HALF || Math.abs(s.z) > BOARD_HALF) {
        s.on = false;
        s.flying = false;
        s.vx = 0;
        s.vz = 0;
        flying.delete(s);
        continue;
      }

      if (hyp(s.vx, s.vz) <= STOP_SPEED) land(s);
    }
  }

  // 落定后结算：把 pending 新子夹住的对方子翻面
  function resolve(stone) {
    const n = stone || pending;
    if (!n || !n.on) { pending = null; return []; }
    const flips = capture(n, stones);
    for (const f of flips) f.color = n.color;
    pending = null;
    return flips;
  }

  // 预测合法落点（不考虑飞行碰撞，供猫 AI 使用；玩家不再显示落点辅助线）
  function legalOutcomes() {
    const outs = [];
    for (const aim of SHOTS.aims) {
      for (const power of SHOTS.powers) {
        const p = landingFor(aim, power);
        if (Math.abs(p.x) > BOARD_HALF || Math.abs(p.z) > BOARD_HALF) continue;
        const virt = { x: p.x, z: p.z, color: catColor, on: true };
        const flips = capture(virt, stones).length;
        // 方格棋盘的四个角
        const corner = Math.min(
          Math.hypot(p.x - BOARD_HALF, p.z - BOARD_HALF),
          Math.hypot(p.x + BOARD_HALF, p.z - BOARD_HALF),
          Math.hypot(p.x - BOARD_HALF, p.z + BOARD_HALF),
          Math.hypot(p.x + BOARD_HALF, p.z + BOARD_HALF)
        ) < 1.3;
        outs.push({ aim, power, x: p.x, z: p.z, flips, corner });
      }
    }
    return outs;
  }

  // 猫 AI：翻子最多优先、角加权；15% 概率故意瞄对方子把它撞飞
  function catMove() {
    const outs = legalOutcomes();
    if (!outs.length) return { aim: 0, power: 0.5 };

    if (rng() < 0.15) {
      const enemies = stones.filter(s => s.on && s.color !== catColor);
      if (enemies.length) {
        let best = outs[0];
        let bd = Infinity;
        for (const o of outs) {
          for (const e of enemies) {
            const d = Math.hypot(o.x - e.x, o.z - e.z);
            if (d < bd) { bd = d; best = o; }
          }
        }
        return { aim: best.aim, power: best.power };
      }
    }

    let best = outs[0];
    let bs = -Infinity;
    for (const o of outs) {
      const sc = o.flips * 10 + (o.corner ? 6 : 0);
      if (sc > bs) { bs = sc; best = o; }
    }
    return { aim: best.aim, power: best.power };
  }

  return {
    board: { half: BOARD_HALF, radius: STONE_RADIUS },
    stones: () => stones,
    place,
    shoot,
    step,
    resolve,
    legalOutcomes,
    catMove,
    count,
  };
}
