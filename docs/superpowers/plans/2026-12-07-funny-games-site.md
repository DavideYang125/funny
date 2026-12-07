# 趣玩小频道（Funny Games）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 构建纯静态浏览器小游戏合集站：首页 + 4 个 three.js 3D 小游戏，中英双语，移动端优先。

**Architecture:** 零构建纯静态站。`common.js` 提供全站公共层（i18n、localStorage、Web Audio 基础、页头 UI）；每个游戏一个文件夹，内部按 `core`（纯逻辑，不碰 DOM/three.js，为微信小游戏移植留路）+ `main`（three.js 渲染与交互）两层拆分。`vendor/three/` 自托管 three.js r160（已完成，RoomEnvironment 的 bare import 已改写为相对路径 `../../build/three.module.js`，站点各页直接相对路径引用，**不需要 importmap**）。

**Tech Stack:** 原生 JS（ES modules）、three.js r160（自托管）、Web Audio API（程序化合成音效）、无字体/CDN 外部依赖、Node 内置 `node:test` 做纯逻辑冒烟测试。

**Spec:** `docs/superpowers/specs/2026-12-07-funny-games-site-design.md`（已批准；执行任务前必读）

## Global Constraints

- 不引入构建工具、包管理器依赖（node_modules 仅 vendor 下载时临时存在，已清理）；代码全部 ES module，`<script type="module">` 加载
- three.js 只从 `vendor/three/` 相对路径引用；**禁止任何外部 CDN/字体**（目标用户在国内）
- 语言只有 `zh`（简体）+ `en`；自动检测顺序 `navigator.languages` 匹配 → 回落 `zh`；手动选择存 localStorage 键 `lang`（全站共用，切一次全站生效）
- 每个游戏的 `core` 文件不得 `import three`、不得引用 `document`/`window`；localStorage 访问收敛在注入的 `store` 对象
- localStorage 键名带游戏前缀（如 `cola-pendulum:best`），全站共用键只有 `lang`
- 移动端第一优先级：触屏单指核心交互；DPR 上限 1.5；静止帧不渲染（节流）；UI 药丸按钮拇指可达
- 所有用户可见文案进 i18n 字典，HTML 里不留裸文案（`lang` 属性除外）
- 测试：纯逻辑（core 层 + common 层）用 `node --test`；渲染/交互用 CDP 浏览器人工验证。每个 core 测试文件可独立运行：`node --test games/<name>/core.test.mjs`
- 提交信息用 conventional commits（feat/fix/test/docs/chore），结尾加 Co-Authored-By 行
- 深色模式跟随 `prefers-color-scheme`，不提供手动切换

## Review Focus

（对照 spec 检查过全部输入类，下列 5 项最可能咬人，每项已挂到所属任务的测试里）

1. **localStorage 被禁用/满**（隐私模式、Safari ITP）→ 游戏必须照常可玩，读写全部 try/catch 吞掉，不许抛错 —— Task 2 测试
2. **Web Audio 需用户手势解锁**（手机浏览器 audio policy）→ 第一次 pointerdown 后 resume，静音开关切到开时若 suspended 先 resume 再响 —— Task 3 CDP 验证
3. **可乐摆锤松手后 5 秒内玩家输入**必须被忽略（spec 钉死的核心规则）→ 测试直接模拟乱序输入序列断言状态不变 —— Task 5 测试
4. **黑白棋"直线夹住"判定**：浮点落点下几乎不可能精确共线 → 判定必须用角度+距离容差（约半子宽），测试用"故意微偏 0.01 格的共线布局"验证能翻 —— Task 8 测试
5. **语言切换后动态生成的文案**（结果面板、计数器、分享按钮）必须即时刷新，不许残留旧语言 —— Task 4 CDP 验证（切到 en 后查结果面板文案）

---

### Task 1: 站点骨架 —— 首页 + 共享样式 + 图标

**Files:**
- Create: `index.html`（首页：站名、语言下拉、4 张游戏卡片）
- Create: `style.css`（全站共享：CSS 变量、深色模式、卡片网格、药丸按钮、游戏页布局）
- Create: `icon.svg`（站点图标：简单几何图形，一个像素笑脸或色块组合）
- Test: 无自动化测试（纯静态视觉页）；CDP 人工验收

