// games/robo-soccer/robot.test.mjs — 双足控制器测试（Node + 自托管 rapier WASM）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRobot, ROBOT_GROUPS, SIM_DT } from './robot.js';

const R = (await import('../../vendor/rapier/rapier.es.js')).default;
await R.init();

function makeWorld() {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = SIM_DT;
  world.createCollider(R.ColliderDesc.cuboid(30, 0.5, 30).setTranslation(0, -0.5, 0)
    .setFriction(1.0).setCollisionGroups(ROBOT_GROUPS.GROUND));
  const events = new R.EventQueue(true);
  return { world, events };
}
function makeBall(world, x = 3, z = 3) {
  const body = world.createRigidBody(R.RigidBodyDesc.dynamic()
    .setTranslation(x, 0.26, z).setLinearDamping(0.3).setAngularDamping(0.05).setCcdEnabled(true));
  const collider = world.createCollider(R.ColliderDesc.ball(0.26).setMass(0.7)
    .setRestitution(0.55).setFriction(0.7).setCollisionGroups(ROBOT_GROUPS.BALL), body);
  return { body, collider, mass: 0.7 };
}
function run(world, events, sims, seconds, each) {
  const n = Math.round(seconds / SIM_DT);
  for (let i = 0; i < n; i++) {
    if (each) each(i);
    for (const s of sims) s.pre();
    world.step(events);
    const ev = [];
    events.drainCollisionEvents((h1, h2, started) => ev.push([h1, h2, started]));
    for (const s of sims) s.post(ev);
  }
}
const pos = (sim, name) => sim.parts[name].body.translation();

test('机器人原地能站稳', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world);
  const sim = createRobot(R, { world, balls: [ball] });
  let minY = 9, maxY = 0, maxTilt = 0, fell = 0;
  sim.onFall = () => fell++;
  run(world, events, [sim], 4, () => {
    const p = pos(sim, 'pelvis');
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    maxTilt = Math.max(maxTilt, sim.tilt);
  });
  assert.equal(fell, 0, `摔了 ${fell} 次`);
  assert.ok(minY > 0.72, `骨盆最低 ${minY.toFixed(2)}m`);
  assert.ok(maxY < 1.08, `骨盆最高 ${maxY.toFixed(2)}m`);
  assert.ok(maxTilt < 0.55, `最大倾角 ${maxTilt.toFixed(2)}`);
  assert.equal(sim.state, 'stand');
});

test('机器人能向前走', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world, 5, 5);
  const sim = createRobot(R, { world, balls: [ball], faceWalk: true });
  const p0 = pos(sim, 'pelvis');
  let fell = 0, maxTilt = 0;
  sim.onFall = () => fell++;
  run(world, events, [sim], 8, () => {
    sim.walk = { x: 0, z: 1 };
    maxTilt = Math.max(maxTilt, sim.tilt);
  });
  const p1 = pos(sim, 'pelvis');
  assert.ok(p1.z - p0.z > 2.2, `8 秒只走了 ${(p1.z - p0.z).toFixed(2)}m`);
  assert.ok(Math.abs(p1.x - p0.x) < 0.6, `横向跑偏 ${(p1.x - p0.x).toFixed(2)}m`);
  assert.equal(fell, 0, `摔了 ${fell} 次`);
  assert.equal(sim.state, 'stand');
  assert.ok(Number.isFinite(p1.x + p1.y + p1.z));
});

test('机器人能边走边转向', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world, 5, -5);
  const sim = createRobot(R, { world, balls: [ball], faceWalk: true });
  const p0 = pos(sim, 'pelvis');
  run(world, events, [sim], 8, () => { sim.walk = { x: 1, z: 0 }; });
  const p1 = pos(sim, 'pelvis');
  assert.ok(p1.x - p0.x > 1.6, `8 秒只向 +x 走了 ${(p1.x - p0.x).toFixed(2)}m`);
  const e = Math.atan2(Math.sin(sim.yaw - Math.PI / 2), Math.cos(sim.yaw - Math.PI / 2));
  assert.ok(Math.abs(e) < 0.5, `朝向偏差 ${e.toFixed(2)}`);
  assert.equal(sim.state, 'stand');
});

test('摔倒了能自己爬起来', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world, 4, 4);
  const sim = createRobot(R, { world, balls: [ball] });
  run(world, events, [sim], 1.5); // 先站稳
  sim.knockDown();                 // 再挨一记横向爆冲（模拟进球爆炸）
  for (const p of sim.partList) if (!p.ghost) p.body.applyImpulse({ x: 28, y: 8, z: -10 }, true);
  run(world, events, [sim], 0.6);
  const low = pos(sim, 'torso').y;
  assert.ok(low < 0.6, `击倒后躯干还悬在 ${low.toFixed(2)}m`);
  run(world, events, [sim], 14);
  const p = pos(sim, 'pelvis');
  assert.equal(sim.state, 'stand', `14 秒后状态 ${sim.state}`);
  assert.ok(p.y > 0.78, `起身后骨盆高度 ${p.y.toFixed(2)}`);
  assert.ok(sim.tilt < 0.35, `起身后倾角 ${sim.tilt.toFixed(2)}`);
});

test('能在站定后起脚踢球', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world, 0, 0.38); // 机器人面朝 +z，球在正前方
  const sim = createRobot(R, { world, balls: [ball], faceWalk: true });
  run(world, events, [sim], 1.2);
  let kicked = false, minDist = 9;
  sim.kickReq = { foot: 'L', t: sim.time };
  run(world, events, [sim], 1.8, () => {
    // 复刻主程序的踢球辅助：击打窗口内脚在球旁 → 给球速度
    if (!kicked && sim.striking) {
      const f = pos(sim, 'footL'), b = ball.body.translation();
      const ahead = b.z - f.z, sideD = b.x - f.x;
      minDist = Math.min(minDist, Math.hypot(b.x - f.x, b.z - f.z));
      if (ahead > -0.1 && ahead < 0.5 && Math.abs(sideD) < 0.34 && b.y < 0.65) {
        kicked = true;
        ball.body.setLinvel({ x: 0, y: 1.0, z: 8 }, true);
      }
    }
  });
  assert.ok(kicked, `击打窗口没够到球（最近 ${minDist.toFixed(2)}m）`);
  const b1 = ball.body.translation();
  assert.ok(b1.z > 2.0, `球只到 z=${b1.z.toFixed(2)}`);
  assert.equal(sim.state, 'stand', '踢完还能站稳');
});

test('双机器人同场互不干扰', () => {
  const { world, events } = makeWorld();
  const ball = makeBall(world, 0, 0);
  const a = createRobot(R, { world, balls: [ball], faceWalk: true, bit: 0x2 });
  const b = createRobot(R, { world, balls: [ball], faceWalk: true, bit: 0x8, x: 0, z: -3, yaw: Math.PI });
  run(world, events, [a, b], 6, () => {
    a.walk = { x: 0, z: 1 }; b.walk = { x: 0, z: -1 };
  });
  for (const s of [a, b]) for (const p of s.partList) {
    const t = p.body.translation();
    assert.ok(Number.isFinite(t.x + t.y + t.z), `${p.name} 位置出现 NaN`);
  }
  const bt = ball.body.translation();
  assert.ok(Number.isFinite(bt.x + bt.y + bt.z), '球位置出现 NaN');
});
