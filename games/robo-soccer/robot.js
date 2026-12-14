// games/robo-soccer/robot.js — 双足机器人：平衡、行走、转向、踢球、摔倒与起身
// 不依赖 three.js（渲染层只读刚体状态）。设计参考了业界通用的「捕捉点 + 踏步恢复」平衡思路，
// 用 IK 摆腿、电机关节驱动；参数为自调。接口：pre()（出力目标）→ world.step → post(事件)。
// 约定：yaw = 0 时面朝 +z；「左」= 骨盆 +x 侧。

export const ROBOT_GROUPS = { GROUND: (0x1 << 16) | 0xffff, BALL: (0x4 << 16) | 0xffff, ROBOTS: 0x2 | 0x8 | 0x10 | 0x20 };
export const SIM_DT = 1 / 120; // 物理步长，world.timestep 必须与之一致

export function createRobot(R, cfg = {}) {
  const DT = SIM_DT, G = 9.81;
  const world = cfg.world;
  const team = cfg.team || 0;
  const me = cfg.bit || (team ? 0x8 : 0x2);
  const other = ROBOT_GROUPS.ROBOTS & ~me;
  const ROBOT = (me << 16) | 0x1 | 0x4 | other, BALL = ROBOT_GROUPS.BALL, NONE = 0;
  const YAW = cfg.yaw || 0, OX = cfg.x || 0, OZ = cfg.z || 0;
  const cY = Math.cos(YAW), sY = Math.sin(YAW);
  const place = p => [OX + cY * p[0] + sY * p[2], p[1], OZ - sY * p[0] + cY * p[2]];
  const yawQ = { x: 0, y: Math.sin(YAW / 2), z: 0, w: Math.cos(YAW / 2) };

  // ---- 尺寸（米） ----
  const HIP_X = 0.1, HIP_Y = 0.87, KNEE_Y = 0.47, ANKLE_Y = 0.09;
  const L1 = HIP_Y - KNEE_Y, L2 = KNEE_Y - ANKLE_Y;
  const KNOCKOUT = 150;                       // 超过此冲量直接击倒
  const SETTLE_PRE = 0.3, SETTLE_DUR = 0.75;  // 并脚：先移重心再挪脚
  const SETTLE_TOL = 0.05, STEP_H = 0.21, SETTLE_H = 0.08;
  const PELVIS_Y = 0.92, STAND_H = 0.905, SH_X = 0.25, SH_Y = 1.38, ELB_Y = 1.09, NECK_Y = 1.46;

  const parts = {}, partList = [], colliderPart = new Map();
  let totalMass = 0;
  function part(name, shape, pos, mass, opts = {}) {
    const wp = place(pos);
    const b = world.createRigidBody(R.RigidBodyDesc.dynamic()
      .setTranslation(wp[0], wp[1], wp[2]).setRotation(yawQ)
      .setLinearDamping(0.05).setAngularDamping(0.1).setCanSleep(false));
    let cd;
    if (shape[0] === 'box') cd = R.ColliderDesc.cuboid(shape[1], shape[2], shape[3]);
    else if (shape[0] === 'cap') cd = R.ColliderDesc.capsule(shape[1], shape[2]);
    else cd = R.ColliderDesc.ball(shape[1]);
    if (opts.offset) cd.setTranslation(...opts.offset);
    if (opts.ghost) cd.setMassProperties(mass, { x: 0, y: 0, z: 0 }, { x: 0.03, y: 0.03, z: 0.03 }, { x: 0, y: 0, z: 0, w: 1 });
    else cd.setMass(mass);
    cd.setFriction(opts.friction ?? 0.6).setRestitution(0.15)
      .setCollisionGroups(opts.ghost ? NONE : ROBOT).setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
    const c = world.createCollider(cd, b);
    const p = { name, body: b, collider: c, mass, home: pos.slice(), ghost: !!opts.ghost };
    parts[name] = p; partList.push(p); colliderPart.set(c.handle, p);
    totalMass += mass;
    return p;
  }
  part('pelvis', ['box', 0.15, 0.07, 0.1], [0, PELVIS_Y, 0], 7);
  part('waistY', ['ball', 0.03], [0, 0.99, 0], 0.4, { ghost: true });
  part('torso', ['box', 0.19, 0.22, 0.12], [0, 1.22, 0], 11);
  part('head', ['box', 0.15, 0.12, 0.13], [0, 1.6, 0], 3);
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'R' : 'L';
    part('hipY' + k, ['ball', 0.03], [s * HIP_X, HIP_Y, 0], 0.4, { ghost: true });
    part('thigh' + k, ['cap', 0.135, 0.065], [s * HIP_X, (HIP_Y + KNEE_Y) / 2, 0], 4);
    part('shin' + k, ['cap', 0.13, 0.06], [s * HIP_X, (KNEE_Y + ANKLE_Y) / 2, 0], 3);
    part('ankY' + k, ['ball', 0.03], [s * HIP_X, ANKLE_Y, 0], 0.3, { ghost: true });
    part('foot' + k, ['box', 0.07, 0.045, 0.125], [s * HIP_X, 0.045, 0.03], 1.6, { friction: 1.2 });
    part('shY' + k, ['ball', 0.03], [s * SH_X, SH_Y, 0], 0.3, { ghost: true });
    part('upper' + k, ['cap', 0.1, 0.05], [s * SH_X, (SH_Y + ELB_Y) / 2, 0], 2);
    part('fore' + k, ['cap', 0.1, 0.045], [s * SH_X, ELB_Y - 0.15, 0], 1.6);
  }

  // ---- 关节（revolute + 位置电机） ----
  const joints = {};
  function rev(name, a, b, anchor, axis, lo, hi, kp, kd) {
    const A = parts[a], B = parts[b];
    const la = { x: anchor[0] - A.home[0], y: anchor[1] - A.home[1], z: anchor[2] - A.home[2] };
    const lb = { x: anchor[0] - B.home[0], y: anchor[1] - B.home[1], z: anchor[2] - B.home[2] };
    const ax = axis === 'x' ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 };
    const j = world.createImpulseJoint(R.JointData.revolute(la, lb, ax), A.body, B.body, true);
    j.setLimits(lo, hi);
    j.configureMotorModel(R.MotorModel.ForceBased);
    joints[name] = { name, j, kp, kd, target: 0, lo, hi, gain: 1 };
  }
  rev('waistP', 'pelvis', 'waistY', [0, 0.99, 0], 'x', -0.4, 1.3, 900, 40);
  rev('waistR', 'waistY', 'torso', [0, 0.99, 0], 'z', -0.4, 0.4, 900, 40);
  rev('neck', 'torso', 'head', [0, NECK_Y, 0], 'x', -0.5, 0.6, 120, 6);
  for (const s of [-1, 1]) {
    const k = s < 0 ? 'R' : 'L';
    const out = (a, b) => (s > 0 ? [a, b] : [-b, -a]); // 外展方向为正，左右限位镜像
    rev('hipR' + k, 'pelvis', 'hipY' + k, [s * HIP_X, HIP_Y, 0], 'z', ...out(-0.25, 0.7), 1400, 50);
    rev('hipP' + k, 'hipY' + k, 'thigh' + k, [s * HIP_X, HIP_Y, 0], 'x', -1.9, 0.6, 1400, 50);
    rev('knee' + k, 'thigh' + k, 'shin' + k, [s * HIP_X, KNEE_Y, 0], 'x', 0, 2.4, 1200, 40);
    rev('ankP' + k, 'shin' + k, 'ankY' + k, [s * HIP_X, ANKLE_Y, 0], 'x', -0.9, 0.9, 700, 20);
    rev('ankR' + k, 'ankY' + k, 'foot' + k, [s * HIP_X, ANKLE_Y, 0], 'z', -0.45, 0.45, 500, 15);
    rev('shP' + k, 'torso', 'shY' + k, [s * SH_X, SH_Y, 0], 'x', -3.0, 1.0, 140, 6);
    rev('shR' + k, 'shY' + k, 'upper' + k, [s * SH_X, SH_Y, 0], 'z', ...out(-0.1, 2.6), 140, 6);
    rev('elb' + k, 'upper' + k, 'fore' + k, [s * SH_X, ELB_Y, 0], 'x', -2.4, 0, 80, 4);
  }
  const jointList = Object.values(joints);

  // ---- 小工具 ----
  const rotV = (q, v) => {
    const { x, y, z, w } = q;
    const ix = w * v.x + y * v.z - z * v.y, iy = w * v.y + z * v.x - x * v.z, iz = w * v.z + x * v.y - y * v.x;
    const iw = -x * v.x - y * v.y - z * v.z;
    return { x: ix * w + iw * -x + iy * -z - iz * -y, y: iy * w + iw * -y + iz * -x - ix * -z, z: iz * w + iw * -z + ix * -y - iy * -x };
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lift = u => Math.pow(Math.max(0, Math.sin(Math.PI * clamp(u, 0, 1))), 0.6); // 快抬慢放
  const smooth = u => { u = clamp(u, 0, 1); return u * u * (3 - 2 * u); };

  const sim = {
    world, parts, partList, joints, colliderPart, totalMass, DT, team,
    state: 'stand', stateT: 0, tilt: 0, stagger: 0, time: 0, yaw: YAW,
    com: { x: 0, y: 0, z: 0 }, comV: { x: 0, y: 0, z: 0 },
    swing: null, stepCool: 0, settleLeft: 4, postSettle: 0, flap: 0,
    gu: {}, stun: 0, stunK: 0, stunDur: 1, hits: [], balls: cfg.balls || [],
    holdYaw: YAW, faceWalk: !!cfg.faceWalk, faceAuto: cfg.faceAuto ?? true, turnRate: cfg.turnRate ?? 5,
    kickCpF: cfg.kickCpF ?? 0.2, kickSlow: cfg.kickSlow ?? 0.2, kickV: cfg.kickV ?? 0.4,
    kickReq: null, kicking: null, striking: false,
    walk: { x: 0, z: 0 }, walkS: { x: 0, z: 0 },
    walkV: cfg.walkV ?? 1.7, walkA: 3.5, walkMax: 2.2, walkRate: cfg.walkRate ?? 3, sideK: 0.62,
    onStep: null, onFall: null, onGetup: null, onPhase: null, onLand: null,
    walking: 0, lastStep: null, calm: 0,
  };
  const feet = [{ s: -1, k: 'R' }, { s: 1, k: 'L' }];

  function measure() {
    let m = 0, cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
    for (const p of partList) {
      const t = p.body.translation(), v = p.body.linvel(), w = p.mass;
      m += w; cx += t.x * w; cy += t.y * w; cz += t.z * w;
      vx += v.x * w; vy += v.y * w; vz += v.z * w;
    }
    sim.com = { x: cx / m, y: cy / m, z: cz / m };
    sim.comV = { x: vx / m, y: vy / m, z: vz / m };
    const up = rotV(parts.torso.body.rotation(), { x: 0, y: 1, z: 0 });
    sim.tilt = Math.acos(clamp(up.y, -1, 1));
    const pf = rotV(parts.pelvis.body.rotation(), { x: 0, y: 0, z: 1 });
    sim.yaw = Math.atan2(pf.x, pf.z);
    for (const f of feet) {
      const b = parts['foot' + f.k].body, t = b.translation();
      const fu = rotV(b.rotation(), { x: 0, y: 1, z: 0 });
      const a = rotV(b.rotation(), { x: 0, y: ANKLE_Y - 0.045, z: -0.03 }); // 脚踝位置（足中偏跟）
      f.ankle = { x: t.x + a.x, y: t.y + a.y, z: t.z + a.z };
      f.ground = t.y < 0.09 && fu.y > 0.85;
    }
  }

  // 腿 IK：骨盆坐标系下的踝位 → 5 个关节角
  function legIK(k, v, ankPitchAdd = 0, ankRollAdd = 0) {
    const r = Math.atan2(v.x, -v.y);
    const ly = Math.hypot(v.x, v.y), D = clamp(Math.hypot(ly, v.z), 0.25, L1 + L2 - 0.002);
    const knee = Math.PI - Math.acos(clamp((L1 * L1 + L2 * L2 - D * D) / (2 * L1 * L2), -1, 1));
    const beta = Math.acos(clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1));
    const alpha = Math.atan2(v.z, ly);
    const p = -(alpha + beta);
    joints['hipR' + k].target = r;
    joints['hipP' + k].target = p;
    joints['knee' + k].target = knee;
    joints['ankP' + k].target = -(p + knee) + ankPitchAdd;
    joints['ankR' + k].target = -r + ankRollAdd;
  }
  // 骨盆目标位 + 各踝世界坐标 → 两条腿的 IK
  function legsToward(P, yaw, targets) {
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    for (const f of feet) {
      const A = targets[f.k];
      const hx = P.x + c * f.s * HIP_X, hz = P.z - sn * f.s * HIP_X, hy = P.y + (HIP_Y - PELVIS_Y);
      const dx = A.x - hx, dy = A.y - hy, dz = A.z - hz;
      const v = { x: c * dx - sn * dz, y: dy, z: sn * dx + c * dz };
      legIK(f.k, v);
    }
  }
  function setGains(g, legs = g, arms = g) {
    for (const j of jointList) {
      j.gain = /^(hip|knee|ank)/.test(j.name) ? legs : /^(sh|elb)/.test(j.name) ? arms : g;
    }
  }
  // 保持上身朝上的辅助扭矩（起身时才加大）
  function uprightAssist(name, kp, kd, max) {
    const b = parts[name].body, q = b.rotation(), up = rotV(q, { x: 0, y: 1, z: 0 }), w = b.angvel();
    let ax = -up.z, az = up.x;
    const ang = Math.acos(clamp(up.y, -1, 1)), sl = Math.hypot(ax, az) || 1;
    ax /= sl; az /= sl;
    let tx = kp * ang * ax - kd * w.x, tz = kp * ang * az - kd * w.z, ty = -kd * 0.3 * w.y;
    const tl = Math.hypot(tx, tz);
    if (tl > max) { tx *= max / tl; tz *= max / tl; }
    b.applyTorqueImpulse({ x: tx * DT, y: ty * DT, z: tz * DT }, true);
  }
  // 朝目标方向扳正（起身用）
  function orientAssist(name, target, kp, kd, max) {
    const b = parts[name].body, up = rotV(b.rotation(), { x: 0, y: 1, z: 0 }), w = b.angvel();
    let ax = up.y * target.z - up.z * target.y, ay = up.z * target.x - up.x * target.z, az = up.x * target.y - up.y * target.x;
    const sl = Math.hypot(ax, ay, az), ang = Math.atan2(sl, up.x * target.x + up.y * target.y + up.z * target.z);
    if (sl > 1e-6) { ax /= sl; ay /= sl; az /= sl; } else { ax = ay = az = 0; }
    let tx = kp * ang * ax - kd * w.x, ty = kp * ang * ay - kd * w.y, tz = kp * ang * az - kd * w.z;
    const tl = Math.hypot(tx, ty, tz);
    if (tl > max) { tx *= max / tl; ty *= max / tl; tz *= max / tl; }
    b.applyTorqueImpulse({ x: tx * DT, y: ty * DT, z: tz * DT }, true);
  }
  const liftUp = (name, fy) => parts[name].body.applyImpulse({ x: 0, y: fy * DT, z: 0 }, true);
  function setPose(o) {
    for (const k in o) {
      if (joints[k]) joints[k].target = o[k];
      else for (const sd of ['L', 'R']) if (joints[k + sd]) joints[k + sd].target = (/^(shR|hipR|ankR)/.test(k) && sd === 'R' ? -1 : 1) * o[k];
    }
  }
  const ARM_IDLE = { shP: 0.05, shR: 0.12, elb: -0.25 };
  function armPose(shP, shR, elb) {
    for (const k of ['R', 'L']) {
      joints['shP' + k].target = shP;
      joints['shR' + k].target = shR * (k === 'L' ? 1 : -1);
      joints['elb' + k].target = elb;
    }
  }
  // 允许起脚踢吗：没横漂、没前后倾
  const kickOk = (cpF, cpS) => Math.abs(cpS) < 0.07 && cpF > -0.06 && cpF < sim.kickCpF && Math.hypot(sim.comV.x, sim.comV.z) < sim.kickV;
  // 整体绕骨盆竖轴转 d（转向用，避免脚下打结）
  function turnBy(d) {
    const c = Math.cos(d), sn = Math.sin(d), o = parts.pelvis.body.translation();
    const rot = (x, z) => [o.x + c * (x - o.x) + sn * (z - o.z), o.z - sn * (x - o.x) + c * (z - o.z)];
    const q = { x: 0, y: Math.sin(d / 2), z: 0, w: Math.cos(d / 2) };
    for (const p of partList) {
      const b = p.body, t = b.translation(), r = b.rotation(), v = b.linvel(), w = b.angvel();
      const [nx, nz] = rot(t.x, t.z);
      b.setTranslation({ x: nx, y: t.y, z: nz }, false);
      b.setRotation({ x: q.w * r.x + q.y * r.z, y: q.w * r.y + q.y * r.w, z: q.w * r.z - q.y * r.x, w: q.w * r.w - q.y * r.y }, false);
      b.setLinvel({ x: c * v.x + sn * v.z, y: v.y, z: -sn * v.x + c * v.z }, false);
      b.setAngvel({ x: c * w.x + sn * w.z, y: w.y, z: -sn * w.x + c * w.z }, false);
    }
    const sw = sim.swing;
    if (sw) for (const k of ['start', 'target', 'fixed']) if (sw[k]) { const [nx, nz] = rot(sw[k].x, sw[k].z); sw[k] = { ...sw[k], x: nx, z: nz }; }
    if (sw && sw.fx !== undefined) { const fx = sw.fx, fz = sw.fz; sw.fx = c * fx + sn * fz; sw.fz = -sn * fx + c * fz; }
  }
  function setState(s) {
    sim.state = s; sim.stateT = 0;
    if (s !== 'stand') { sim.kicking = null; sim.striking = false; sim.kickReq = null; }
  }

  // ===== 每步控制 =====
  function control() {
    measure();
    const st = sim.state, t = sim.stateT;
    const pel = parts.pelvis.body, pt = pel.translation(), pv = pel.linvel();
    const yaw = sim.yaw, c = Math.cos(yaw), sn = Math.sin(yaw);
    const fwd = { x: sn, z: c }, side = { x: c, z: -sn };
    const FL = feet[1], FR = feet[0];

    if (st === 'stand') {
      sim.stepCool -= DT;
      const Tc = Math.sqrt(0.9 / G); // 特征时间
      // 支撑中心（单脚支撑时在支撑脚上）
      let sx, sz;
      if (sim.swing) {
        const sf = feet.find(f => f !== sim.swing.foot);
        sx = sf.ankle.x; sz = sf.ankle.z;
        if (sim.swing.settle || sim.swing.kick) { const o = -sim.swing.foot.s * 0.05; sx += side.x * o; sz += side.z * o; } // 重心先挪离摆动脚
      } else { sx = (FL.ankle.x + FR.ankle.x) / 2; sz = (FL.ankle.z + FR.ankle.z) / 2; }
      const ex = sim.com.x - sx, ez = sim.com.z - sz;
      const cpx = ex + sim.comV.x * Tc, cpz = ez + sim.comV.z * Tc; // 捕捉点
      // 行走指令平滑（踢球时收油门稳住）
      const W = sim.walkS, kr = Math.min(1, DT * sim.walkRate);
      let wx = sim.walk.x, wz = sim.walk.z;
      if (sim.kickReq || (sim.swing && sim.swing.kick)) {
        const f0 = wx * fwd.x + wz * fwd.z;
        const ff = Math.max(0, f0) * sim.kickSlow;
        wx = fwd.x * ff; wz = fwd.z * ff;
      }
      W.x += (wx - W.x) * kr; W.z += (wz - W.z) * kr;
      if (sim.faceAuto && Math.hypot(sim.walk.x, sim.walk.z) > 0.3 && !sim.kickReq && !(sim.swing && sim.swing.kick)) sim.holdYaw = Math.atan2(sim.walk.x, sim.walk.z);
      let wl = Math.min(1, Math.hypot(W.x, W.z));
      if (sim.faceWalk && sim.holdYaw !== null) {
        const e = Math.atan2(Math.sin(sim.holdYaw - yaw), Math.cos(sim.holdYaw - yaw));
        wl *= Math.max(0.25, Math.cos(Math.min(Math.abs(e), Math.PI / 2)));
      }
      const stunW = sim.stun > 0 ? sim.stunK * sim.stun / sim.stunDur : 0;
      sim.walking = wl > 0.05 ? Math.min(1, (sim.walking || 0) + DT * 4) : Math.max(0, (sim.walking || 0) - DT * 3);
      // 期望速度（侧移步幅受限）
      let vdx = 0, vdz = 0;
      if (wl > 0.05) {
        const ux = W.x / Math.hypot(W.x, W.z), uz = W.z / Math.hypot(W.x, W.z);
        const f = (ux * fwd.x + uz * fwd.z) * sim.walkV * wl;
        const s2 = (ux * side.x + uz * side.z) * sim.walkV * sim.sideK * wl;
        vdx = fwd.x * f + side.x * s2; vdz = fwd.z * f + side.z * s2;
      }
      // 推重心前进（骨盆 60% + 胸 40%）
      if (sim.walking > 0 && stunW < 0.5 && !(sim.swing && sim.swing.kick)) {
        const k = sim.walking * (1 - stunW), Mt = sim.totalMass, A = sim.walkA, AM = sim.walkMax;
        const ax = clamp((vdx - sim.comV.x) * A, -AM, AM) * k, az = clamp((vdz - sim.comV.z) * A, -AM, AM) * k;
        pel.applyImpulse({ x: Mt * ax * 0.6 * DT, y: 0, z: Mt * az * 0.6 * DT }, true);
        parts.torso.body.applyImpulse({ x: Mt * ax * 0.4 * DT, y: 0, z: Mt * az * 0.4 * DT }, true);
      }
      // 原地站立：直接给质心一个阻尼+回中脉冲（走停后/起身后杀掉残余蠕动；靠 IK 硬拉会把脚磨滑）
      if (sim.walking === 0 && stunW < 0.5) {
        const k = 1 - stunW, Mt = sim.totalMass;
        const dx = sim.com.x - sx, dz = sim.com.z - sz;
        pel.applyImpulse({ x: -Mt * (1.6 * sim.comV.x + 2.6 * dx) * k * DT, y: -Mt * 3.0 * pv.y * k * DT, z: -Mt * (1.6 * sim.comV.z + 2.6 * dz) * k * DT }, true);
      }
      // 平衡判定里扣掉行走推进
      const wk = sim.walking * Tc, bpx = cpx - vdx * wk, bpz = cpz - vdz * wk;
      const cpF = cpx * fwd.x + cpz * fwd.z, cpS = cpx * side.x + cpz * side.z;
      const cpLen = Math.hypot(cpx, cpz);
      sim.stagger = clamp(Math.hypot(bpx, bpz) / 0.25, 0, 1);
      sim.cpF = cpF; sim.cpS = cpS;

      // 踏步恢复：捕捉点越界就出脚
      let oF = cpF, oS = cpS;
      sim.postSettle -= DT;
      if (!sim.swing && sim.postSettle > 0) {
        const ax = FR.ankle.x, az = FR.ankle.z, bx = FL.ankle.x - ax, bz = FL.ankle.z - az;
        const Cx = sim.com.x + sim.comV.x * Tc, Cz = sim.com.z + sim.comV.z * Tc;
        const u = clamp(((Cx - ax) * bx + (Cz - az) * bz) / (bx * bx + bz * bz || 1), 0, 1);
        const dx = Cx - (ax + bx * u), dz = Cz - (az + bz * u);
        oF = dx * fwd.x + dz * fwd.z; oS = dx * side.x + dz * side.z;
      }
      if (!sim.swing && sim.stepCool <= 0 && (cpF > 0.09 || cpF < -0.07 || Math.abs(oS) > 0.1)) {
        let foot;
        if (Math.abs(cpS) > Math.abs(cpF) * 0.8) foot = cpS > 0 ? FL : FR;
        else {
          const dl = (FL.ankle.x - sx) * cpx + (FL.ankle.z - sz) * cpz;
          const dr = (FR.ankle.x - sx) * cpx + (FR.ankle.z - sz) * cpz;
          foot = dl < dr ? FL : FR;
        }
        if (sim.lastStep && sim.lastStep.k === foot.k && sim.time - sim.lastStep.t < 0.6) foot = foot === FL ? FR : FL; // 交替
        sim.swing = { foot, u: 0, start: { ...foot.ankle }, dur: 0.3 };
        sim.lastStep = { k: foot.k, t: sim.time };
        sim.settleLeft = 4;
        if (sim.onStep) sim.onStep(foot.k);
      }
      // 静下来就把双脚并回标准位
      sim.calm = Math.hypot(sim.comV.x, sim.comV.z) < 0.1 && cpLen < 0.16 && sim.walking === 0 ? (sim.calm || 0) + DT : 0;
      const ldx = FL.ankle.x - FR.ankle.x, ldz = FL.ankle.z - FR.ankle.z;
      sim.footErr = Math.hypot(ldx * side.x + ldz * side.z - 2 * HIP_X, ldx * fwd.x + ldz * fwd.z);
      if (!sim.swing && sim.calm > 0.3 && sim.settleLeft > 0 && sim.footErr > SETTLE_TOL) {
        const off = g => { const ex = g.ankle.x - pt.x, ez = g.ankle.z - pt.z; return Math.hypot(ex * side.x + ez * side.z - g.s * HIP_X, ex * fwd.x + ez * fwd.z); };
        const f = off(FL) > off(FR) ? FL : FR, o = f === FL ? FR : FL;
        const tgt = { x: o.ankle.x + side.x * f.s * 2 * HIP_X, z: o.ankle.z + side.z * f.s * 2 * HIP_X };
        sim.swing = { foot: f, u: -SETTLE_PRE / SETTLE_DUR, start: { ...f.ankle }, dur: SETTLE_DUR, fixed: tgt, settle: true, prot: true, bias: { x: 0, z: 0 } };
        sim.settleLeft--; sim.calm = 0;
        if (sim.onStep) sim.onStep(f.k);
      }

      // 骨盆目标：向倒向的反侧撑
      const lean = 0.9, lx = clamp(-bpx * lean, -0.1, 0.1), lz = clamp(-bpz * lean, -0.1, 0.1);
      const P = { x: pt.x + lx, y: STAND_H - (sim.swing ? 0.02 : 0), z: pt.z + lz };
      // 单脚支撑且没在走路（并脚/踢球类慢摆腿）：骨盆不许横向越过支撑脚。
      // 压低量要浅、释放要慢——弯膝盖存的势能在猛释放时会把骨盆垂直弹射出去
      if (sim.swing && sim.swing.prot && sim.walking < 0.3) {
        const sf = feet.find(f => f !== sim.swing.foot);
        const sx2 = (P.x - sf.ankle.x) * side.x + (P.z - sf.ankle.z) * side.z;
        if (Math.abs(sx2) > 0.12) { const d = (Math.abs(sx2) - 0.12) * Math.sign(sx2); P.x -= side.x * d; P.z -= side.z * d; }
        const px2 = (pt.x - sf.ankle.x) * side.x + (pt.z - sf.ankle.z) * side.z;
        let yOff = Math.abs(px2) > 0.09 ? Math.min(0.12, (Math.abs(px2) - 0.09) * 1.0) : 0;
        if (sim.swing.settle) yOff = Math.max(yOff, 0.05); // 并脚蹲一点，单脚期更稳
        sim.yProt = yOff > (sim.yProt || 0) ? yOff : Math.max(0, (sim.yProt || 0) - DT * 0.25);
        P.y -= sim.yProt;
      } else sim.yProt = Math.max(0, (sim.yProt || 0) - DT * 0.25);
      const targets = {};
      for (const f of feet) targets[f.k] = { ...f.ankle, y: ANKLE_Y };
      // 并脚途中要走了/开始侧倾 → 改成正常一步（行进或抢救，别让摆动脚被锁死）
      if (sim.swing && sim.swing.settle &&
        (Math.hypot(sim.walk.x, sim.walk.z) > 0.05 || Math.abs(cpS) > 0.13 || cpF < -0.12)) {
        const sw = sim.swing; sw.settle = false; sw.fixed = null; sw.dur = 0.3; sw.u = clamp(sw.u, 0, 0.5);
      }
      // 踢球（0.7s 内有效）
      if (sim.kickReq && sim.time - (sim.kickReq.t ?? (sim.kickReq.t = sim.time)) > 0.7) sim.kickReq = null;
      if (sim.kickReq && (!sim.swing || sim.swing.settle) && kickOk(cpF, cpS)) {
        const f = sim.kickReq.foot === 'L' ? FL : FR;
        sim.swing = { foot: f, kick: true, prot: true, u: -0.32, dur: 0.55, start: { ...f.ankle }, fx: fwd.x, fz: fwd.z };
        sim.kickReq = null; sim.kicking = sim.swing;
        if (sim.onStep) sim.onStep(f.k);
      }
      if (sim.swing && sim.swing.kick) {
        const sw = sim.swing, f = sw.foot;
        sw.u += DT / sw.dur;
        const u = sw.u;
        let a = 0, h = 0;
        if (u < 0) { a = 0; h = 0; }
        else if (u < 0.4) { const v = smooth(u / 0.4); a = -0.16 * v; h = 0.13 * v; }        // 向后拉
        else if (u < 0.62) { const v = (u - 0.4) / 0.22; a = -0.16 + 0.52 * v; h = 0.13 - 0.03 * v; } // 摆动前甩
        else { const v = smooth((u - 0.62) / 0.38); a = 0.36 - 0.14 * v; h = 0.1 * (1 - v); }  // 收腿落地
        sim.striking = u > 0.42 && u < 0.72;
        targets[f.k] = { x: sw.start.x + sw.fx * a, y: ANKLE_Y + h + (u > 0 ? clamp(P.y - pt.y, 0, 0.08) : 0), z: sw.start.z + sw.fz * a };
        if (u > 0.55 && (Math.abs(cpS) > 0.13 || cpF > 0.14 || cpF < -0.1 || u > 1.15)) {
          sim.swing = { foot: f, u: 0.35, start: { ...f.ankle }, dur: 0.28 };
          sim.kicking = null; sim.striking = false; sim.lastStep = { k: f.k, t: sim.time };
        } else if ((u >= 1 && f.ground) || u > 2) {
          sim.swing = null; sim.kicking = null; sim.striking = false; sim.stepCool = 0.1;
          if (sim.onLand) sim.onLand(f.k);
        }
      } else if (sim.swing) {
        const sw = sim.swing, f = sw.foot;
        sw.u += DT / sw.dur;
        const ox = f.s * HIP_X * side.x, oz = f.s * HIP_X * side.z;
        let tx = sim.com.x + sim.comV.x * Tc * 1.15 + ox + vdx * 0.12, tz = sim.com.z + sim.comV.z * Tc * 1.15 + oz + vdz * 0.12;
        const op = feet.find(g => g !== f);
        const rel = (tx - op.ankle.x) * side.x + (tz - op.ankle.z) * side.z; // 不许交叉腿
        if (rel * f.s < 0.14) { const d = 0.14 * f.s - rel; tx += d * side.x; tz += d * side.z; }
        const sdx = tx - op.ankle.x, sdz = tz - op.ankle.z, sl = Math.hypot(sdx, sdz);
        if (sl > 0.55) { tx = op.ankle.x + sdx * 0.55 / sl; tz = op.ankle.z + sdz * 0.55 / sl; }
        if (sw.fixed) sw.target = sw.fixed; else if (sw.u < 0.8) sw.target = { x: tx, z: tz }; // 后段仍追捕捉点
        const u = smooth(sw.u), tg = sw.target;
        const hgt = sw.settle ? SETTLE_H : STEP_H; // 并脚抬得低，走步抬得高
        if (sw.u < 1) targets[f.k] = { x: sw.start.x + (tg.x - sw.start.x) * u, y: ANKLE_Y + hgt * lift(sw.u), z: sw.start.z + (tg.z - sw.start.z) * u };
        else {
          const w = clamp((sw.u - 1) / 0.6, 0, 1); // 落地拖延：目标向髋下收，别死追已飘远的老目标
          targets[f.k] = { x: tg.x + (pt.x + c * f.s * HIP_X - tg.x) * w, y: ANKLE_Y, z: tg.z + (pt.z + fwd.z * 0.05 - tg.z) * w };
        }
        if (!sw.settle && sw.u > 0) targets[f.k].y += clamp(P.y - pt.y, 0, 0.08) * Math.min(1, sw.u * 4);
        if (sw.u >= 1 && f.ground) {
          sim.swing = null; sim.stepCool = sw.settle ? 0.25 : 0.05;
          if (sw.settle) sim.postSettle = 1.0;
          if (sim.onLand) sim.onLand(f.k);
        } else if (sw.u > 2.2) {
          sim.swing = null; sim.stepCool = 0.1;
          if (sim.onLand) sim.onLand(f.k);
        }
      }
      legsToward(P, yaw, targets);
      // 支撑脚脚踝加把劲撑住
      for (const f of feet) {
        if (sim.swing && sim.swing.foot === f) continue;
        joints['ankP' + f.k].target += clamp(cpF * 1.2, -0.25, 0.25);
        joints['ankR' + f.k].target += clamp(-cpS * 2, -0.25, 0.25);
      }
      joints.waistP.target = clamp(-cpF * 0.8, -0.3, 0.4);
      joints.waistR.target = clamp(cpS * 0.8, -0.3, 0.3);
      joints.neck.target = 0;
      // 手臂平衡 + 紊乱扑腾
      const a = sim.stagger;
      armPose(ARM_IDLE.shP + cpF * 1.0, ARM_IDLE.shR + a * 1.3, ARM_IDLE.elb - a * 0.6);
      sim.flap += (((sim.swing && !sim.swing.settle) ? 1 : 0) * 0.6 + a - sim.flap) * Math.min(1, DT * 6);
      if (sim.flap > 0.02) {
        for (const k of ['R', 'L']) {
          const ph = k === 'L' ? 0 : Math.PI, sg = k === 'L' ? 1 : -1;
          joints['shP' + k].target += Math.sin(sim.time * 13 + ph) * 0.7 * sim.flap;
          joints['shR' + k].target += sg * (0.25 + 0.35 * Math.sin(sim.time * 17 + ph * 0.5)) * sim.flap;
          joints['elb' + k].target += -0.4 * sim.flap * (1 + Math.sin(sim.time * 11 + ph));
        }
      }
      // 被撞后的 stun：全身泄力
      const sn2 = sim.stun > 0 ? sim.stunK * Math.pow(sim.stun / sim.stunDur, 0.7) : 0;
      setGains(1 - 0.75 * sn2, 1 - 0.5 * sn2, 1 - 0.85 * sn2);
      uprightAssist('torso', 250 * (1 - sn2), 30 * (1 - sn2), 45 * (1 - sn2));
      uprightAssist('pelvis', 120 * (1 - sn2), 10 * (1 - sn2), 25 * (1 - sn2));
      // 踢球腿加速
      if (sim.swing && sim.swing.kick && sim.swing.u > 0.3) for (const n of ['hipP', 'knee', 'ankP']) joints[n + sim.swing.foot.k].gain *= 1.8;
      // 朝目标朝向转体
      if (sim.holdYaw !== null) {
        let e = sim.holdYaw - yaw; e = Math.atan2(Math.sin(e), Math.cos(e));
        if (sim.faceWalk && sn2 < 0.3) {
          const land = sim.swing && sim.swing.u > 0.6 ? 0.35 : 1;
          const d = clamp(e * 8, -sim.turnRate, sim.turnRate) * DT * land;
          if (Math.abs(d) > 1e-4) turnBy(d);
          e -= d;
        }
        for (const [n, k] of [['pelvis', 0.6], ['torso', 0.4]]) {
          const w = parts[n].body.angvel();
          const T = clamp(70 * clamp(e, -0.25, 0.25) - 10 * w.y, -18, 18) * k * (1 - sn2);
          parts[n].body.applyTorqueImpulse({ x: 0, y: T * DT, z: 0 }, true);
        }
      }
      // 真·摔倒判定：歪了才算；深蹲（踢球蓄力/保护性下蹲）不算
      if (sim.tilt > 0.7 || (pt.y < 0.45 && sim.tilt > 0.35)) { setState('fallen'); sim.swing = null; if (sim.onFall) sim.onFall(); }
    } else if (st === 'fallen') {
      const cg = t < 0.5 ? 0.3 : 0.03; // 刚倒下先瘫软下蹲，落地后彻底放松
      setGains(cg, cg, 0.03);
      for (const j of jointList) j.target = 0;
      for (const k of ['R', 'L']) {
        joints['knee' + k].target = t < 0.5 ? 1.4 : 0.4;
        joints['hipP' + k].target = t < 0.5 ? -0.9 : -0.3;
        joints['elb' + k].target = -0.5;
      }
      const sp = Math.hypot(pv.x, pv.y, pv.z);
      if (t > 2.6 && sp < 0.4) { setState('getup'); if (sim.onGetup) sim.onGetup(); }
    } else if (st === 'getup') {
      // 仰/侧躺 → 翻身 → 俯卧撑 → 跪 → 蹲 → 站
      const tq = parts.torso.body.rotation(), chest = rotV(tq, { x: 0, y: 0, z: 1 }), tup = rotV(tq, { x: 0, y: 1, z: 0 });
      const M = sim.totalMass, gu = sim.gu;
      if (!gu.phase) { gu.phase = chest.y < -0.45 ? 'push' : 'roll'; gu.t = 0; gu.boost = gu.boost || 1; if (sim.onPhase) sim.onPhase(gu.phase); }
      gu.t += DT;
      const go = ph => { if (ph !== gu.phase && sim.onPhase) sim.onPhase(ph); gu.phase = ph; gu.t = 0; };
      const B = gu.boost;
      let hx = tup.x, hz = tup.z; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
      setGains(clamp(sim.stateT / 0.4, 0.03, 1));
      if (gu.phase === 'roll') {
        if (gu.dir === undefined) {
          const lat = rotV(tq, { x: 1, y: 0, z: 0 });
          gu.dir = lat.y > 0 ? 1 : -1;
        }
        const d = gu.dir, up = d > 0 ? 'L' : 'R', dn = d > 0 ? 'R' : 'L';
        setPose({ waistP: 0.3, waistR: 0, neck: 0.3 });
        joints['shP' + up].target = -1.8; joints['shR' + up].target = (up === 'L' ? 1 : -1) * -0.1; joints['elb' + up].target = -0.6;
        joints['shP' + dn].target = -0.3; joints['shR' + dn].target = (dn === 'L' ? 1 : -1) * 0.6; joints['elb' + dn].target = -0.3;
        joints['hipP' + up].target = -1.3; joints['knee' + up].target = 1.6; joints['hipR' + up].target = 0;
        joints['hipP' + dn].target = -0.2; joints['knee' + dn].target = 0.3;
        const w = parts.torso.body.angvel(), spin = w.x * tup.x + w.y * tup.y + w.z * tup.z;
        const T = clamp(70 * B * -d - 12 * spin, -110 * B, 110 * B);
        for (const n of ['torso', 'pelvis']) parts[n].body.applyTorqueImpulse({ x: tup.x * T * DT * (n === 'torso' ? 1 : 0.6), y: tup.y * T * DT * (n === 'torso' ? 1 : 0.6), z: tup.z * T * DT * (n === 'torso' ? 1 : 0.6) }, true);
        if (chest.y < -0.6) go('push');
        if (gu.t > 2.5) { gu.boost = Math.min(3, B + 0.4); gu.dir = -gu.dir; gu.t = 0; }
      } else if (gu.phase === 'push') {
        const u = smooth(gu.t / 0.9);
        setPose({ shP: -1.45, shR: 0.25, elb: -1.7 + 1.55 * smooth((gu.t - 0.3) / 0.6), hipP: -0.1, hipR: 0.05, knee: 0.3, ankP: -0.3, ankR: 0, waistP: 0, waistR: 0, neck: -0.4 });
        const a = 0.45 * u, tgt = { x: hx * Math.cos(a), y: Math.sin(a), z: hz * Math.cos(a) };
        orientAssist('torso', tgt, 260 * B, 30, 90 * B);
        liftUp('torso', M * G * 0.12 * B * u);
        if (gu.t > 0.95 && tup.y > 0.25) go('knees');
        if (gu.t > 2.5) { gu.boost = Math.min(3, B + 0.4); go('push'); }
      } else if (gu.phase === 'knees') {
        const u = smooth(gu.t / 0.7);
        setPose({ shP: -1.35 + 0.3 * u, shR: 0.25, elb: -0.15, hipP: -1.65 * u - 0.1, hipR: 0.08, knee: 0.3 + 1.9 * u, ankP: -0.5, ankR: 0, waistP: 0.25 * u, waistR: 0, neck: -0.3 });
        const a = 0.45 + 0.35 * u, tgt = { x: hx * Math.cos(a), y: Math.sin(a), z: hz * Math.cos(a) };
        orientAssist('torso', tgt, 300 * B, 35, 110 * B);
        liftUp('pelvis', M * G * 0.15 * B * u); liftUp('torso', M * G * 0.15 * B);
        if (gu.t > 0.8) go('squat');
      } else if (gu.phase === 'squat') {
        const u = smooth(gu.t / 0.9);
        if (!gu.stance) gu.stance = { x: (feet[0].ankle.x + feet[1].ankle.x) / 2, z: (feet[0].ankle.z + feet[1].ankle.z) / 2 }; // 锚定双脚实际中点
        const P = { x: gu.stance.x, y: 0.5, z: gu.stance.z }, targets = {};
        for (const f of feet) { targets[f.k] = { x: gu.stance.x + c * f.s * HIP_X + fwd.x * 0.03, y: ANKLE_Y, z: gu.stance.z + fwd.z * 0.03 }; }
        legsToward(P, yaw, targets);
        joints.waistP.target = 0.45 - 0.2 * u; joints.waistR.target = 0; joints.neck.target = 0;
        armPose(-1.3 + 0.4 * u, 0.3, -0.2 - 0.3 * u);
        orientAssist('torso', { x: 0, y: 1, z: 0 }, 420 * B, 45, 150 * B * (0.4 + 0.6 * u));
        orientAssist('pelvis', { x: 0, y: 1, z: 0 }, 250 * B, 25, 90 * B * u);
        const fy = M * (G * 0.3 * B * u + 12 * (0.5 - pt.y) * u - 4 * pv.y);
        pel.applyImpulse({ x: -M * (2 * pv.x + 3 * (pt.x - P.x)) * DT, y: clamp(fy, -150, M * G * 0.6 * B) * DT, z: -M * (2 * pv.z + 3 * (pt.z - P.z)) * DT }, true);
        if (gu.t > 1.0 && sim.tilt < 0.6) go('rise');
        if (gu.t > 3) { gu.boost = Math.min(3, B + 0.4); gu.t = 0; }
      } else if (gu.phase === 'rise') {
        const u = smooth(gu.t / 1.0), h = 0.5 + (STAND_H - 0.5) * u;
        const P = { x: gu.stance?.x ?? pt.x, y: h, z: gu.stance?.z ?? pt.z }, targets = {};
        for (const f of feet) { targets[f.k] = { x: P.x + c * f.s * HIP_X + fwd.x * 0.03, y: ANKLE_Y, z: P.z + fwd.z * 0.03 }; }
        legsToward(P, yaw, targets);
        joints.waistP.target = 0.45 * (1 - u); joints.waistR.target = 0; joints.neck.target = 0;
        armPose(-0.9 * (1 - u) + 0.05, 0.3, -0.3);
        const k = Math.max(0.25, 1 - smooth((gu.t - 0.9) / 0.6)); // 留一点托举，等脚收位
        orientAssist('torso', { x: 0, y: 1, z: 0 }, 400 * B * k, 45 * k, 150 * B * k);
        orientAssist('pelvis', { x: 0, y: 1, z: 0 }, 200 * B * k, 20 * k, 80 * B * k);
        const fy = M * (G * 0.35 * B + 15 * (h - pt.y) - 5 * pv.y) * k;
        pel.applyImpulse({ x: -M * (2 * pv.x + 3 * (pt.x - P.x)) * k * DT, y: clamp(fy, -150, M * G * 0.7 * B) * DT, z: -M * (2 * pv.z + 3 * (pt.z - P.z)) * k * DT }, true);
        let ferr = 0; // 脚还没归位就再等等（托举着让 IK 拉回来）
        for (const f of feet) {
          const A = parts['foot' + f.k].body.translation();
          ferr = Math.max(ferr, Math.hypot(A.x - targets[f.k].x, A.z - targets[f.k].z));
        }
        if (gu.t > 1.5 && sim.tilt < 0.25 && (ferr < 0.06 || gu.t > 2.4)) { setState('stand'); sim.stepCool = 0.2; sim.settleLeft = 4; sim.gu = {}; }
        if (gu.t > 3.5) { gu.boost = Math.min(3, B + 0.4); delete gu.stance; go('squat'); }
      }
      // 中途崩了 → 回躺下重来（加大辅助力度）
      const pup = rotV(pel.rotation(), { x: 0, y: 1, z: 0 }).y;
      const broke = (gu.phase === 'squat' && gu.t > 1.2 && (sim.tilt > 1.35 || pup < 0.35)) || (gu.phase === 'rise' && gu.t > 0.3 && (sim.tilt > 1.0 || pup < 0.5));
      if (broke || sim.stateT > 12) { const bo = Math.min(3, B + 0.3); setState('fallen'); sim.gu = { boost: bo }; if (sim.onFall) sim.onFall(); }
    }

    for (const j of jointList) j.j.configureMotorPosition(j.target, j.kp * j.gain, j.kd * Math.max(j.gain, 0.08));
  }

  // 与对方机器人的碰撞开关（缠住解不开时暂时关掉）
  sim.collideOther = true;
  sim.setCollideOther = on => {
    if (sim.collideOther === on) return;
    sim.collideOther = on;
    const g = on ? ROBOT : (me << 16) | 0x1 | 0x4;
    for (const p of partList) if (!p.ghost) p.collider.setCollisionGroups(g);
  };

  sim.pre = () => {
    control();
    for (const b of sim.balls) b.pv = b.body.linvel();
  };
  sim.post = ev => {
    if (sim.stun > 0) sim.stun = Math.max(0, sim.stun - DT);
    sim.stateT += DT; sim.time += DT;
    sim.hits.length = 0;
    for (const [h1, h2, started] of ev) {
      if (!started) continue;
      const p = colliderPart.get(h1) || colliderPart.get(h2);
      if (!p) continue; // 只记录打在我方零件上的事件；球碰地/墙由主程序自己收集
      const b1 = sim.balls.find(b => b.collider.handle === h1 || b.collider.handle === h2);
      if (!b1) { sim.hits.push({ ball: null, part: p }); continue; }
      sim.hits.push({ ball: b1, part: p });
      const v = p.body.linvel(), pv = b1.pv || v;
      const J = Math.hypot(pv.x - v.x, pv.y - v.y, pv.z - v.z) * b1.mass;
      const k = clamp(J / 40, 0, 1);
      if (J > KNOCKOUT && sim.state !== 'fallen') { setState('fallen'); sim.swing = null; if (sim.onFall) sim.onFall(); }
      if (k > 0.15 && sim.state === 'stand') {
        const s = sim.stun > 0 ? sim.stunK * sim.stun / sim.stunDur : 0;
        sim.stunK = Math.max(s, k); sim.stunDur = 0.3 + 0.3 * k; sim.stun = sim.stunDur;
      }
    }
  };
  sim.knockDown = () => {
    if (sim.state === 'fallen') return;
    setState('fallen'); sim.swing = null; sim.gu = {};
    if (sim.onFall) sim.onFall();
  };
  return sim;
}
