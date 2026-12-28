# iOS 26 液态玻璃（Liquid Glass）技术参考方案

> 用途：为桌面端（Electron）现有 `glass` / `glassLight` 主题的**重构**提供可落地依据。
> 结论先行：**Electron 用的是 Chromium 内核，可以直接上 `backdrop-filter: url(#filter)` 做真实折射**，不需要像 Safari/Firefox 那样退回「背景截图副本」方案。

---

## 一、GitHub 参考项目筛选

按「可实现真实折射 / 可在桌面端落地 / 许可证可用」三条筛选，优先级如下：

| 项目 | 平台 | 星标 | 渲染方式 | 对本项目的价值 |
|---|---|---|---|---|
| [tomagranate/liquid-glass](https://github.com/tomagranate/liquid-glass) | 网页 | — | SVG `feDisplacementMap` + WebGL2 纹理后端 | **架构参考首选**：分层结构、位移贴图算法、色差/高光实现写得最完整 |
| [shuding/liquid-glass](https://github.com/shuding/liquid-glass) | 网页 | 1.2k | SVG 位移滤镜（单文件） | 最小可运行实现，适合对照抄参数 |
| [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) | React | 7.1k | WebGL2 | 交互动画（按压鼓起、标签透镜滑动）参考 |
| [0kzh/glisse](https://github.com/0kzh/glisse) | React | 2.5k | SVG 滤镜 + Safari 走 WebGL2 | 跨引擎降级策略的工业级写法 |
| [Kyant0/AndroidLiquidGlass](https://github.com/Kyant0/AndroidLiquidGlass) | Compose | 5.2k | RenderEffect + RuntimeShader | 安卓端若要跟进，用这条路线（Android 12+ 模糊、13+ 透镜） |
| [Glass-HQ/liquid-glass](https://github.com/Glass-HQ/liquid-glass) | 网页 / Electron | 571 | Worker 内 WebGL2 | **明确支持 Electron**，可验证打包后表现 |
| [naughtyduk/liquidGL](https://github.com/naughtyduk/liquidGL) | JS | 1.2k | WebGPU → WebGL → CSS blur 多级降级 | 降级链路与性能阈值参考 |

其中 `tomagranate/liquid-glass` 的 `ARCHITECTURE.md` 与 [liquidglassdesign.com 的 CSS+SVG 教程](https://liquidglassdesign.com/zh/blog/liquid-glass-css-svg) 给出了可直接抄用的参数，本文数值以这两处为准。

---

## 二、与当前实现（glassmorphism）的本质差异

| 维度 | 当前 glass 主题 | iOS 26 Liquid Glass |
|---|---|---|
| 模糊 | 均匀 `blur(14–24px)`，整体磨砂 | **模糊很小（约 6px）**，中间接近清晰 |
| 玻璃厚度 | 无 | 边缘 `bezel` 区域做**位移折射**，中心平坦 |
| 边缘 | 1px 半透明描边 | 上沿强高光 + 下沿弱高光 + 发丝边三重叠加 |
| 光影 | 静态径向高光 | 随指针/滚动变化的**镜面高光**（specular） |
| 色散 | 无 | 边缘轻微 RGB 分离（chromatic aberration） |
| 动画 | 0.16s ease | 弹簧曲线（spring），形体可随交互流动 |
| 层次 | 玻璃 > 内容 | **背景副本 → 折射层 → 光泽层 → 真实内容** 四层 |

一句话：玻璃样子靠 `blur`，液态感靠**边缘位移 + 镜面高光 + 弹性形变**。

---

## 三、核心技术路径（Chromium / Electron 可直接用）

### 3.1 分层结构

```
.liquid           玻璃容器（border-radius + overflow:hidden + isolation:isolate）
 ├─ .liquid-refract   仅此层挂 filter: url(#lg)；内部是背景副本/或直接 backdrop
 ├─ .liquid-sheen     染色 + 上沿高光 + 发丝边 + 投影（纯 CSS，改色不触发滤镜重建）
 └─ .liquid-content   真实可交互内容（指针事件正常）
```

要点：
- 滤镜只挂在折射层，**文字不参与位移**，避免糊字；
- 颜色/透明度用 CSS 变量改，**不要**改滤镜参数，否则触发重绘；
- 每个玻璃面 `isolate`，避免多层叠加产生视觉噪声（Acrylic 同样禁止多层）。

### 3.2 位移贴图（决定「液态」）

圆角矩形有向距离场（SDF），只在 `bezel` 厚度内沿法线反向推移，衰减用平方：

```js
// 贴图尺寸必须与元素一致；R/G 通道编码 x/y 位移，128 = 不位移
if (inset > 0 && inset < bezel) {
  const t = 1 - inset / bezel;      // 边缘 1 → 平坦区 0
  const strength = t * t;           // 平方衰减，中心保持平坦
  dx = (-nx / len) * strength;
  dy = (-ny / len) * strength;
}
```

滤镜本体：

```html
<filter id="lg" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
  <feImage id="lg-map" preserveAspectRatio="none" result="map" />
  <feDisplacementMap in="SourceGraphic" in2="map" scale="60"
                     xChannelSelector="R" yChannelSelector="G" />
</filter>
```

- `color-interpolation-filters="sRGB"` **不能删**：linearRGB 下 128 不再等于 0.5，整块会偏色；
- 元素尺寸变化才重建贴图（逐像素循环有成本），移动不重建。

### 3.3 参数取值与调整逻辑

| 参数 | 来源值 | 推荐区间 | 调整逻辑 |
|---|---|---|---|
| `blur()` | 6px | **4–10px** | 越大越像磨砂；>12px 折射边缘没有清晰内容可弯，失去液态感 |
| `saturate()` | 160% | 150–180% | 玻璃下内容偏灰时上调；浅色底建议 140–160%，避免颜色过艳 |
| 玻璃底色（深色） | `white / .10` | .08–.14 | 越高越"实"，越低越通透；深底不要低于 .06，否则文字对比度不足 |
| 玻璃底色（浅色） | — | `white / .30–.45` | **iOS 浅色玻璃比现行 .62 透得多**；靠边缘高光与投影保证分界，而不是靠白度 |
| 上沿高光 | `inset 0 1px 0 white/.6` | .45–.75 | 模拟受光边，深色主题取高值 |
| 下沿高光 | `inset 0 -1px 0 white/.15` | .10–.22 | 反射边，太强会显脏 |
| 发丝边 | `inset 0 0 0 1px white/.2` | .14–.28 | 唯一定义"玻璃边界"的一层，浅色底可到 .3 |
| 外投影 | `0 10px 30px rgb(0 0 0/.25)` | y 8–16 / blur 24–40 / .18–.35 | 抬升感；浅色主题降到 .12–.18 |
| 静态光泽 | `radial-gradient(120% 70% at 25% 0%, white/.35, transparent 55%)` | .2–.4 | 左上主光；光源方向必须全站统一 |
| `scale`（位移像素） | 60 | **20–80** | 与 `bezel` 联动：小控件（32–44px）用 20–30，卡片用 40–60，整屏面板 60–80 |
| `bezel`（弯折厚度） | 24 | **12–32px** 或 `min(24, 短边×0.12)` | 决定"玻璃有多厚"；超过短边 1/4 会导致中心也变形 |
| 圆角 `r` | 40 | 与组件圆角一致 | 贴图半径必须等于 CSS `border-radius`，否则边缘折射错位 |
| 色差 `chroma` | 0.02–0.12 | 0.03–0.08 | 三层位移（R/G/B 不同 scale）叠加；强了会出现彩虹边 |
| 镜面高光 `specular` | 贴图 B 通道 | 0–1 混合 | 边缘亮度乘子，随指针位置偏移 |

对比度红线：文字所在面仍按项目现有规则做 WCAG 校正（主文 ≥ 7:1、次文 ≥ 6:1、辅助 ≥ 4.8:1），玻璃透明度提高后**必须重新校一遍**。

### 3.4 动画与流动感

| 交互 | iOS 26 表现 | CSS 落地 |
|---|---|---|
| 悬停 | 镜面高光随指针移动 | `--mx/--my` 变量 + `radial-gradient(at var(--mx) var(--my), …)`，`transition: 120ms` |
| 按下 | 轻微内缩 + 高光增强 | `transform: scale(.985)`；`cubic-bezier(.34,1.56,.64,1)` |
| 出现/消失 | 弹簧式放大 | `cubic-bezier(.22,1.2,.36,1)`，180–260ms |
| 切换（tab/slider） | 透镜在选项间滑动 | 单个玻璃元素 `translateX` + 只移动背景副本，不重建贴图 |
| 拖动/形变 | 体量随速度拉伸 | 速度 → `scaleX/scaleY`（1±0.04），松手回弹 |

统一约束：`prefers-reduced-motion: reduce` 时全部降级为 `120ms` 线性淡入，不做位移与缩放。

### 3.5 性能与降级

- **滤镜数量**：同屏折射层 ≤ 6 个（导航、侧栏、弹层、看板外壳、分区面板）。卡片内部不再叠玻璃，用 CSS 高光区分。
- **贴图缓存**：按 `宽×高×圆角` 做 key 缓存；`ResizeObserver` 命中后再重建，防抖 120ms。
- **不要给滚动容器内的每个卡片加 `backdrop-filter`**：滚动时每帧重新采样 backdrop，会掉帧。滚动区内用静态渐变 + 内阴影模拟。
- **降级链**：`backdrop-filter: url()` → `blur() saturate()` → 高不透明底色（`@supports` + 运行时 `css.supports` 双判断，Firefox 对 `url()` 会误报 `true`）。
- Electron 侧可配合 `backgroundMaterial: 'acrylic' | 'mica'`（Win11）让窗口本身带系统级材质，再叠 CSS 折射；Win10 自动跳过。

---

## 四、落到本项目的重构路径

1. **新增** `desktop/src/renderer/shared/liquid-glass.css`：四层结构与全部 CSS 变量（替换现有 `glass.css` 的视觉层，保留其 `data-glass` 开关）。
2. **新增** `desktop/src/renderer/shared/liquid-glass.js`：SDF 贴图生成、滤镜注册、`ResizeObserver` 防抖、指针高光、降级检测（约 150 行，无依赖）。
3. **改造范围**（只换视觉，不动逻辑）：
   - 侧栏 `.side`、顶栏 `.topbar`、弹层 `.toast`、看板外壳 `.board-shell`、看板分区 `.board-section` → 上真实折射；
   - 内容卡片 `.tile/.wrow/.crow/.result/.theme-card/.card` → 只保留 CSS 高光与内阴影（**不折射**，控成本）；
   - 表单、按钮、开关 → 胶囊玻璃（小 `scale` 20–30）。
4. **主题参数**：沿用 `theme.js` 的 `glass` / `glassLight` 两个 palette，仅调整 `cardBg` 透明度（深 .10 / 浅 .34）与 `cardBorder`，并把折射参数（`--lg-scale`、`--lg-bezel`、`--lg-chroma`）作为主题变量注入。
5. **验收**：三档窗口尺寸 × 深浅两模式截图；滚动 2000px 帧率 ≥ 55fps；文字对比度复测；`prefers-reduced-motion` 与无 GPU 环境降级正常。

---

## 五、参考来源

- [tomagranate/liquid-glass · ARCHITECTURE.md](https://github.com/tomagranate/liquid-glass)
- [Liquid Glass 代码：用 CSS 和 SVG 做出真正的折射](https://liquidglassdesign.com/zh/blog/liquid-glass-css-svg)
- [GitHub 上的 Liquid Glass 开源项目对比](https://liquidglassdesign.com/zh/blog/liquid-glass-github)
- [shuding/liquid-glass](https://github.com/shuding/liquid-glass) · [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass) · [0kzh/glisse](https://github.com/0kzh/glisse) · [Glass-HQ/liquid-glass](https://github.com/Glass-HQ/liquid-glass)
