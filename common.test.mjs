// common.test.mjs — common.js 的 node:test 冒烟测试
// Node 环境：无 document、无 localStorage。common.js 必须能在 Node 中安全 import，
// 且纯逻辑部分（makeStore / initI18n 的语言决策）在无 DOM 时照常工作。
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { makeStore, initI18n, autoLang, SITE_DICT, makeAudio } = await import('./common.js');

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
  a.play('x'); // 无声环境下静默跳过，不得抛
  assert.equal(a.ctx, null);
});