**Interfaces:**
- Produces: CSS 变量名 `--bg --card --text --sub --line --accent`（浅/深两套，后续所有页面用这些名字）；药丸按钮类名 `.pill`；游戏卡片类名 `.games`/`.icon`/`.views` 沿用原站命名习惯；`index.html` 引入 `common.js`（Task 2 产出，本任务先用占位注释）
- Produces: 首页卡片结构约定（后续每加一个游戏就复制一个 `<li>`）：`<li data-tags="..."><a class="icon" href="games/<slug>/"><img src="games/<slug>/icon.svg" ...></a><div><a href="games/<slug>/"><span data-i18n="game.<slug>">…</span></a><p data-i18n="game.<slug>.desc">…</p></div></li>`
- Produces: `data-i18n` 属性约定 —— common.js 扫描该属性替换文案

- [ ] **Step 1: 写 `index.html`**——站名用 `data-i18n="site.title"` 占位双语、4 张游戏卡（4 个游戏键：`game.cola-pendulum` / `game.bubble-cushion` / `game.cat-knead` / `game.kinda-reversi`，slug 与文件夹名一致，data-tags 分别为 `skill toy toy versus`）。head 里 `<link rel="icon" href="icon.svg">`、引 `style.css`。语言下拉放页头右侧：`<select id="lang" class="pill">` 只含 zh/en 两项
- [ ] **Step 2: 写 `style.css`**——抄原站视觉体系：720px 内容宽、卡片 3 列网格（手机 2 列）、圆角 16px 卡片 + hover 上浮、`.pill` 白底圆角胶囊按钮、深色模式媒体查询换变量值。站名居中大标题。不写任何游戏内样式（各游戏自管）
- [ ] **Step 3: 写 `icon.svg`**——简单几何站点图标（如圆角方块+两个圆点眼睛的笑脸），尺寸 512×512 viewBox
- [ ] **Step 4: 启动静态服务器 + CDP 验收**——`python -m http.server 8000`，浏览器打开 `http://localhost:8000/`：4 张卡片渲染、深色模式下变量切换（DevTools 模拟 prefers-color-scheme: dark）、窗口缩到 375px 宽卡片换 2 列。语言下拉此任务还无功能（Task 2 接管），确认存在且不报错即可
- [ ] **Step 5: Commit**——`git add index.html style.css icon.svg && git commit -m "feat: site skeleton — homepage, shared styles, icon"`

### Task 2: common.js 公共层（i18n + store + 页头）

**Files:**
- Create: `common.js`（全站共享逻辑）
- Create: `common.test.mjs`（node:test 冒烟测试；由于 common.js 会被浏览器页面加载，测试用 `node:test` 直接 import 它 —— common.js 需把 DOM 相关代码放在 `if (typeof document !== 'undefined')` 守卫内，使其在 Node 中可安全 import）
- Modify: `index.html`（接上真 common.js；把站名/卡片文案接上 data-i18n 替换）

**Interfaces:**
- Produces: `initI18n(dict)` —— 每页传入自己的字典 `{ zh: {...}, en: {...} }`，返回 `{ t, lang, setLang }`；`t(key)` 取词（值可为函数，函数收到参数返回字符串）；`setLang(l)` 切语言、存 `lang` 键、重渲染页内所有 `[data-i18n]` 并派发 `langchange` 事件（`document.dispatchEvent(new CustomEvent('langchange'))`）
- Produces: `makeStore(prefix)` → `{ get(k, d), set(k, v) }`，全部 try/catch，禁用 localStorage 时静默降级（get 永远返回默认值）——Review Focus #1
- Produces: `SITE_DICT`（common.js 内置全站级词条：`site.title`、`site.games` 计数格式、`nav.back` 等的 zh/en 两份）+ 每游戏字典由各游戏页自带的约定
- Produces: `renderHeader(opts)` —— 注入游戏页顶部栏：返回首页链接（文案 `nav.back`）、音效开关按钮（切换存 `<prefix>:sound`）、语言下拉（zh/en）。首页不需要顶栏，只用 `initI18n` + 语言下拉绑定
- Produces: `makeAudio()` → `{ ctx, ensure(), play(name, opts) }`——惰性创建 AudioContext，`ensure()` 在用户手势里调用 resume；`play(name)` 走各游戏注册的合成器表（本任务只建骨架，具体音色各游戏注册）——Review Focus #2 的基础设施
- Consumes: Task 1 的 `data-i18n` 属性约定、`.pill` 类、`#lang` 下拉

