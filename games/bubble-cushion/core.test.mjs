// games/bubble-cushion/core.test.mjs — 无限气泡纸核心的 node:test 测试
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { createBubbleSheet, bubbleGeometry, kindOf } = await import('./core.js');

test('bubbleAt 稳定：同坐标两次返回同一气泡，爆掉不会复活', () => {
  const s = createBubbleSheet();
  const b = s.bubbleAt(4, 7);
  assert.equal(s.bubbleAt(4, 7), b);
  s.press(b.x, b.z);
  s.tick(0.2);
  assert.equal(b.state, 'popped');
  assert.equal(s.bubbleAt(4, 7).state, 'popped');
});

test('六角排列：(0,0) 与 (1,0) 的 x 差为 W/2', () => {
  const s = createBubbleSheet();
  const a = s.bubbleAt(0, 0);
  const b = s.bubbleAt(1, 0);
  assert.equal(Math.abs(b.x - a.x), bubbleGeometry.W / 2);
  assert.equal(Math.abs(b.z - a.z), bubbleGeometry.H);
});

test('按压已爆气泡：无事发生且 total 不变', () => {
  const s = createBubbleSheet();
  const b = s.bubbleAt(3, 5);
  s.press(b.x, b.z);
  s.tick(0.2);
  const n = s.total();
  assert.equal(n, 1);
  s.press(b.x, b.z);
  s.tick(0.2);
  assert.equal(s.total(), n);
  assert.equal(b.state, 'popped');
});

test('按压后 0.1 秒内仍是 pressed，tick(0.11) 后爆掉且 total+1', () => {
  const s = createBubbleSheet();
  const b = s.bubbleAt(0, 2);
  s.press(b.x, b.z);
  assert.equal(b.state, 'pressed');
  s.tick(0.05);
  assert.equal(b.state, 'pressed');
  assert.equal(s.total(), 0);
  s.tick(0.06);
  assert.equal(b.state, 'popped');
  assert.equal(s.total(), 1);
});

test('彩蛋 hash：kindOf(0,0) 为 heart，普通格子为 normal', () => {
  // h = (0*73856093) ^ (0*19349663) = 0 → 命中 %1000===0，再分半 → heart
  assert.equal(kindOf(0, 0), 'heart');
  assert.equal(kindOf(1, 1), 'normal');
  assert.ok(['normal', 'heart', 'star'].includes(kindOf(7, 9)));
});

test('forEachVisible 遍历指定范围全部气泡且不重复', () => {
  const s = createBubbleSheet();
  const seen = new Set();
  let count = 0;
  s.forEachVisible(-2, 2, -3, 3, (r, c, b) => {
    const key = `${r},${c}`;
    assert.ok(!seen.has(key), `重复遍历 ${key}`);
    seen.add(key);
    count++;
    assert.equal(b.r, r);
    assert.equal(b.c, c);
  });
  assert.equal(count, 5 * 7);
  assert.equal(seen.size, 5 * 7);
});

test('press 空白处不命中任何气泡', () => {
  const s = createBubbleSheet();
  // 六角网格三个气泡围成的三角形中心（到三个圆心都最远）
  const a = s.bubbleAt(0, 0);
  assert.equal(s.press(a.x + bubbleGeometry.W / 2, a.z + bubbleGeometry.H / 3), null);
  assert.equal(s.total(), 0);
});
