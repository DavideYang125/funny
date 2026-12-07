// games/cola-pendulum/core.test.mjs — 三重摆物理核心的 node:test 测试
// 纯逻辑：不依赖 DOM / three.js。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createPendulum, HEIGHT_STEPS } = await import('./core.js');

const DT = 1 / 60;
const stepFor = (p, seconds) => { for (let t = 0; t < seconds - 1e-9; t += DT) p.step(DT); };

// 造一个"甩到中等烈度"的摆：模拟抓住末端连续拖拽后松手
function makeSwinging(dragAmount = 25, dragCount = 10) {
  const p = createPendulum();
  for (let i = 0; i < dragCount; i++) p.drag(dragAmount, 0);
  p.release();
  return p;
}

test('静止摆 step 若干秒，烈度约为 0', () => {
  const p = createPendulum();
  assert.equal(p.state, 'idle');
  stepFor(p, 3);
  assert.ok(Math.abs(p.accumulated()) < 1e-9, `烈度应为 0，实际 ${p.accumulated()}`);
  assert.equal(p.state, 'idle');
});

test('拖拽松手后进入 swing，5 秒摆动累积显著烈度', () => {
  const p = createPendulum();
  p.drag(25, 0);
  assert.equal(p.state, 'drag');
  p.release();
  assert.equal(p.state, 'swing');
  stepFor(p, 5);
  assert.ok(p.accumulated() > 1, `烈度应显著大于 0，实际 ${p.accumulated()}`);
});

test('5 秒计分窗口结束后烈度冻结，不再增长', () => {
  const p = makeSwinging();
  stepFor(p, 5.2); // 窗口已关闭
  const a1 = p.accumulated();
  stepFor(p, 2);
  const a2 = p.accumulated();
  assert.equal(a2, a1, '窗口关闭后烈度必须冻结');
});

test('launch 的 height 与烈度单调正相关，且不低于 20m', () => {
  const heights = [10, 30, 60].map(amount => {
    const p = makeSwinging(amount, 10);
    stepFor(p, 5);
    const { height } = p.launch();
    return height;
  });
  assert.ok(heights[0] < heights[1], `${heights[0]} 应小于 ${heights[1]}`);
  assert.ok(heights[1] < heights[2], `${heights[1]} 应小于 ${heights[2]}`);
  assert.ok(heights[0] >= 20);
});

test('窗口关闭后 drag() 无效：状态与烈度都不变', () => {
  const p = makeSwinging();
  stepFor(p, 6);
  const before = p.accumulated();
  const stateBefore = p.state;
  p.drag(100, 0);
  p.drag(-80, 40);
  assert.equal(p.accumulated(), before);
  assert.equal(p.state, stateBefore);
  stepFor(p, 1);
  assert.equal(p.accumulated(), before);
});

test('launch 后 step 继续推进不崩溃，且状态为 launched', () => {
  const p = makeSwinging();
  stepFor(p, 5);
  const r = p.launch();
  assert.equal(p.state, 'launched');
  assert.ok(Number.isFinite(r.vy) && Number.isFinite(r.height));
  stepFor(p, 3); // 不得抛错
  assert.equal(p.state, 'launched');
});

test('HEIGHT_STEPS 为有序的高度→景致表', () => {
  assert.ok(Array.isArray(HEIGHT_STEPS) && HEIGHT_STEPS.length >= 4);
  for (let i = 1; i < HEIGHT_STEPS.length; i++) {
    assert.ok(HEIGHT_STEPS[i][0] > HEIGHT_STEPS[i - 1][0], '高度必须递增');
    assert.equal(typeof HEIGHT_STEPS[i][1], 'string');
  }
});