- [ ] **Step 1: 写失败测试 `common.test.mjs`**——`node --test common.test.mjs` 断言：① `makeStore('x')` 在无 localStorage 环境不抛错且 `get('a', 1) === 1`；② `makeStore` 有 localStorage 时 set/get 往返一致（测试里用全局对象 mock）；③ `initI18n({zh:{a:'甲'},en:{a:'A'}})` 默认语言回落 `zh`（mock `navigator.languages` 为不支持的语言）；④ `t` 取函数词条时正确执行；⑤ 传入 `['zh-CN','en']` 时选 `zh`。（Node 无 `document`，`initI18n` 的 DOM 渲染部分必须被守卫跳过，断言守卫生效——import 不抛 ReferenceError）
- [ ] **Step 2: 运行确认失败**——`node --test common.test.mjs`，预期 FAIL（模块不存在）
- [ ] **Step 3: 实现 `common.js`**——按 Interfaces 全量实现；`autoLang()`：遍历 `navigator.languages`，`zh*`→zh、`en*`→en，否则 `zh`；语言优先级 `localStorage('lang')` > 自动检测
- [ ] **Step 4: 跑测试确认通过**——`node --test common.test.mjs`，预期全 PASS
- [ ] **Step 5: 接入 `index.html`**——`<script type="module" src="./common.js">`，页面底部小段 inline module：`initI18n({...首页自己的卡片词条})`，把 `#lang` 下拉绑到 `setLang`；站名、4 卡片文案、`data-i18n` 全部生效
- [ ] **Step 6: CDP 验收**——打开首页：切 en 后 4 张卡片标题/描述全部变英文；刷新后保持 en（localStorage）；清 localStorage 后按浏览器语言回落
- [ ] **Step 7: Commit**——`git add common.js common.test.mjs index.html && git commit -m "feat: common layer — i18n, store, header, audio scaffold"`

### Task 3: 可乐摆锤 core —— 三重摆物理 + 喷射积分（TDD）

**Files:**
- Create: `games/cola-pendulum/core.js`（三重摆物理、甩动烈度累积、高度计算——纯逻辑）
- Create: `games/cola-pendulum/core.test.mjs`（node:test）

**Interfaces:**
- Produces: `createPendulum()` → `{ state, drag(dx, dy), release(), step(dt), accumulated(), launch() }`——`state`: `'idle' | 'drag' | 'swing' | 'launched'`；`step(dt)` 固定步长积分（内部 1/240s 子步）；`accumulated()` 返回当前烈度；`launch()` 按烈度算初速并进入 `launched`，返回 `{ vy, height }`（height=可显示的"飞了多少米"，映射规则：烈度→20m..∞ 对数增长）
- Produces: `HEIGHT_STEPS`（高度→景致的分段常量表：`[[20,'grass'],[500,'birds'],[3000,'clouds'],[10000,'plane'],[30000,'balloon'],[100000,'space']]`，渲染层按当前高度查表换景）
- Consumes: 无（core 零依赖）

- [ ] **Step 1: 写失败测试**——用例：①静止摆 `step` 若干秒，`accumulated()` 约为 0；②模拟"抓住末端拖拽再松手"（drag 序列给角速度），swing 状态 `step(1/60)` 连续 5 秒后 `accumulated()` 显著大于 0；③**5 秒计分窗口结束自动进入可发射状态**——`step` 到 5s 后再 step，`accumulated()` 冻结不再增长（Review Focus #3 的一半：窗口关闭）；④`launch()` 返回的 height 与烈度单调正相关（测 3 档烈度 h1<h2<h3）；⑤窗口关闭后调用 `drag()` 无效——状态与烈度都不变（Review Focus #3 的另一半：忽略输入）；⑥launch 后 step 继续推进不崩溃
- [ ] **Step 2: 运行确认失败**——`node --test games/cola-pendulum/core.test.mjs`
- [ ] **Step 3: 实现 core.js**——三连杆摆：每节杆一个角度+角速度，约束用简化 PD（位置约束投影法）；拖拽=把末端杆角速度朝拖拽方向推；烈度=swing 期间角速度绝对值的时间积分（带符号处理：用 |Δω| 累积，防正反甩抵消）；height 映射：`20 * 10^(accumulated/REF)` 之类对数增长，REF 常量选到"中等烈度≈2000m"（实现时用测试③的数值校准）
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit**——`git add games/cola-pendulum/ && git commit -m "feat(cola-pendulum): triple-pendulum core physics with TDD"`

