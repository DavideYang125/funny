import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGame, distOf, speedFor,
  BOARD_HALF, STONE_RADIUS, STONE_H, REST, LAUNCH_Y, PLAYER_Z, SHOTS_PER_SIDE,
} from './core.js';

// 固定 rng：grip 恰为 1.0、瞄准无抖动 → 弹道完全确定
const det = () => 0.5;
const STEP = 1 / 120;

// 一直模拟到全部静止（含飞行/滑行），返回秒数
function runToRest(g, maxSec = 10) {
  let t = 0;
  while (g.moving() && t < maxSec) { g.step(STEP); t += STEP; }
  return t;
}

// 瞄准辅助：玩家（黑子，从 +PLAYER_Z 射向棋盘）
function aimAt(tx, tz) {
  const dx = tx, dz = tz - PLAYER_Z;
  return { yaw: Math.atan2(-dx, -dz), dist: Math.hypot(dx, dz) };
}

test('常量：棋盘/棋子比例与发射几何合理', () => {
  assert.ok(BOARD_HALF / STONE_RADIUS > 9 && BOARD_HALF / STONE_RADIUS < 13, '棋盘半宽约为 11 个棋子半径');
  assert.ok(STONE_H < STONE_RADIUS, '棋子是扁的');
  assert.ok(LAUNCH_Y > REST, '皮兜高于盘面');
  assert.ok(Math.abs(PLAYER_Z) > BOARD_HALF, '弹弓在盘外');
  assert.ok(distOf(0) < PLAYER_Z - BOARD_HALF, '最小力度够不到近沿（贴脸打不出）');
  assert.ok(distOf(1) > PLAYER_Z + BOARD_HALF, '满力会飞过远沿（会打过头）');
  assert.ok(speedFor(distOf(0.5), LAUNCH_Y - REST) > 0);
});

test('首次落点 ≈ distOf(力度)：抛物线几何正确', () => {
  for (const p of [0.1, 0.4, 0.7]) {
    const g = createGame({ rng: det, empty: true });
    const s = g.shoot(0, p, 'b');
    let t = 0;
    while (t < 8) {
      g.step(STEP); t += STEP;
      if (!s.air && s.mode !== 'floor') break; // 首次停在盘上（含弹跳滑行）
      if (s.mode === 'floor') break;
    }
    const d = PLAYER_Z - s.z;
    // 滑停点 = 首落点 + 弹跳滑行余量，应在 distOf 附近
    assert.ok(d > distOf(p) * 0.9, `p=${p} 滑停距离 ${d} 应接近首落 ${distOf(p)}`);
    assert.ok(d < distOf(p) * 1.35, `p=${p} 滑停距离 ${d} 不该远超 ${distOf(p)}`);
  }
});

test('静止判定：发射后有限时间内停下', () => {
  const g = createGame({ rng: det, empty: true });
  g.shoot(0, 0.5, 'b');
  const t = runToRest(g);
  assert.ok(t < 4, `应在 4s 内静止，实际 ${t}s`);
  assert.equal(g.moving(), false);
});

test('落地之前不结算：静止前棋子不变色', () => {
  const g = createGame({ rng: det, empty: true });
  g.place(1.1, 0, 'w');
  g.place(2.2, 0, 'w');
  g.place(3.3, 0, 'b');
  const a = aimAt(0, 0);
  g.shoot(a.yaw, g.powerForRest(a.dist), 'b');
  let flippedEarly = false;
  for (let i = 0; i < 240; i++) { // 飞行头 2 秒内
    g.step(STEP);
    if (g.stones().some(s => s.color === 'b' && s.x === 1.1)) { flippedEarly = true; break; }
  }
  assert.equal(flippedEarly, false, '静止结算前不得翻面');
  runToRest(g);
  const res = g.settle();
  assert.equal(res.flips.length, 2, '静止后应夹住两颗白子');
  const c = g.count();
  assert.equal(c.b, 4); // 1 新子 + 2 翻面 + 1 原有
  assert.equal(c.w, 0);
});

test('夹住翻面：直线无缝排列 → 全翻', () => {
  const g = createGame({ rng: det, empty: true });
  g.place(1.1, 0, 'w');
  g.place(2.2, 0, 'w');
  g.place(3.3, 0, 'b');
  const a = aimAt(0, 0);
  g.shoot(a.yaw, g.powerForRest(a.dist), 'b');
  runToRest(g);
  const res = g.settle();
  assert.equal(res.flips.length, 2);
});

test('间隔太大不翻：中间有空档', () => {
  const g = createGame({ rng: det, empty: true });
  g.place(1.1, 0, 'w');
  g.place(2.7, 0, 'w'); // 与前一颗间隔 1.6 > CAPTURE_GAP(1.5)
  g.place(3.8, 0, 'b');
  const a = aimAt(0, 0);
  g.shoot(a.yaw, g.powerForRest(a.dist), 'b');
  runToRest(g);
  const res = g.settle();
  assert.equal(res.flips.length, 0, '有空档不应翻面');
});

