import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlass, dropRadius } from './core.js';

const det = () => 0.5;
const near = (a, b, eps = 1e-4) => Math.abs(a - b) < eps;

test('开局：满窗起雾，留有旧水痕，底部有积水', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  // det-rng 下所有旧滑痕叠在同一根竖线上：大部分格子满雾，痕上偏薄
  let foggy = 0, n = 0, mn = 9;
  for (let j = 10; j < 70; j += 3) for (let i = 10; i < 54; i += 3) {
    const f = g.fog(i, j);
    n++; mn = Math.min(mn, f);
    if (f > 0.9) foggy++;
  }
  assert.ok(foggy / n > 0.75, `大部分格子应满雾，实际 ${(foggy / n).toFixed(2)}`);
  assert.ok(mn > 0.1, `最薄处也不该被吸干（min=${mn.toFixed(2)}）`);
  assert.ok(g.bottomWater >= 12, '底部轨里应有积水');
});

test('擦拭：圈内雾被擦掉，水被推到圈边', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  // 构造确定状态：全雾（把水痕长回去）
  for (let s = 0; s < 2000; s++) g.refog(0.05);
  const cx = 32, cy = 40, r = 8;
  const before = g.fog(32, 40);
  assert.ok(near(before, 1), '擦前中心应是满雾');
  g.wipe(cx, cy, r, 0, 0);
  assert.ok(g.fog(32, 40) < 0.1, '擦后中心应几乎无雾');
  assert.ok(g.fog(32 + r + 2, 40) > 0.9, '圈外雾不受影响');
  // 推出去的水落在圈边附近（某个邻近格应有可观的水）
  let rimWater = 0;
  for (let j = cy - r - 3; j <= cy + r + 3; j++) for (let i = cx - r - 3; i <= cx + r + 3; i++) {
    const d = Math.hypot(i - cx, j - cy);
    if (d > r && d < r + 3) rimWater += g.water(i, j);
  }
  assert.ok(rimWater > 0.05, '擦痕边缘应堆着被推走的水');
});

test('水守恒（近似）：擦掉的雾折合成水堆在边缘', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  // 清成确定态
  for (let s = 0; s < 3000; s++) { g.refog(0.05); }
  g.wipe(32, 40, 8, 0, 0, 1); // 满强度
  let totalWater = 0;
  for (let j = 0; j < 80; j++) for (let i = 0; i < 64; i++) totalWater += g.water(i, j);
  // 圈内大约 π*64≈201 格，每格雾≈1 折合 FW=0.06 → 约 12 单位水
  assert.ok(totalWater > 8, `总水量应约 12，实际 ${totalWater.toFixed(2)}`);
  assert.ok(totalWater < 18, '总水量不应远超估算');
});

test('呵气：按住处起浓雾（F→1.4），松开后慢慢回落', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  for (let s = 0; s < 2000; s++) g.refog(0.05);
  g.breath(32, 40, 6, 0.5);
  assert.ok(g.fog(32, 40) > 1.15, '呵气中心应超浓');
  for (let s = 0; s < 600; s++) g.refog(0.05); // 30 秒
  const f30 = g.fog(32, 40);
  assert.ok(f30 < 1.25, `呵气雾按设计缓慢回落（1.4→${f30.toFixed(2)}@30s）`);
});

test('重新起雾：呵气波 1.5s 内扫过全窗', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  g.wipe(32, 40, 12, 0, 0);
  assert.ok(g.fog(32, 40) < 0.1);
  g.startReset();
  let running = true, t = 0;
  while (running && t < 3) { running = g.stepReset(1 / 30); t += 1 / 30; }
  assert.equal(running, false, '波应在 1.5s 后结束');
  assert.ok(t <= 1.6, `时长应约 1.5s，实际 ${t.toFixed(2)}`);
  assert.ok(g.fog(32, 40) > 1.2, '原擦痕应被重新呵上浓雾');
});