### Task 4: 可乐摆锤 main —— 3D 场景 + 交互 + 音效 + 双语

**Files:**
- Create: `games/cola-pendulum/index.html`（页面壳 + 字典 + 内联启动代码）
- Create: `games/cola-pendulum/main.js`（three.js 渲染层）
- Create: `games/cola-pendulum/icon.svg`（游戏图标：摆锤+瓶子简化几何图形）

**Interfaces:**
- Consumes: `createPendulum / HEIGHT_STEPS`（Task 3）；`initI18n / makeStore / renderHeader / makeAudio`（Task 2）
- Produces: 该游戏词条键约定 `title, back, best(n), newBest, retry, share(n), chargeHint`（best/share 是函数词条）——供本页结果面板与 Task 9 首页联动（首页仅展示标题+描述，不依赖游戏内键）

- [ ] **Step 1: 写 `index.html` 壳**——`<canvas id="cv">` 全屏、引 `../../vendor/three/build/three.module.js` 与 `../../common.js`、`renderHeader` 挂载点、游戏字典（zh/en）内联。页面加载即 import `./main.js`
- [ ] **Step 2: 写 `main.js` 场景层**——草原地面（大圆盘+程序化草色渐变）、天空（半球渐变，高度越高越暗）、云（billboard 球簇）、三重摆 3D 模型（三节圆柱杆+可乐瓶：圆柱瓶身+红色瓶盖，程序化材质）、太阳光+环境光、相机跟随摆锤。桌面鼠标/手机单指统一用 pointer events
- [ ] **Step 3: 交互与状态机接线**——pointerdown 命中摆锤进入 drag（把屏幕位移喂给 `core.drag`）；pointerup → `core.release()`；swing 期间渲染层把 core 状态映射到杆件旋转；5 秒窗口结束调用 `core.launch()`，相机切跟随瓶子上升，按 `HEIGHT_STEPS` 分段换景致（云层变密→天空变暗→星星淡入）；瓶子速度线（拉长的白色半透明条）随速度出现
- [ ] **Step 4: 音效**（注册进 makeAudio 合成器表）——甩动风声：白噪+带通滤波，截止频率随摆速；瓶塞"啵"：短促方波+噪声瞬态；可乐"呲——"：高通噪声，音量包络随喷发进度衰减；落定"咻"下滑音
- [ ] **Step 5: 结果面板与 i18n 全接**——结果面板 DOM（高度大数字、best、newBest 标记、重试、分享按钮）；`best` 存 `cola-pendulum:best`；分享文案 `share(n)`；全部文案走 `t()`，监听 `langchange` 重渲染面板（Review Focus #5：切语言时结果面板若开着必须即时换文案）
- [ ] **Step 6: CDP 验收**——桌面：拖甩→松手→5 秒摆动→喷射上升→出分，全程无 console 错误；`?mobile` 视口（375×667）：单指可玩；音效开关关→无任何声音（DevTools 检查 AudioContext state）；语言切 en：back 按钮、结果面板、hint 全英文；断点续玩：刷新后 best 保留
- [ ] **Step 7: Commit**——`git add games/cola-pendulum/ && git commit -m "feat(cola-pendulum): 3D scene, interaction, sound, bilingual UI"`

### Task 5: 气泡膜 core —— 六角网格 + 按压状态机（TDD）

**Files:**
- Create: `games/bubble-cushion/core.js`（无限网格、气泡状态、按压命中、计分）
- Create: `games/bubble-cushion/core.test.mjs`

**Interfaces:**
- Produces: `createBubbleSheet(opts)` → `{ bubbleAt(r, c), press(x, z), pan(dx, dz), total(), resetIfNeeded(), forEachVisible(minR, maxR, minC, maxC, fn) }`——气泡状态 `'up' | 'pressed' | 'popped'`；六角排列：`x = c * W + (r % 2) * W/2, z = r * H`（W/H 由 opts 定）；`press(x, z)` 按坐标命中最近未爆气泡，进入 pressed 并启动 0.1s 计时，计时到自动转 popped（计时推进由渲染层每帧调 `tick(dt)`——加上这个方法）；popped 计数累加。彩蛋：`(r*73856093 ^ c*19349663) % 1000 === 0` 时该位是 `heart` 或 `star`（同 hash 再分半）
- Produces: `bubbleGeometry` 常量约定（W、H、半径、顶高——渲染层与 core 共用，值在 core.js 顶部 export）
- Consumes: 无

