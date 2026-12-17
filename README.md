# 切烦恼

对着摄像头挥手，把从屏幕底部弹上来的「烦恼卡片」一个个切开。一分钟一局，治愈系，不扣命。

基于 [open-source-hands](https://github.com/abouchedidxcode/open-source-hands) 的 starter game 改造：手势识别（hand-gesture-kit）、
摄像头授权流程、鼠标/触摸兜底、合成手测试工具全部沿用，只替换了游戏内容本身。

```bash
npm install
npm run dev          # http://localhost:5173 —— 摄像头需要 localhost 或 https
```

## 怎么玩

| 动作 | 手 | 鼠标 / 触摸 | 键盘 |
| --- | --- | --- | --- |
| 瞄准 | 移动手，刀光跟着食指指尖走 | 移动指针 | |
| 切 | 快速挥手划过卡片（慢慢碰不算） | 快速划过 | |
| 开始 / 再来一局 | | 点按钮 | 空格 |
| 静音 | | 右下角按钮 | M |

切中烦恼 +10 分，连击越高倍率越高（最高 ×3）。切到「好事」（offer、好运、工资到账、睡个好觉、被夸了）扣 15 分并清空连击。
烦恼掉出屏幕只清连击，不扣分不扣命。

## 命令

```bash
npm run dev          # 开发服务器（首次会下载 MediaPipe 手部模型，约 7.8 MB）
npm test             # vitest：切判定、计分、难度、手势读取，不需要浏览器
npm run build        # 类型检查 + 构建到 dist/（相对路径，可放在任意子目录）
npm run capture      # 需要 dev server 在跑：bot 打完一局并截图到 captures/
npm run capture -- mobile   # 同上，手机尺寸
npm run camera-check # 需要 dev server 在跑：假摄像头下的授权流程 + 无摄像头时的降级
npm run fps          # DPR 2 下的帧率（目标 60，p95 < 16.8 ms）
npm run loud         # 响度（目标 p90 -27 ~ -31 dBFS，峰值 < -8）
```

Playwright 首次需要浏览器：`npx playwright install chromium`。

## URL 参数和测试钩子

| 参数 | 作用 |
| --- | --- |
| `?bot=1` | 合成玩家通过真实手势引擎游玩（自动开始） |
| `?autostart=1` | 跳过标题页（鼠标模式） |
| `?mute=1` | 静音 |
| `?seed=N` | 固定随机种子，同一局可复现 |
| `?round=S` | 一局时长（秒），测试用 |
| `?speed=K` | 游戏速度倍数 |

`window.__game` 返回 `{ phase, score, cut, goodCut, missed, combo, bestCombo, time, cards, list, mode, tip, fps, dpr, best, samples }`，
`list` 是当前每张卡片的位置，脚本可以据此把真实指针精确划过某一张。

## 文件

| 文件 | 负责 |
| --- | --- |
| `src/main.ts` | 接线：输入 → 规则 → 渲染和声音；开始/结束页；静音；测试钩子 |
| `src/rules.ts` | 游戏规则，无 DOM：卡片物理、生成节奏、**线段-卡片碰撞切判定**、速度阈值、连击、计分、统计 |
| `src/input.ts` | 摄像头 / 鼠标 / 触摸 / bot 统一成一把「刀」：食指指尖（landmark 8）的连续屏幕坐标 |
| `src/scene.ts` | Canvas 2D 渲染：摄像头镜像背景、毛玻璃卡片、裂开的两半、粒子、暖光刀光、安慰话 |
| `src/audio.ts` | WebAudio 现场合成：挥刀破空声、切开清脆声、误切提示音、底噪 pad。无音频文件 |
| `src/bot.ts` | `?bot=1` 的合成玩家 |
| `src/style.css` | 开始页、HUD、结束页 |
| `src/hand-gesture-kit/` | 手势识别库，**未做任何修改**，与上游 `src/kit` 逐字节一致 |
| `tests/rules.test.ts` | 切判定几何、速度阈值、连击、好事扣分、难度、屏幕适配 |
| `tests/gestures.test.ts` | 左右手合成手过真实引擎后读到的指尖轨迹；快挥/慢移的速度区分 |
| `tools/` | `capture.mjs`、`camera-check.mjs`、`fps.mjs`、`loud.mjs` |

## 切判定是怎么做的

**没有使用 `swipe` 这类离散手势事件。** swipe 触发滞后且不带路径，无法回答「刀光这一帧穿过了什么」。

每一帧拿到的指尖读数 `(x, y, t)` 与上一次读数连成一条线段，线段与每张卡片做碰撞检测：

1. 速度 = 线段长度 / 两次读数的时间差，单位是「屏幕高度 / 秒」。低于 `CUT_SPEED`（1.1）直接不切 —— 慢慢蹭过去不算。
2. 坐标换算成屏幕高度（x 乘以宽高比），所以宽屏和竖屏的难度一致。
3. 卡片是带旋转的矩形，把线段旋转进卡片自身坐标系后做 Liang–Barsky 裁剪。
4. 一帧穿过几张就切几张。

指尖坐标**已经过平滑**：kit 的 `GestureEngine` 对全部 21 个 landmark 各自跑了一个 One Euro 滤波器，
所以 `hand.landmarks[8]` 本身就是去抖后的值。按 playbook 的建议没有再叠第二层滤波器（叠加会让刀光发黏）。

### 镜像对齐

引擎输出的 landmark 已经在镜像（自拍）空间，视频用 `transform: scaleX(-1) scale(1.18)` 显示。
`input.ts` 的 `fitRegion()` 按「cover 铺满 + 放大 1.18 倍」算出相机画面的哪一部分正好铺满屏幕，
再用 `toScreen` 把指尖映射到屏幕，所以刀光落点和你在画面里看到的手指是同一个位置。
放大 1.18 倍是为了让屏幕边缘落在相机画面中间 85% 以内，不必把手伸到画面边缘。

## 可调参数

| 常量 | 位置 | 含义 |
| --- | --- | --- |
| `CUT_SPEED` | `src/rules.ts` | 挥多快才算切（屏幕高度/秒）。真实摄像头下第一件要调的就是它 |
| `COMBO_S` | `src/rules.ts` | 连击窗口（秒） |
| `GRAVITY` / `SPAWN_EVERY` | `src/rules.ts` | 卡片飞行速度与生成节奏 |
| `ZOOM` | `src/input.ts` | 摄像头画面放大倍数（CSS 里同一个数，要一起改） |
| `MAX_PARTICLES` | `src/scene.ts` | 粒子上限 |
| `TRAIL_S` | `src/scene.ts` | 刀光拖尾时长 |

## 渲染为什么用 Canvas 2D 而不是 three.js

游戏的内容是「中文文字卡片」，清晰度就是一切。Canvas 2D 用浏览器自己的字体光栅化，按 `devicePixelRatio`
（上限 2）缩放，任何尺寸下文字都不糊；整个场景每帧只有几十个圆角矩形。去掉 three.js 后打包后的 JS 只有 50 kB。

毛玻璃不用 `backdrop-filter`：每帧把摄像头画面画进一个 1/14 大小的离屏缓冲（缩小本身就是模糊），
每张卡片裁剪到自己的圆角矩形后把缓冲画回来，只画卡片覆盖到的那一块。

## 手机摄像头（HTTPS）

手机浏览器只在安全上下文（https 或 localhost）下开放摄像头。局域网里用自带的 HTTPS 服务器：

```bash
npm run build
node tools/https-server.mjs 8443     # 用 certs/ 里的自签证书
```

手机连同一个 WiFi，打开 `https://<你电脑的局域网IP>:8443/`，第一次提示证书不安全时选「继续」。
标题页有两个按钮：**挥手开始**（摄像头）和 **不用摄像头，用手指玩**（触摸兜底）。

`?bot=2` 可以让合成玩家用两只手同时玩，用来验证双手切判定；`?bot=1` 是单手。

## 词库

`src/words.ts` 里有 15 个主题的 **2151 个不重复烦恼词** 和 **170 个好事词**。
每个主题自带 8 句安慰话，切中该主题的烦恼时随机飘出一句。词通过洗牌袋 `Bag` 发放：
一轮里每个词都出现过之后才会重复。要改词库，直接编辑 `THEMES[].words` 和 `GOOD_THINGS`。
