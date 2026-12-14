// common.js — 趣玩小频道全站公共层
// i18n（zh/en）+ localStorage 封装 + 游戏页页头 + Web Audio 骨架。
// 约定：核心纯逻辑不依赖 DOM，可在 Node 中安全 import（测试用）。

// ---------- 语言自动检测（纯函数） ----------
export function autoLang(languages) {
  const list = (languages && languages.length) ? languages : [];
  for (const l of list) {
    const c = String(l).toLowerCase().slice(0, 2);
    if (c === 'zh') return 'zh';
    if (c === 'en') return 'en';
  }
  return 'zh'; // spec：都不匹配回落中文
}

// ---------- localStorage 封装（禁用时静默降级） ----------
export function makeStore(prefix) {
  const key = k => prefix ? `${prefix}:${k}` : k; // 无前缀 = 全站共用键（如 lang）
  const has = () => {
    try { return typeof localStorage !== 'undefined' && localStorage !== null; }
    catch { return false; }
  };
  return {
    get(k, d) {
      try {
        if (!has()) return d;
        const v = localStorage.getItem(key(k));
        return v === null ? d : JSON.parse(v);
      } catch { return d; }
    },
    set(k, v) {
      try { if (has()) localStorage.setItem(key(k), JSON.stringify(v)); } catch { /* 静默 */ }
    },
  };
}

// 全站共用的语言键（不带前缀，切一次全站生效）
const globalStore = makeStore('');

// 当前页的 i18n 实例（renderHeader 在 initI18n 之后调用时用它接线）
let activeI18n = null;

// ---------- 全站词条 ----------
export const SITE_DICT = {
  zh: {
    'site.title': '趣玩小频道',
    'site.sub': '软软糯糯的解压小游戏，点开就玩',
    'site.list': '游戏一览',
    'site.count': n => `${n} 个`,
    'nav.back': '← 返回首页',
    back: '← 返回首页',
    'nav.sound': '音效',
    'game.cola-pendulum': '可乐摆锤',
    'game.cola-pendulum.desc': '甩起三重摆，把可乐喷上太空比高度',
    'game.bubble-cushion': '无限气泡膜',
    'game.bubble-cushion.desc': '捏不完的气泡包装纸，一个一个啵',
    'game.cat-knead': '小猫揉面包',
    'game.cat-knead.desc': '猫爪踩奶揉面团，揉好烤成香面包',
    'game.kinda-reversi': '弹弓黑白棋',
    'game.kinda-reversi.desc': '用弹弓打棋子的黑白棋，对战一只猫',
    'game.kumori-glass': '起雾玻璃',
    'game.kumori-glass.desc': '擦开雾气看雪夜，呵口气再画一笔',
    'game.robo-soccer': '机器人足球',
    'game.robo-soccer.desc': '两只摇晃的双足机器人，60 秒对抗赛',
  },
  en: {
    'site.title': 'Fun Games Channel',
    'site.sub': 'Squishy little stress-relief games, play instantly',
    'site.list': 'Games',
    'site.count': n => `${n} game${n === 1 ? '' : 's'}`,
    'nav.back': '← Back to top',
    back: '← Back',
    'nav.sound': 'Sound',
    'game.cola-pendulum': 'Cola Pendulum',
    'game.cola-pendulum.desc': 'Swing the triple pendulum and blast a cola bottle into space',
    'game.bubble-cushion': 'Endless Bubble Wrap',
    'game.bubble-cushion.desc': 'Infinite bubble wrap — pop pop pop forever',
    'game.cat-knead': 'Kneading Cat',
    'game.cat-knead.desc': 'Knead dough with cat paws, then bake it into bread',
    'game.kinda-reversi': 'Kinda Reversi',
    'game.kinda-reversi.desc': 'Reversi with a slingshot, no squares — versus a cat',
    'game.kumori-glass': 'Foggy Window',
    'game.kumori-glass.desc': 'Wipe the fog off a snowy night window; breathe to fog it again',
    'game.robo-soccer': 'Robo Soccer',
    'game.robo-soccer.desc': 'Two wobbly bipedal robots, a 60-second showdown',
  },
};

