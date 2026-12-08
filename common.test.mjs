// common.test.mjs — common.js 的 node:test 冒烟测试
// Node 环境：无 document、无 localStorage。common.js 必须能在 Node 中安全 import，
// 且纯逻辑部分（makeStore / initI18n 的语言决策）在无 DOM 时照常工作。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { makeStore, initI18n, autoLang, SITE_DICT, makeAudio, trimTail, encodeWav } = await import('./common.js');

test('makeStore 无 localStorage 环境不抛错，get 返回默认值', () => {
  const s = makeStore('x'); // Node 无 window/localStorage —— 不得抛
  assert.equal(s.get('a', 1), 1);
  s.set('a', 5); // 静默吞掉，不得抛
  assert.equal(s.get('a', 1), 1);
});

test('makeStore 有 localStorage 时 set/get 往返一致', () => {
  // mock 一个全局 localStorage（Node 没有）
  const backing = new Map();
  globalThis.localStorage = {
    getItem: k => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: k => backing.delete(k),
  };
  const s = makeStore('p');
  s.set('num', 42);
  assert.equal(s.get('num', 0), 42);
  s.set('obj', { a: 1 });
  assert.deepEqual(s.get('obj', null), { a: 1 });
  delete globalThis.localStorage;
});

test('makeStore("") 写全站键时不带前缀（lang 键）', () => {
  const backing = new Map();
  globalThis.localStorage = {
    getItem: k => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: k => backing.delete(k),
  };
  const s = makeStore('');
  s.set('lang', 'en');
  assert.equal(backing.get('lang'), '"en"'); // 不得写成 ':lang'
  assert.equal(s.get('lang', null), 'en');
  delete globalThis.localStorage;
});

test('initI18n 浏览器语言不支持时回落 zh', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['fr-FR', 'de'] }, configurable: true });
  const i = initI18n({ zh: { a: '甲' }, en: { a: 'A' } });
  assert.equal(i.lang, 'zh');
  assert.equal(i.t('a'), '甲');
  delete globalThis.navigator; // configurable: true 使 delete 生效
});

test('initI18n t 支持函数词条', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh'] }, configurable: true });
  const i = initI18n({ zh: { n: v => `值${v}` }, en: { n: v => `v${v}` } });
  assert.equal(i.t('n', 7), '值7');
  delete globalThis.navigator; // configurable: true 使 delete 生效
});

test('initI18n zh-CN 优先匹配 zh', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['zh-CN', 'en'] }, configurable: true });
  const i = initI18n({ zh: { a: '甲' }, en: { a: 'A' } });
  assert.equal(i.lang, 'zh');
  delete globalThis.navigator; // configurable: true 使 delete 生效
});

test('initI18n en 优先于列表后方的 zh', () => {
  Object.defineProperty(globalThis, 'navigator', { value: { languages: ['en-US', 'zh'] }, configurable: true });
  const i = initI18n({ zh: { a: '甲' }, en: { a: 'A' } });
  assert.equal(i.lang, 'en');
  delete globalThis.navigator; // configurable: true 使 delete 生效
});

test('autoLang 纯函数可直接测', () => {
  assert.equal(autoLang(['zh-TW']), 'zh');
  assert.equal(autoLang(['en-GB']), 'en');
  assert.equal(autoLang(['ja']), 'zh'); // 不支持的语言回落 zh
  assert.equal(autoLang([]), 'zh');
});

test('SITE_DICT 含全站词条且 zh/en 都有', () => {
  for (const key of ['site.title', 'site.sub', 'site.list', 'nav.back']) {
    assert.ok(key in SITE_DICT.zh, `SITE_DICT.zh 缺 ${key}`);
    assert.ok(key in SITE_DICT.en, `SITE_DICT.en 缺 ${key}`);
  }
});

test('makeAudio 无 window 环境不抛错，ensure/play 静默返回', () => {
  const a = makeAudio('t'); // Node 无 window —— 不得抛
  a.registerSounds({ x: () => {} });
  assert.equal(a.ensure(), null);
  a.play('x'); // 无声环境下静默跳过（内部走 html5 兜底分支，无 window 也不得抛）
  assert.equal(a.ctx, null);
});

test('trimTail 去掉尾部静音并保留呼吸 pad', () => {
  const s = new Float32Array([0, 0.5, 0.3, 0, 0, 0, 0, 0]);
  const t = trimTail(s, 0.0015, 3);
  assert.equal(t.length, 6); // 最后非静音 idx=2 → 2+1+3
  assert.equal(t[1], 0.5);
});

test('trimTail 全静音时返回极短输出', () => {
  const t = trimTail(new Float32Array(10), 0.0015, 2);
  assert.ok(t.length <= 3); // last=-1 → max(0, -1+1+2)=2
});

test('encodeWav 生成合法的 16-bit 单声道 PCM WAV', () => {
  const buf = encodeWav(new Float32Array([0, 0.5, -0.5, 1]), 22050);
  const v = new DataView(buf);
  assert.equal(buf.byteLength, 44 + 4 * 2);
  assert.equal(v.getUint32(0, true), 0x46464952);   // 'RIFF'
  assert.equal(v.getUint32(8, true), 0x45564157);   // 'WAVE'
  assert.equal(v.getUint32(12, true), 0x20746d66);  // 'fmt '
  assert.equal(v.getUint16(20, true), 1);           // PCM
  assert.equal(v.getUint16(22, true), 1);           // 单声道
  assert.equal(v.getUint32(24, true), 22050);       // 采样率
  assert.equal(v.getUint32(28, true), 22050 * 2);   // 字节率
  assert.equal(v.getUint16(32, true), 2);           // 块对齐
  assert.equal(v.getUint16(34, true), 16);           // 位深
  assert.equal(v.getUint32(40, true), 4 * 2);       // data 字节数
  assert.equal(v.getInt16(44 + 2 * 2, true), -0.5 * 0x8000); // 负数采样补码
  assert.equal(v.getInt16(44 + 3 * 2, true), 0x7FFF);         // 削顶到 1.0
});