- [ ] **Step 1: 写失败测试**——①`bubbleAt` 稳定：同坐标查询两次结果一致且已爆不会复活；②六角坐标换算：`(0,0)` 与 `(1,0)` 的 x 差为 W/2；③`press` 命中已爆气泡 → 无事发生且 total 不变；④press 后 `tick(0.11)` → 状态 popped 且 total +1；⑤彩蛋 hash：构造 `r=0, c=0`（若 hash 命中）验证 `kindOf(0,0)` 返回值符合公式手算结果；⑥`forEachVisible` 遍历指定行范围内所有气泡且不重复
- [ ] **Step 2: 确认失败**——`node --test games/bubble-cushion/core.test.mjs`
- [ ] **Step 3: 实现**——按 Interfaces；无限性 = 不存全网格，用 Map 按需建行/按窗口外的行惰性删除（`resetIfNeeded` 由渲染层报可见范围触发）
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit**——`git add games/bubble-cushion/ && git commit -m "feat(bubble-cushion): hex-grid sheet core with TDD"`

### Task 6: 气泡膜 main —— 3D 无限气泡纸 + 三层爆音

**Files:**
- Create: `games/bubble-cushion/index.html`
- Create: `games/bubble-cushion/main.js`
- Create: `games/bubble-cushion/icon.svg`

**Interfaces:**
- Consumes: `createBubbleSheet / bubbleGeometry`（Task 5）；common 层（Task 2）
- Produces: 词条键 `title, back, count(n), share(n)`（count/share 函数词条）

- [ ] **Step 1: index.html 壳**——同 Task 4 模式（canvas、字典、common、header）
- [ ] **Step 2: main.js 场景**——木桌（程序化木纹 CanvasTexture：年轮条+纤维噪点+导管点，三色叠加）、气泡 InstancedMesh（半球顶+侧面+封边环，`MeshPhysicalMaterial` 半透明+clearcoat）、薄膜平面（跟随相机按纹理周期平铺）、俯视斜角相机；按 `forEachVisible` 只建可见行
- [ ] **Step 3: 交互**——单指按下：射线投射到气泡顶面高度求 (x,z) → `press()`；pressed 状态渲染凹陷缩放动画；popped 后换塌陷实例形态（4 种随机褶皱形，预生成 4 个 morph 目标）；邻居果冻抖动（popped 时给周围实例位置速度注入衰减正弦）；双指/右键拖 → `pan()`（相机平移，气泡行按需生成回收）
- [ ] **Step 4: 三层爆音合成**（spec 重点）——按下瞬间"嗤"（1ms 高频先导）→ 压到底"啪"（宽带噪声 0.3ms 起音 10ms 衰减）→ "噗"（低频下滑）；每次音高 ±5% 随机；拖动摩擦沙沙声（循环噪声，音量随移动速度）。计数器右上角实时显示 `count(n)`
- [ ] **Step 5: CDP 验收**——手机视口连点 10 个气泡：音效有随机变化不机械；拖动平移后远处气泡行回收、爆数保留；性能：`?mobile` 视口下按住屏幕 5 秒帧率不掉（渲染静止节流生效）
- [ ] **Step 6: Commit**——`git add games/bubble-cushion/ && git commit -m "feat(bubble-cushion): infinite 3D sheet, pop physics, 3-layer sound"`

### Task 7: 小猫揉面包 main（core 逻辑并入）

**Files:**
- Create: `games/cat-knead/index.html`
- Create: `games/cat-knead/main.js`（面团形变网格 + 猫爪 + 烘烤流程；形变算法简单，不单拆 core，但形变状态用纯函数模块段）
- Create: `games/cat-knead/icon.svg`

**Interfaces:**
- Consumes: common 层（Task 2）
- Produces: 词条键 `title, back, bake, baked, share, hint`