// ---------- i18n 初始化 ----------
// 每页把「全站词条 + 该页自己的词条」合并后传入。
// dict: { zh: {...}, en: {...} }，值可以是字符串或 (...args) => string。
// 返回 { t, lang, setLang }。
export function initI18n(dict) {
  const merged = { zh: { ...SITE_DICT.zh, ...dict.zh }, en: { ...SITE_DICT.en, ...dict.en } };
  const stored = globalStore.get('lang', null);
  let lang = (stored === 'zh' || stored === 'en')
    ? stored
    : autoLang(typeof navigator !== 'undefined' ? navigator.languages : []);

  const t = (key, ...args) => {
    const v = merged[lang][key];
    if (typeof v === 'function') return v(...args);
    return v !== undefined ? v : key;
  };

  const applyDOM = () => {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i18n]').forEach(el => {
      el.textContent = t(el.dataset.i18n);
    });
  };

  const setLang = (l) => {
    if (l !== 'zh' && l !== 'en') return;
    lang = l;
    globalStore.set('lang', l);
    if (typeof document !== 'undefined') {
      applyDOM();
      document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
    }
  };

  const api = { t, setLang, get lang() { return lang; } };
  activeI18n = api;

  if (typeof document !== 'undefined') {
    applyDOM();
    // 页头/游戏页共用的语言下拉绑定（renderHeader 先创建时也不重复绑）
    document.querySelectorAll('#lang').forEach(sel => {
      sel.value = lang;
      if (sel.dataset.i18nBound) return;
      sel.dataset.i18nBound = '1';
      sel.addEventListener('change', () => setLang(sel.value));
    });
  }

  return api;
}

// ---------- 游戏页页头 ----------
// 注入：返回首页链接 + 音效开关 + 语言下拉（zh/en）。
// opts: { prefix }（音效开关存 <prefix>:sound）
export function renderHeader({ prefix }) {
  if (typeof document === 'undefined') return null;
  const store = makeStore(prefix);

  const bar = document.createElement('header');
  bar.className = 'game-head';
  bar.innerHTML = `
    <a id="back" class="pill" href="../../" data-i18n="back"></a>
    <div class="hbtns">
      <button id="sound" class="pill" aria-label="sound"></button>
      <select id="lang" class="pill" aria-label="Language">
        <option value="zh">中文</option>
        <option value="en">English</option>
      </select>
    </div>`;
  document.body.prepend(bar);

  // 页头可能在 initI18n 之前或之后创建：两种顺序都接上语言与文案
  const sel = bar.querySelector('#lang');
  const back = bar.querySelector('#back');
  if (activeI18n) {
    back.textContent = activeI18n.t('back');
    sel.value = activeI18n.lang;
  }
  sel.dataset.i18nBound = '1';
  sel.addEventListener('change', () => {
    if (activeI18n) activeI18n.setLang(sel.value);
  });

  // 音效开关状态在模块级共享（makeAudio 读取同一键）
  let soundOn = store.get('sound', true);
  const upd = () => {
    const btn = bar.querySelector('#sound');
    btn.textContent = soundOn ? '🔊' : '🔇';
    btn.setAttribute('aria-pressed', soundOn);
    btn.setAttribute('aria-label', activeI18n ? activeI18n.t('nav.sound') : 'Sound');
  };
  bar.querySelector('#sound').addEventListener('click', () => {
    soundOn = !soundOn;
    store.set('sound', soundOn);
    upd();
  });
  upd();

  document.addEventListener('langchange', upd);

  return { el: bar, isSoundOn: () => store.get('sound', true) };
}

// ---------- Web Audio 骨架 ----------
// 各游戏用 registerSounds(sounds) 注册合成器表：{ name: (ctx, dest, opts) => void }
// play(name, opts)：声音开关关闭时静默跳过；AudioContext suspended 时先尝试 resume（需在手势后）。
// 部分老 WebView（如 Via 等轻量浏览器的内核）的 AudioContext 永远唤不醒：
// 检测到后自动切换到 HTML5 兜底——用 OfflineAudioContext 把音效离线渲染成 WAV，<audio> 播放。

// 尾部静音裁剪（离线渲染出的 WAV 用）：去掉渲染尾部的数字零，留一点呼吸
export function trimTail(samples, threshold = 0.0015, pad = 900) {
  let last = -1;
  for (let i = samples.length - 1; i >= 0; i--) {
    if (Math.abs(samples[i]) > threshold) { last = i; break; }
  }
  const end = Math.min(samples.length, last + 1 + pad);
  return samples.slice(0, Math.max(0, end));
}

// 单声道 Float32 → 16-bit PCM WAV（供 HTML5 兜底播放）
export function encodeWav(samples, sampleRate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return buf;
}

