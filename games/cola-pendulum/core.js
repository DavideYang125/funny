// games/cola-pendulum/core.js — 三重摆物理 + 喷射积分（纯逻辑，零依赖）
// 不 import three、不引用 document/window，可直接在 Node 中测试。

// 高度 → 景致：渲染层按当前高度查表换景
export const HEIGHT_STEPS = [
  [20, 'grass'],
  [500, 'birds'],
  [3000, 'clouds'],
  [10000, 'plane'],
  [30000, 'balloon'],
  [100000, 'space'],
];

// 松手后的计分窗口（spec 钉死：这 5 秒内玩家输入必须被忽略）
export const WINDOW_SECONDS = 5;

const SUBSTEP = 1 / 240; // 固定步长积分
const G = 9.8;
const LINK = [0.55, 0.45, 0.38]; // 三节杆长
const COUPLE = 30; // 杆间角度耦合（弹簧刚度）
const COUPLE_DAMP = 0.5; // 杆间速度耦合
const DAMP = 0.15; // 空气阻尼
const MAX_OMEGA = 40; // 角速度上限（防数值爆炸）
const REF = 12; // 烈度→高度的对数尺度（中等烈度≈2000m）
const MIN_HEIGHT = 20;
const MAX_DRAG = 0.02; // 拖拽灵敏度：像素 → 角速度增量
const VIGOR_SCALE = 0.008; // 拖拽总行程 → 初始烈度（认真甩几千像素 ≈ 几十到 200km）
const VIGOR_MAX = 50; // 拖拽折算的烈度上限（摆动物理仍可继续累加）

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function createPendulum() {
  // 角度相对竖直方向；初始微微弯曲，像被挂住的摆
  const angles = [0.12, 0.25, 0.38];
  const omegas = [0, 0, 0];

  let state = 'idle'; // 'idle' | 'drag' | 'swing' | 'launched'
  let intensity = 0; // 烈度累积（swing 期间 |ω| 的时间积分）
  let dragVigor = 0; // 拖拽总行程：来回甩也计入能量（否则正反角速度会抵消）
  let swingTime = 0;
  let windowOpen = false;
  let acc = 0; // 未消化的 dt
  let flight = null; // { y, vy }

  function integrate(h) {
    const alpha = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      let a = -(G / LINK[i]) * Math.sin(angles[i]);
      if (i > 0) {
        a += COUPLE * (angles[i - 1] - angles[i]);
        a += COUPLE_DAMP * (omegas[i - 1] - omegas[i]);
      }
      if (i < 2) {
        a += COUPLE * (angles[i + 1] - angles[i]);
        a += COUPLE_DAMP * (omegas[i + 1] - omegas[i]);
      }
      a -= DAMP * omegas[i];
      alpha[i] = a;
    }
    for (let i = 0; i < 3; i++) {
      omegas[i] = clamp(omegas[i] + alpha[i] * h, -MAX_OMEGA, MAX_OMEGA);
      angles[i] += omegas[i] * h;
    }
  }

  function substep(h) {
    if (state === 'drag') {
      integrate(h); // 拖拽期间也要让摆锤跟着动（激励来自 drag()，不计烈度）
    } else if (state === 'swing') {
      integrate(h);
      if (windowOpen) {
        const speed = (Math.abs(omegas[0]) + Math.abs(omegas[1]) + Math.abs(omegas[2])) / 3;
        intensity += speed * h;
        swingTime += h;
        if (swingTime >= WINDOW_SECONDS) windowOpen = false;
      }
    } else if (state === 'launched' && flight) {
      // 瓶子上升：核心只负责"飞多高"的抛物线，视觉由渲染层放大
      flight.y += flight.vy * h;
      flight.vy -= G * h;
    }
  }

  return {
    get state() { return state; },
    get angles() { return angles.slice(); },
    get omegas() { return omegas.slice(); },
    get height() { return flight ? flight.y : 0; },
    get velocity() { return flight ? flight.vy : 0; },

    // 拖拽末端：只在松手前有效（swing 开始后输入全部忽略）
    drag(dx, dy) {
      if (state === 'launched') return;
      if (state === 'swing') return; // 5 秒窗口内（及之后）玩家输入一律忽略
      if (state === 'idle') state = 'drag';
      if (state !== 'drag') return;
      dragVigor += Math.abs(dx) + Math.abs(dy) * 0.5;
      // 屏幕水平位移转化为末端杆的角速度；竖向位移略作辅助
      omegas[2] = clamp(omegas[2] + dx * MAX_DRAG + dy * MAX_DRAG * 0.25, -MAX_OMEGA, MAX_OMEGA);
      // 甩动会带动上两节，形成"整体甩起来"的观感
      omegas[1] = clamp(omegas[1] + dx * MAX_DRAG * 0.35, -MAX_OMEGA, MAX_OMEGA);
      omegas[0] = clamp(omegas[0] + dx * MAX_DRAG * 0.12, -MAX_OMEGA, MAX_OMEGA);
    },

    // 松手 → 进入 5 秒计分窗口
    release() {
      if (state !== 'drag') return;
      state = 'swing';
      // 松手瞬间把"甩动总幅度"折算成初始烈度：想蓄多久蓄多久，甩得越多飞得越高
      intensity += Math.min(VIGOR_MAX, dragVigor * VIGOR_SCALE);
      dragVigor = 0;
      swingTime = 0;
      windowOpen = true;
      acc = 0;
    },

    step(dt) {
      if (!(dt > 0)) return;
      if (dt > 0.25) dt = 0.25; // 切后台回来不追帧
      acc += dt;
      while (acc >= SUBSTEP) {
        substep(SUBSTEP);
        acc -= SUBSTEP;
      }
    },

    accumulated() { return intensity; },

    // 计分窗口是否还开着（渲染层据此决定何时自动 launch）
    canLaunch() { return state === 'swing' && !windowOpen; },

    // 烈度 → 高度：20m 起步，对数增长，不设上限
    launch() {
      const height = MIN_HEIGHT * Math.pow(10, intensity / REF);
      flight = { y: 0, vy: Math.sqrt(2 * G * height) };
      state = 'launched';
      windowOpen = false;
      return { vy: flight.vy, height };
    },
  };
}