- [ ] **Step 1: index.html 壳**——同前模式
- [ ] **Step 2: 面团**——SphereGeometry 高细分（约 64×48）顶点高度场：`H(p) = base + bumps(p) − dents(p)`；dents=爪印列表（位置/深度/时间），每帧重算顶点（或法线单独重算）；顶点色区分撒粉（亮）/揉过（暗），按 dents 距离场混合；静止时跳过重算（Review Focus 移动端性能）
- [ ] **Step 3: 猫爪**——前爪两根：胶囊体+指头球簇层壳渲染（3 层透明 shell 制造毛边）、棕虎斑纹（CanvasTexture 横条纹）、白袜子（腕以下顶点色）；按下时爪下压+面团 dents 注入，抬起回弹；无人交互 4 秒后自动"踩奶"动画（慢速循环），10 秒后休息姿势（停渲染）
- [ ] **Step 4: 烘烤流程**——Bake 按钮（词条 `bake`）→ 面团消失/烤箱光渐亮（emissive lerp，不闪烁）+低鸣声 → 2.5 秒后"叮" → 面包弹出（弹跳两下的缩放关键帧）+ 热气粒子（billboard 白噪点）→ 可按压"噗叽"（软音+面包轻微 squash）
- [ ] **Step 5: 音效**——踩面团"噗叽"（低频闷音慢起音）、离爪"啪嗒"、烤箱低鸣（锯齿+低通）、"叮"（正弦+泛音）、戳面包"噗呼"
- [ ] **Step 6: CDP 验收**——手机视口按住连续踩 8 下有凹痕累积与回弹；bake 流程完整走通；语言切换含 hint 文案；静止 10 秒后 requestAnimationFrame 停（Performance 面板确认）
- [ ] **Step 7: Commit**——`git add games/cat-knead/ && git commit -m "feat(cat-knead): dough deformation, paws, bake flow"`

### Task 8: 弹弓黑白棋 core —— 落点判定 + 翻子规则 + 猫 AI（TDD）

**Files:**
- Create: `games/kinda-reversi/core.js`（棋子位置管理、夹住判定、AI 决策、飞行模拟——全纯逻辑）
- Create: `games/kinda-reversi/core.test.mjs`

**Interfaces:**
- Produces: `createGame()` → `{ board, stones(), shoot(aim, power, color), step(dt), legalOutcomes(), catMove(), count() }`——`stones()`: `[{x, z, color:'b'|'w', on:true}]`（on=false=被撞下盘）；`shoot` 给初速进入飞行；`step(dt)` 推进飞行棋子（匀减速+边界：越盘半宽即 off）；落定后结算：`resolve()` 返回翻面结果列表
- Produces: `CAPTURE_EPS`（共线判定容差常量，约 0.5 子宽）
- Produces: `catMove()` —— 扫描"预测落点集合"（弹弓射程表），选翻子数最多者，角加权；偶尔（15% 概率，seedable 随机）选撞飞对方子的路线；返回 `{aim, power}` 供渲染层演出
- Consumes: 无

- [ ] **Step 1: 写失败测试**——①翻子：手工摆"共线夹住"布局，`resolve()` 返回正确的翻转集合；②**容差共线**：同布局所有子坐标加 ±0.01 伪随机扰动（不破坏共线语义），翻转结果不变（Review Focus #4）；③不夹住：中间有空隙 → 不翻；④边界：棋子滚出盘 → `on:false` 且不参与判定；⑤猫 AI：给定"猫翻 3 子 vs 翻 1 子"两个选择，`catMove()` 选 3 子；有角可占时优先角；⑥12 发用尽的终局：`count()` 黑白子数正确、游戏状态进入终局；⑦飞行中 step：初速给定后落点确定（固定 seed 无随机扰动时两次模拟结果一致）
- [ ] **Step 2: 确认失败**——`node --test games/kinda-reversi/core.test.mjs`
- [ ] **Step 3: 实现**——夹住判定：对每个对方子，向 8 方向射线，检查"我方子-连续对方子-我方子"序列，角度差 < eps 且间距 < 2×半径即算夹住（用几何而非格点，spec 钉死"按棋子实际位置判定"）；AI 用"拉力→落点"查表（`SHOTS` 表：力度离散 8 档 × 方向离散 16 档的落点预测，供 AI 与瞄准辅助线共用）
- [ ] **Step 4: 跑测试确认通过**
- [ ] **Step 5: Commit**——`git add games/kinda-reversi/ && git commit -m "feat(kinda-reversi): capture rules with tolerance, cat AI, flight sim"`

### Task 9: 弹弓黑白棋 main —— 日式房间 + 弹弓 + 猫对手

**Files:**
- Create: `games/kinda-reversi/index.html`
- Create: `games/kinda-reversi/main.js`
- Create: `games/kinda-reversi/icon.svg`
- Modify: `games/kinda-reversi/index.html`（若 Step 6 联动需要词条微调）