test('水珠长大：滑过潮湿区会吸收水变重', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  // 在 y≈48-53 铺一层密水（不触发凝珠的密度上限之内），滑珠从上方滑进水摊
  for (let k = 0; k < 216; k++) g.splat(28 + (k % 9), 48 + Math.floor(k / 9) % 6, 0.3);
  g.addDrop(32, 58, 5);
  const d = g.drops[g.drops.length - 1];
  d.mov = true; d.wait = 0;
  for (let s = 0; s < 60; s++) g.stepDrops(1 / 60); // 1 秒：滑进并穿过水摊
  // 滑珠（或与凝珠合并后的那颗）应留在水摊附近且明显变重
  const merged = g.drops.find(x => Math.abs(x.x - 32) < 4 && x.y > 46 && x.y < 56);
  assert.ok(merged && merged.m > 6, `滑过水摊应变重（5 → ${merged && merged.m.toFixed(2)}）`);
  let bandWater = 0;
  for (let j = 46; j < 56; j++) for (let i = 26; i < 40; i++) bandWater += g.water(i, j);
  assert.ok(bandWater < 50, '水摊应被吃掉一大半');
});

test('水珠滑落：够重才动，途中留下水痕，滑到底汇入积水', () => {
  const g = createGlass(48, 96, { rng: det });
  g.init();
  const bw0 = g.bottomWater;
  g.addDrop(24, 88, M_SLIDE_BIG);
  // 手动置为滑动状态
  const d = g.drops[g.drops.length - 1];
  d.mov = true; d.wait = 0;
  let t = 0;
  while (g.drops.includes(d) && t < 10) { g.stepDrops(1 / 60); t += 1 / 60; }
  assert.ok(!g.drops.includes(d), `大水珠应在几秒内滑到底（t=${t.toFixed(2)}）`);
  assert.ok(g.bottomWater > bw0, '底部积水应增加');
  // 沿途应有水痕（被推到格子里的 R）
  let trail = 0;
  for (let j = 50; j < 88; j++) trail += g.water(20, j) + g.water(24, j) + g.water(28, j);
  assert.ok(trail > 0.3, '滑过的地方应留下水痕');
});
const M_SLIDE_BIG = 10;

test('水珠合并：两颗靠近的并成一颗', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  const n0 = g.drops.length;
  g.addDrop(32, 40, 4);
  g.addDrop(33, 41, 4);
  g.stepDrops(1 / 60);
  assert.equal(g.drops.length, n0 + 1, '两颗应合并成一颗');
  const merged = g.drops.find(d => near(d.x, 32.5, 1.5) && near(d.y, 40.5, 1.5));
  assert.ok(merged && merged.m > 7, `合并后质量应约 8，实际 ${merged && merged.m.toFixed(2)}`);
});

test('凝珠：局部堆水超过阈值会凝成大水珠', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  const n0 = g.drops.length;
  for (let k = 0; k < 40; k++) g.splat(32 + (k % 3), 40 + (k % 3), 0.6); // 同一小片堆 24 单位
  for (let s = 0; s < 8; s++) g.stepDrops(1 / 60); // 跨过 %4 检查
  const born = g.drops.length - n0;
  assert.ok(born >= 1, '应凝出至少一颗水珠');
  assert.ok(g.drops.some(d => d.m >= 3), '凝出的珠应有一定质量');
});

test('resize：改尺寸保留画面（按比例重采样）', () => {
  const g = createGlass(64, 80, { rng: det });
  g.init();
  g.wipe(32, 40, 10, 0, 0);
  g.resize(128, 160);
  assert.equal(g.nx, 128);
  assert.ok(g.fog(64, 80) < 0.1, '擦痕位置在重采样后仍在中心');
  assert.ok(g.fog(10, 10) > 0.9, '雾区仍在');
});

test('fieldBytes：输出 RG8 字节且范围合法', () => {
  const g = createGlass(32, 40, { rng: det });
  g.init();
  const b = g.fieldBytes();
  assert.equal(b.length, 32 * 40 * 2);
  assert.ok(b[0] >= 120 && b[0] <= 140, `开局满雾：F≈1 → 字节≈127（init 末尾 refog 归一），实际 ${b[0]}`);
  // 擦痕处应读出低值
  g.wipe(16, 20, 6, 0, 0);
  const b2 = g.fieldBytes();
  const k = (20 * 32 + 16) * 2;
  assert.ok(b2[k] < 40, `擦痕处雾字节应低，实际 ${b2[k]}`);
  for (const v of b) assert.ok(v >= 0 && v <= 255, '字节范围合法');
});

test('dropRadius：质量越大半径越大，物理合理', () => {
  assert.ok(dropRadius(1) < dropRadius(5) && dropRadius(5) < dropRadius(11));
  assert.ok(near(dropRadius(1), 0.95));
});