export function makeAudio(prefix) {
  const store = makeStore(prefix);
  const synth = {}; // name => (ctx, dest, opts) => void
  let ctx = null;
  let unlocked = false;
  let mode = 'auto'; // auto → webaudio | html5（AudioContext 唤不醒时兜底）
  let sawGesture = false;
  let gestureAt = 0;

  // 手机静音开关绕过（原站同款手法）：
  // iOS 的硬件静音拨片会把 Web Audio 一起静音，需要把页面的音频会话标记成「播放类」。
  function unmuteIOS() {
    // 新 Safari：AudioSession API，声明自己是播放类内容，静音键不再屏蔽
    try {
      if (navigator.audioSession) { navigator.audioSession.type = 'playback'; return; }
    } catch { /* 忽略 */ }
    // 旧系统：循环播放一段 0.1s 的无声 WAV，把音频会话切到播放模式（触屏设备才需要）
    try {
      if (!matchMedia('(pointer: coarse)').matches) return;
      const n = 4410, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
      const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
      w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt ');
      v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
      w(36, 'data'); v.setUint32(40, n * 2, true);
      const a = document.createElement('audio');
      a.src = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
      a.loop = true;
      a.setAttribute('playsinline', '');
      a.play().catch(() => {});
    } catch { /* 忽略 */ }
  }

  const ensure = () => {
    if (typeof window === 'undefined') return null;
    if (!unlocked) {
      unlocked = true;
      unmuteIOS();
      // 任何手势都尝试唤醒：不只画布，点按钮/下拉框也能解锁音频
      if (!window.__audioWakeBound) {
        window.__audioWakeBound = true;
        for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click']) {
          addEventListener(ev, () => {
            sawGesture = true;
            gestureAt = performance.now();
            ensure();
          }, { capture: true, passive: true });
        }
      }
    }
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };

  // ---- HTML5 兜底：把音效离线渲染成 WAV，用 <audio> 元素池播放 ----
  const POOL_N = 8;
  const wavCache = new Map(); // name → blob URL
  let pool = null, poolI = 0;

  async function wavFor(name) {
    if (typeof window === 'undefined') return null;
    if (wavCache.has(name)) return wavCache.get(name);
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const fn = synth[name];
    if (!OAC || !fn) return null;
    try {
      const sr = 22050;
      const off = new OAC(1, sr * 8, sr); // 最长渲染 8s，各音效都有限长
      fn(off, off.destination, {});
      const rendered = await off.startRendering();
      const url = URL.createObjectURL(new Blob([encodeWav(trimTail(rendered.getChannelData(0)), sr)], { type: 'audio/wav' }));
      wavCache.set(name, url);
      return url;
    } catch { return null; }
  }

  function playHtml5(name) {
    wavFor(name).then(url => {
      if (!url) return;
      if (!pool) {
        pool = [];
        for (let i = 0; i < POOL_N; i++) pool.push(new Audio());
      }
      const a = pool[poolI++ % POOL_N];
      a.src = url;
      try { a.currentTime = 0; } catch { /* 元数据未就绪时不可 seek，忽略 */ }
      a.play().catch(() => {});
    }).catch(() => {});
  }

  const api = {
    registerSounds(map) { Object.assign(synth, map); },
    ensure,
    play(name, opts) {
      if (!store.get('sound', true)) return;
      if (mode === 'html5') { playHtml5(name); return; }
      const c = ensure();
      if (!c) { mode = 'html5'; playHtml5(name); return; }
      if (c.state !== 'running') {
        // 有过手势却一直唤不醒（老 WebView 的 AudioContext 永远 suspended）→ 永久切 <audio> 兜底
        if (sawGesture && performance.now() - gestureAt > 400) { mode = 'html5'; playHtml5(name); }
        return;
      }
      mode = 'webaudio';
      if (!synth[name]) return;
      try { synth[name](c, c.destination, opts || {}); } catch { /* 音效失败不影响游戏 */ }
    },
    get ctx() { return ctx; },
  };
  // 挂到 window 方便真机排查（手机上无控制台时可用 adb / 远程调试读取）
  if (typeof window !== 'undefined') {
    window.__audio = api;
    api.__debug = {
      get mode() { return mode; },
      setMode(m) { mode = m; },
      wavFor,
    };
  }
  return api;
}

// ---------- 移动端输入卫生 ----------
// 长按不出现放大镜/菜单/选择（游戏页用；触屏才生效）
export function preventLongPressDefaults() {
  if (typeof document === 'undefined') return;
  document.addEventListener('touchstart', e => {
    if (!e.target.closest('a, button, select, input')) e.preventDefault();
  }, { passive: false });
  document.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('selectstart', e => e.preventDefault());
}
