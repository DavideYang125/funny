# 趣玩小频道 · Fun Games Channel

纯静态的浏览器小游戏合集：打开即玩、无需安装。移动端优先，中英双语，深色模式跟随系统。

五个游戏（全部 three.js 3D + Web Audio 程序化音效，无外部 CDN、无音频文件）：

| 游戏 | 玩法 |
| --- | --- |
| **可乐摆锤** Cola Pendulum | 抓住三重摆甩起来，5 秒自由摆动后瓶塞崩飞，把可乐喷上天比高度 |
| **无限气泡膜** Endless Bubble Wrap | 六角排列的无限气泡纸，按下去啵啵响；双指拖动去更远 |
| **小猫揉面包** Kneading Cat | 点哪儿猫爪就按哪儿，面团被揉出爪印、越揉越光滑；烤的就是你揉的那块面团 |
| **弹弓黑白棋** Kinda Reversi | 真实抛物线弹射的黑白棋：棋子全部静止才判定翻面，对战一只会校准力度、抢角、撞飞你棋子的猫 |
| **起雾玻璃** Foggy Window | 雪夜的起雾玻璃：手指擦一擦就透亮，按住不动呵口气，擦掉的水会凝成水珠淌下来 |

## 运行

需要一个静态服务器（ES modules 不能从 `file://` 加载）：

```bash
cd funny
python -m http.server 8000
# 打开 http://localhost:8000/
```

任意静态托管（GitHub Pages、Netlify、Cloudflare Pages、对象存储等）直接上传整个目录即可，无需构建步骤。

## 目录结构

```
funny/
├── index.html                  首页：站名、语言下拉、四个游戏卡片
├── style.css                   全站共享样式（CSS 变量、深色模式、卡片网格、药丸按钮）
├── common.js                   公共层：i18n、localStorage 封装、游戏页页头、Web Audio 骨架
├── common.test.mjs             node:test 测试
├── icon.svg                    站点图标
├── vendor/three/               自托管 three.js r160（+ RoomEnvironment）
├── vendor/rapier/              自托管 rapier3d-compat 0.14（WASM 内嵌，机器人足球用）
└── games/
    └── <slug>/
        ├── index.html          游戏页面壳（内嵌本页双语字典）
        ├── main.js             three.js 场景 / 输入 / 演出
        ├── core.js             纯逻辑（无 DOM、无 three.js，可 Node 测试）
        │                        （robo-soccer 例外：物理控制器在 robot.js，Node 直接跑 rapier 测试）
        ├── core.test.mjs       node:test 测试
        └── icon.svg            游戏图标
```

## 测试

纯逻辑（公共层 + 各游戏 core）用 Node 内置测试运行器：

```bash
node --test common.test.mjs
node --test games/cola-pendulum/core.test.mjs
node --test games/bubble-cushion/core.test.mjs
node --test games/kinda-reversi/core.test.mjs

# 或一次跑全部
node --test "**/*.test.mjs"
```

渲染与手感通过浏览器人工验证（建议同时看桌面与 375×667 移动视口）。

## 技术要点

- **零依赖 / 零构建**：原生 JavaScript ES modules，无框架、无包管理器、无打包产物。
- **three.js 自托管**：`vendor/three/build/three.module.min.js`（r160 官方压缩版，670KB），各页面用相对路径引用 + `modulepreload` 并行预载，不依赖任何 CDN/字体，墙内可访问。
- **音效程序化合成**：Web Audio 即时生成噪声/振荡器（风声、爆泡三层音、猫叫共振峰等），仓库里没有任何音频文件。首次用户手势时解锁 AudioContext。
- **双语**：每页内嵌 `zh` / `en` 字典；`common.js` 的 `initI18n` 负责检测 `navigator.languages`、记忆 `localStorage.lang`、替换所有 `[data-i18n]` 文案并派发 `langchange` 事件。手动切换一次全站生效。
- **存储**：`localStorage`，键名带游戏前缀：`cola-pendulum:best`、`bubble-cushion:total`、`cola-pendulum:sound` 等；全站共用键只有 `lang`。存储被禁用时自动静默降级，游戏照常可玩。
- **分层**：每个游戏的 `core.js` 是纯逻辑（物理积分、状态机、规则、AI），不引用 `document`/`window`/three.js，为将来移植到微信小游戏等无 DOM 运行时留余地；`main.js` 只做渲染与交互。
- **性能**：像素比上限 1.5；静止时不重绘；气泡纸按可见范围惰性生成/回收行；小猫闲置 10 秒后停渲染。

## 添加第 5 个游戏

1. 复制一个 `games/<slug>/` 文件夹，改 `core.js` / `main.js` / `index.html` / `icon.svg`。
2. 首页 `index.html` 的 `<ul class="games">` 里复制一个 `<li>`，更新 `href`、图标路径、`data-i18n` 键。
3. 在 `common.js` 的 `SITE_DICT` 里给新游戏加 `game.<slug>` 和 `game.<slug>.desc` 的 zh/en 词条（或让首页内联字典覆盖）。
4. 按约定加 node 测试（如果新游戏有纯逻辑），跑 `node --test`。

## 范围与后续方向

第一版不含：后端、广告、播放统计、排行榜、网络对战。页面均为纯静态，部署成本极低。
后续若要做排行榜/网络对战，可接 Cloudflare Workers 或 Google Apps Script；黑白棋的网络对战（原站用 PeerJS P2P）因第三方依赖的国内可用性暂缓。