test('中间隔着自己人 → 只翻近端，远锚被隔断', () => {
  const g = createGame({ rng: det, empty: true });
  g.place(1.1, 0, 'w');
  g.place(2.2, 0, 'b'); // 自己人：既是近端的锚，也隔断了远端的线
  g.place(3.3, 0, 'w');
  g.place(4.4, 0, 'b'); // 远端锚（若不被隔断本可再翻两颗）
  const a = aimAt(0, 0);
  g.shoot(a.yaw, g.powerForRest(a.dist), 'b');
  runToRest(g);
  const res = g.settle();
  assert.equal(res.flips.length, 1, '只应翻近端 1 颗，远端被自家子隔断');
});

test('撞飞：直射静止子会把它撞走（弹性碰撞）', () => {
  const g = createGame({ rng: det, empty: true });
  const victim = g.place(0, -1, 'w');
  const a = aimAt(0, -1);
  g.shoot(a.yaw, g.powerForRest(a.dist), 'b');
  runToRest(g);
  g.settle();
  const moved = Math.hypot(victim.x, victim.z + 1) > 0.3 || victim.mode === 'floor' || !victim.live;
  assert.ok(moved, '静止子被撞后应移位或出盘');
});

test('出盘丢失：满力直射飞过远沿 → 落地淡出，不计分', () => {
  const g = createGame({ rng: det, empty: true });
  g.shoot(0, 1, 'b');
  runToRest(g);
  const res = g.settle();
  assert.equal(res.flips.length, 0);
  const shot = g.stones().find(s => s.shot);
  assert.ok(shot.mode === 'floor' || !shot.live, '满力应打出盘外');
  assert.equal(g.count().b, 0, '出盘子不计分');
});

test('猫 AI：翻得到角优先于中心（角权重）', () => {
  const g = createGame({ rng: det, empty: true });
  // 中心路线：白打 (0,0)，夹住黑 (1.1,0)，白锚 (2.2,0)
  g.place(1.1, 0, 'b');
  g.place(2.2, 0, 'w');
  // 角路线：白打 (3.5,-3.5)，夹住黑 (3.5,-2.4)，白锚 (3.5,-1.3)
  g.place(3.5, -2.4, 'b');
  g.place(3.5, -1.3, 'w');
  const mv = g.catMove();
  // 用返回的 yaw/power 实际模拟落点，应落在角区而不是中心
  const sim = createGame({ rng: det, empty: true });
  const s = sim.shoot(mv.yaw, mv.power, 'w');
  let t = 0;
  while (sim.moving() && t < 10) { sim.step(STEP); t += STEP; }
  assert.ok(Math.abs(s.x) > 2.5 && Math.abs(s.z) > 2.5,
    `猫应瞄准角区，实际落在 (${s.x.toFixed(2)}, ${s.z.toFixed(2)})`);
});

test('猫 AI：力度校准让棋子停在计划点附近', () => {
  const g = createGame({ rng: det, empty: true });
  const mv = g.catMove(); // 无棋时选中心 (0,0)
  const s = g.shoot(mv.yaw, mv.power, 'w');
  const t = runToRest(g);
  assert.ok(t < 8);
  g.settle();
  const off = Math.hypot(s.x, s.z);
  assert.ok(off < 0.8, `猫打中心应停在中点附近，偏差 ${off.toFixed(2)} < 0.8`);
});

test('对局走完：黑白各 12 发后无子可发', () => {
  const g = createGame({ rng: det });
  for (let i = 0; i < SHOTS_PER_SIDE * 2; i++) {
    const color = i % 2 === 0 ? 'b' : 'w';
    const s = g.shoot(i % 4 === 0 ? -0.3 : 0.2, 0.4, color);
    assert.ok(s, `第 ${i} 发应可发射`);
    runToRest(g);
    g.settle();
  }
  assert.equal(g.shoot(0, 0.5, 'b'), null, '黑无子弹');
  assert.equal(g.shoot(0, 0.5, 'w'), null, '白无子弹');
  const c = g.count();
  assert.equal(c.bShots, 0);
  assert.equal(c.wShots, 0);
});

test('开局 4 子成对角', () => {
  const g = createGame({ rng: det });
  const c = g.count();
  assert.equal(c.b, 2);
  assert.equal(c.w, 2);
  const pts = g.stones().map(s => `${s.x},${s.z}`).sort();
  assert.deepEqual(pts, ['-0.5,-0.5', '-0.5,0.5', '0.5,-0.5', '0.5,0.5']);
});

test('物理事件：落地/碰撞会报事件供演出层使用', () => {
  const g = createGame({ rng: det, empty: true });
  g.place(0, -2, 'w');
  g.shoot(0, 0.62, 'b'); // 盘内落地并撞上白子
  runToRest(g);
  const evs = g.drain();
  const types = new Set(evs.map(e => e.type));
  assert.ok(types.has('knock'), '应报落地事件');
  assert.ok(types.has('clack'), '应报碰撞事件');
  assert.equal(g.drain().length, 0, 'drain 后清空');
});
