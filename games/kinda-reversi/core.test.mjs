// games/kinda-reversi/core.test.mjs — 无格黑白棋核心（纯逻辑）
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createGame, CAPTURE_EPS, BOARD_HALF } = await import('./core.js');

const noKnockRng = () => 0.9; // 15% 撞飞分支不触发

function emptyGame(opts = {}) {
  return createGame({ empty: true, rng: noKnockRng, ...opts });
}

function landAll(g, maxSeconds = 12) {
  const dt = 1 / 60;
  for (let t = 0; t < maxSeconds; t += dt) {
    if (g.stones().every(s => !s.flying)) return;
    g.step(dt);
  }
}

test('共线夹住：新子与己方子之间的连续对方子全部翻面', () => {
  const g = emptyGame();
  g.place(0, 0.9, 'w');
  g.place(0, 1.7, 'w');
  g.place(0, 2.5, 'b');
  const n = g.place(0, 0, 'b');
  const flips = g.resolve();
  assert.equal(flips.length, 2);
  assert.ok(flips.every(s => s.color === 'b'));
  assert.equal(n.color, 'b');
});

test('容差：整体加 ±0.01 扰动后翻转结果不变', () => {
  const g = emptyGame();
  const jitter = (i) => ((i * 37) % 21 - 10) * 0.001; // -0.01..0.01
  const coords = [[0, 0.9, 'w'], [0, 1.7, 'w'], [0, 2.5, 'b']];
  coords.forEach(([x, z, c], i) => g.place(x + jitter(i * 3), z + jitter(i * 3 + 1), c));
  g.place(0 + jitter(9), 0 + jitter(10), 'b');
  const flips = g.resolve();
  assert.equal(flips.length, 2);
});

test('中间有空隙：不算夹住，不翻面', () => {
  const g = emptyGame();
  g.place(0, 1.0, 'w');
  g.place(0, 3.2, 'w'); // 与上一个中间空出 2.2 格
  g.place(0, 4.2, 'b');
  g.place(0, 0, 'b');
  const flips = g.resolve();
  assert.equal(flips.length, 0);
});

test('滚出棋盘：棋子 on=false，不参与计数与夹住判定', () => {
  const g = emptyGame();
  const s = g.shoot(0, 1, 'b'); // 满力直线 → 越过对边
  landAll(g);
  assert.equal(s.flying, false);
  assert.equal(s.on, false);
  const c = g.count();
  assert.equal(c.b, 0);
});

test('猫 AI：在可选落点里选翻子最多（含角加权）', () => {
  const g = emptyGame({ catColor: 'w' });
  // 黑子排成一线，白子锚在末端：满力瞄准线上下方落点可一次翻 3 子
  g.place(0, 0.9, 'b');
  g.place(0, 1.7, 'b');
  g.place(0, 2.5, 'b');
  g.place(0, 3.4, 'w');
  const outs = g.legalOutcomes();
  const maxFlips = Math.max(...outs.map(o => o.flips));
  assert.ok(maxFlips >= 3, `应有翻 3 子的落点，实际最大 ${maxFlips}`);
  const move = g.catMove();
  const chosen = outs.find(o => Math.abs(o.aim - move.aim) < 1e-9 && Math.abs(o.power - move.power) < 1e-9);
  assert.ok(chosen, 'catMove 必须返回射程表里的落点');
  const score = o => o.flips + (o.corner ? 0.6 : 0);
  assert.equal(score(chosen), Math.max(...outs.map(score)));
  assert.equal(chosen.flips, maxFlips);
});

test('双方各 12 发用尽 → 终局，count() 计数正确', () => {
  const g = emptyGame();
  const powers = [0.2, 0.32, 0.44, 0.56, 0.68, 0.8, 0.92, 1];
  const aims = [-0.5, -0.35, -0.2, -0.05, 0.1, 0.25, 0.4, 0.5];
  for (let i = 0; i < 12; i++) {
    const s = g.shoot(aims[i % aims.length], powers[i % powers.length], 'b');
    assert.ok(s, `第 ${i + 1} 发黑子应能射出`);
    landAll(g);
    g.resolve();
  }
  for (let i = 0; i < 12; i++) {
    const s = g.shoot(aims[i % aims.length], powers[i % powers.length], 'w');
    assert.ok(s, `第 ${i + 1} 发白子应能射出`);
    landAll(g);
    g.resolve();
  }
  const c = g.count();
  assert.equal(c.over, true);
  assert.equal(c.bShots, 0);
  assert.equal(c.wShots, 0);
  const total = c.b + c.w + c.off;
  assert.equal(total, g.stones().length);
});

test('飞行确定：同初速两次模拟落点一致', () => {
  const a = emptyGame();
  const b = emptyGame();
  const sa = a.shoot(0.2, 0.45, 'b');
  const sb = b.shoot(0.2, 0.45, 'b');
  landAll(a);
  landAll(b);
  assert.ok(Math.abs(sa.x - sb.x) < 1e-9);
  assert.ok(Math.abs(sa.z - sb.z) < 1e-9);
  assert.equal(sa.on, sb.on);
});

test('常量：CAPTURE_EPS 在半子宽量级，棋盘半宽合理', () => {
  assert.ok(CAPTURE_EPS > 0.1 && CAPTURE_EPS < 1);
  assert.ok(BOARD_HALF >= 3 && BOARD_HALF <= 8);
});
