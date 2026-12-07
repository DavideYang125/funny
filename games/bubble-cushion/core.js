// games/bubble-cushion/core.js — 无限六角气泡纸（纯逻辑，零依赖）
// 渲染层通过 forEachVisible 按可见范围惰性建行；状态机 up → pressed → popped。

// 渲染层与 core 共用的几何常量
export const bubbleGeometry = {
  W: 1,                 // 同排气泡横向间距（= 气泡直径）
  H: 0.8660254,         // 相邻排纵向间距（√3/2）
  radius: 0.48,         // 命中半径 / 气泡半径
  top: 0.34,            // 半球顶高（渲染层用）
};

const PRESS_SECONDS = 0.1; // 压瘪到爆开的时间

// 彩蛋：约千分之一的气泡是爱心/星星
export function kindOf(r, c) {
  const h = (r * 73856093) ^ (c * 19349663);
  const m = ((h % 1000) + 1000) % 1000;
  if (m !== 0) return 'normal';
  return Math.abs(h) % 2 === 0 ? 'heart' : 'star';
}

export function createBubbleSheet(opts = {}) {
  const W = opts.W ?? bubbleGeometry.W;
  const H = opts.H ?? bubbleGeometry.H;
  const radius = opts.radius ?? bubbleGeometry.radius;

  const rows = new Map(); // r -> Map(c -> bubble)
  const pressed = new Set(); // 正在压瘪的气泡
  let poppedCount = 0;
  let offX = 0;
  let offZ = 0;

  const isOdd = r => ((r % 2) + 2) % 2 === 1;

  function makeBubble(r, c) {
    return {
      r, c,
      state: 'up', // 'up' | 'pressed' | 'popped'
      kind: kindOf(r, c),
      t: 0,
      get x() { return offX + c * W + (isOdd(r) ? W / 2 : 0); },
      get z() { return offZ + r * H; },
    };
  }

  function bubbleAt(r, c) {
    let row = rows.get(r);
    if (!row) { row = new Map(); rows.set(r, row); }
    let b = row.get(c);
    if (!b) { b = makeBubble(r, c); row.set(c, b); }
    return b;
  }

  function nearestUp(x, z) {
    const lx = x - offX;
    const lz = z - offZ;
    const rr = Math.round(lz / H);
    const cc = Math.round((lx - (isOdd(rr) ? W / 2 : 0)) / W);
    let best = null;
    let bestD = Infinity;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const b = bubbleAt(rr + dr, cc + dc);
        if (b.state !== 'up') continue;
        const dx = b.x - x;
        const dz = b.z - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = b; }
      }
    }
    return bestD <= radius * radius ? best : null;
  }

  return {
    bubbleAt,

    // 命中最近的可压气泡；返回该气泡或 null
    press(x, z) {
      const b = nearestUp(x, z);
      if (!b) return null;
      b.state = 'pressed';
      b.t = PRESS_SECONDS;
      pressed.add(b);
      return b;
    },

    // 相机平移（渲染层把拖动位移喂进来）
    pan(dx, dz) {
      offX += dx;
      offZ += dz;
    },

    total() { return poppedCount; },

    tick(dt) {
      if (!(dt > 0) || pressed.size === 0) return;
      const done = [];
      for (const b of pressed) {
        b.t -= dt;
        if (b.t <= 0) done.push(b);
      }
      for (const b of done) {
        pressed.delete(b);
        b.state = 'popped';
        poppedCount++;
      }
    },

    // 遍历可见矩形范围（按需创建），回调 (r, c, bubble)
    forEachVisible(minR, maxR, minC, maxC, fn) {
      for (let r = minR; r <= maxR; r++) {
        for (let c = minC; c <= maxC; c++) {
          fn(r, c, bubbleAt(r, c));
        }
      }
    },

    // 回收远离视野且没有已爆气泡的行（爆掉的要留着，防止复活）
    resetIfNeeded(minR, maxR) {
      if (minR === undefined || maxR === undefined) return;
      for (const [r, row] of rows) {
        if (r >= minR - 2 && r <= maxR + 2) continue;
        let hasPopped = false;
        for (const b of row.values()) {
          if (b.state !== 'up') { hasPopped = true; break; }
        }
        if (!hasPopped) rows.delete(r);
      }
    },
  };
}