**Interfaces:**
- Consumes: `createGame / CAPTURE_EPS / catMove`（Task 8）；common 层（Task 2）
- Produces: 词条键 `title, back, win, lose, draw, count(n), share(b,w,r), yourTurn, catTurn, playAgain`

- [ ] **Step 1: index.html 壳**——同前模式
- [ ] **Step 2: 场景**——日式房间：榻榻米地板（程序化草席纹理+黑边条）、障子（半透明白框）、绿毡棋盘（圆柱+顶面绿毡、四星点标记）、棋堆（黑/白圆片堆）、弹弓（Y 形木架+皮筋 Line 更新）、猫（坐姿胶囊体+圆头+层壳毛+虎斑纹，简化几何，不用照片贴图）、相机斜俯视
- [ ] **Step 3: 交互与回合**——玩家回合：单指拖拽弹弓（皮筋顶点跟随手指，拉距→power 上限映射，显示落点预测虚线，用 core 的 SHOTS 表插值）；松手 → `shoot()`，棋子飞行演出（旋转+抛物线），落定 → `resolve()` 播放翻面动画（棋子跳起翻面落回）；猫回合：`catMove()` 返回的 aim/power 用同样演出，猫爪拉动弹弓动画
- [ ] **Step 4: 音效**——皮筋"吱"（拉拽时，音高随拉距）、放手"啪"+破风"咻"（噪声带通滑频）、互撞"嗒脆"（两个短瞬态叠）、落盘"笃"（石音+板鸣：低频正弦衰减）、翻面"啪嗒"；猫叫合成（锯齿波+颤音 LFO → 三共振峰滤波）：成功"喵"（升调）、失败"嗷喵"（降调）
- [ ] **Step 5: 终局与分享**——双方 12 发或无合法机会 → 终局面板（黑白子数大字、win/lose/draw 词条、分享按钮 `share(b,w,r)` 文案、Play again）；手机静音模式兼容（makeAudio 手势解锁链路验证）
- [ ] **Step 6: CDP 验收**——完整对局：玩家射一子夹住 2 子翻面；轮到猫 → 猫选择翻最多的点；故意把对方子撞下盘一次（验证 on:false 演出）；打到终局面板；语言切换全部文案刷新；`?mobile` 视口可玩
- [ ] **Step 7: Commit**——`git add games/kinda-reversi/ && git commit -m "feat(kinda-reversi): tatami room, slingshot, cat opponent, full match"`

### Task 10: 全站集成验收 + 收尾

**Files:**
- Modify: `index.html`（核对卡片 data-tags、图标路径全对）
- Create: `README.md`（运行方法：`python -m http.server`、加游戏步骤、目录结构）
- Modify: 无代码新增（纯验收）

**Interfaces:**
- Consumes: 全部前序任务产出

- [ ] **Step 1: 全站 CDP 走查**——首页 → 依次进入 4 游戏 → 每游戏：玩一轮、切语言（back 按钮和游戏内文案都刷新）、返回首页（最近浏览无此功能，验证返回即可）；`?mobile`（375×667）视口全站走一遍
- [ ] **Step 2: 边界检查**——DevTools 清空 localStorage → 全站回落浏览器语言；禁用 localStorage（CFDP `Storage` 设为 blocked 或隐私模式）→ 游戏照常可玩（Review Focus #1 全站级验证）；断网 → vendor 本地加载不受影响（Service Worker 无，纯静态）
- [ ] **Step 3: 性能抽查**——4 游戏各跑 30 秒，无 console 错误；中端视口下帧率稳定（CDP Performance 或 FPS 计数）
- [ ] **Step 4: 写 README.md**——项目一句话、`python -m http.server 8000` 启动、4 游戏截图占位、如何加第 5 个游戏（复制文件夹 + 首页 `<li>` + 字典三步）
- [ ] **Step 5: 最终 commit**——`git add -A && git commit -m "docs: README; chore: final integration pass"`

## 任务依赖图

Task 1 → Task 2 →（Task 3+4 可乐摆锤串行）‖（Task 5+6 气泡膜串行）‖（Task 7 揉面包）‖（Task 8+9 黑白棋串行）→ Task 10

其中 Task 4/6/7/9 互相独立，Task 3/5/8 的 core 互相独立——执行时可按此并行。
