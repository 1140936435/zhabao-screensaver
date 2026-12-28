# 渣宝屏保 · 设计系统（Design System 1.0）

> 适用版本：**1.5.0（versionCode 6）**
> 适用界面：纯原生 Canvas 看板（`BoardCanvasRenderer`），不含配置网页
> 关联代码：[`UiTokens.java`](./android/src/com/zhashu/zhabao/screensaver/UiTokens.java)、[`IconSet.java`](./android/src/com/zhashu/zhabao/screensaver/IconSet.java)、[`BoardCanvasRenderer.java`](./android/src/com/zhashu/zhabao/screensaver/BoardCanvasRenderer.java)

---

## 一、规范来源与选型

| 项 | 内容 |
|---|---|
| 基线规范 | **Visual Design Foundations**（作者 Seth Hobson，开源仓库 `wshobson/agents`） |
| 获取渠道 | GitHub 开源社区：`https://raw.githubusercontent.com/wshobson/agents/main/plugins/ui-design/skills/visual-design-foundations/SKILL.md` |
| 规范覆盖 | 字号阶梯、8pt 间距体系、语义色、图标尺寸网格、WCAG 对比度、字重收敛 |
| 未采用的候选 | Skill Hub 的 `frontend-design` / `trae-design`：面向 HTML/CSS 与 Web 组件，无法直接约束 Android Canvas 的 `Paint` 绘制，故仅作参考 |

选它的原因：本项目是零依赖的原生 Canvas 渲染，**没有 CSS/主题引擎可用**，需要的是「可编程的设计 token + 几何规范」，而不是组件库皮肤。该规范给出的正是字阶、间距、图标网格、对比度四类硬指标，可以直接落成 Java 常量与吸附函数。

---

## 二、落地架构

```
BoardCanvasRenderer（什么时候画、画在哪）
        │  取尺寸/颜色
        ├──► UiTokens   设计 token：字号阶梯、数值阶梯、间距、圆角、对比度校验
        └──► IconSet    图标体系：24×24 网格线性图标（替代原「单个汉字字形」）
```

- **UiTokens**：唯一尺寸来源。任何文字/内边距/圆角都必须经过 token 吸附，禁止再写 `Math.max(13f, Math.min(21f, ...))` 这类随手值。
- **IconSet**：图标只描述形状（0–24 坐标系），尺寸与线宽由调用方决定；换主题只换颜色，不换图形。
- **BoardCanvasRenderer**：只负责布局与绘制顺序，不再持有字号魔法数。

### 缩放模型

```java
root = clamp(min(屏幕宽, 屏幕高) / 720, 0.65, 2.4)
实际字号 = 阶梯值 × root（并向下取不超过可用空间的最近一档）
```

- 1280×720（vivo Y66i A）时 `root = 1.0`，文中所有像素值即为实机像素；
- 换分辨率时整体等比放大/缩小，匹配关系不变；
- 「向下取档」保证任何卡片在任何尺寸下都不会因吸附而溢出。

---

## 三、Token 一览（720 基准）

### 3.1 字号阶梯（文字）

| 阶梯 | 值(px) | 典型用途 |
|---|---|---|
| Caption | 11 / 12 | 卡片副标题、单位说明、副行 |
| Label | 14 / 16 | 指标标签、城市/接口提示 |
| Title | 18 / 20 | 卡片标题、页码胶囊 |
| Heading | 24 / 28 | 空态提示、强调标题 |
| Display | 40 / 48 / 56 / 64 | 页头时钟（实机 56） |

`TYPE_SCALE = 11,12,14,16,18,20,24,28,32,40,48,56,64`

### 3.2 数值阶梯（指标数字，独立于文字）

| 阶梯 | 值(px) | 典型用途 |
|---|---|---|
| S | 20 / 24 / 28 | 密集行内数值 |
| M | 32 / 40 / 48 | 常规卡片主指标（实机 40/48） |
| L | 56 / 64 | 大卡片主指标（实机 56） |
| XL | 72 / 88 / 104 | 预留（超大屏/单指标卡） |

`METRIC_SCALE = 20,24,28,32,40,48,56,64,72,88,104`

> 规则：**主数值 > 标签 > 副行**，至少相差 2 档；同一行并排的数值强制同字号（取适配值的较小者）。

### 3.3 间距（4pt 网格）

| Token | 值(px) | 用途 |
|---|---|---|
| space-4 | 4 | 标签与数值、进度条与副行 |
| space-8 | 8 | 图标与标题、统计块分隔 |
| space-12 | 12 | 卡片内边距（小卡）、卡片间距 |
| space-16 | 16 | 卡片内边距（中卡） |
| space-20 | 20 | 屏幕环绕边距（实机 20） |
| space-24 | 24 | 卡片内边距（大卡） |
| space-32 | 32 | 上限，超出的用比例自适应 |

- 页头高度单独吸附 **8pt 网格**：`bar = 88px`、`compact = 64px`（720 基准）。
- 卡片内部列间距（如并排指标之间）按卡片宽度比例自适应，不强制吸附，避免窄卡片挤压文字。

### 3.4 圆角

`RADIUS_SCALE = 8,12,16,20,24`

| 元素 | 规则 |
|---|---|
| 卡片 | 取卡片短边的 10%，吸附到阶梯（实机 16–24） |
| 图标 chip | chip 边长的 34%，吸附（实机 8–12） |
| 按钮磁贴 | 按钮高度的 30%，吸附（实机 12–16） |
| 胶囊/进度条 | 高度的一半（全圆角） |

### 3.5 图标

| 参数 | 值 |
|---|---|
| 网格 | 24×24，内容安全边距 ≥1.5 |
| 线宽 | 1.8 网格单位；换算像素后限制在 1.35–2.2px |
| 端点/连接 | 圆头（ROUND） |
| 风格 | 仅描边、不填充 |
| chip 内占比 | 图标占 chip 的 52%（四周各留 24%） |
| 颜色 | 卡片强调色提亮 18%（暗色主题），只换色不改形 |

### 3.6 字重与字体

- 只用 **2 种字重**：`Typeface.DEFAULT`（正文/标签/副行）与 `Typeface.DEFAULT_BOLD`（标题/数值/按钮）。
- 数字开 **亚像素渲染**（`setSubpixelText(true)`），720p 小字号边缘更干净。
- 数值与单位比例：前缀（¥）`0.52em`、后缀（kWh/%/°C）`0.46em`，单位基线对齐主数值。

---

## 四、图文层级（一张卡片内的顺序）

| 层级 | 元素 | 字号 | 字重 | 颜色 |
|---|---|---|---|---|
| 1 | 主数值 | Metric 40–64 | Bold | 主文字 / 状态色 |
| 2 | 卡片标题 | Title 14–20 | Bold | 主文字 |
| 3 | 指标标签 | Label 11–16 | Regular | 次级文字（≥6:1） |
| 4 | 副行/说明/单位 | Caption 11–12 | Regular | 辅助文字（≥4.8:1） |

- 页头：时钟（Display 56, Bold）> 日期（Title 18）≈ 页码胶囊（Title 20, 强调色）> IP/城市（Label 16，辅助色）。
- 基线规则：同一组文字共用基线或按行高比例对齐，不使用魔数微调。

---

## 五、对比度与可读性（自动保障）

绘制前，主题色会按「卡片表面 = 半透明卡片合成到背景」的效果做一次 WCAG 校验：

| 用途 | 目标对比度 | 说明 |
|---|---|---|
| 次级文字 `textSub` | **≥ 6.0:1** | 标签、页码、说明 |
| 辅助文字 `textMuted` / 状态色 | **≥ 4.8:1** | 高于 WCAG AA 的 4.5，留出抗锯齿余量 |

不达标时沿背景反方向以 2% 步进提亮，直到达标（最多 50 步）。实测结果：

| 主题 | 卡片表面 | 辅助文字（修正前 → 修正后） | 修正后对比度 |
|---|---|---|---|
| door 暗夜玻璃 | `#26272C` | `#7E7A72`（3.49:1）→ `#98958E` | 4.99:1 |
| tech 科技蓝 | `#11243B` | `#60809E`（3.79:1）→ `#7692AC` | 4.84:1 |
| oled 纯黑 | `#0E1014` | `#767F8E`（4.71:1）→ `#79828F` | 4.90:1 |

> 修正只作用于「文字是否看得清」，不改变卡片、强调色与整体风格。

---

## 六、配置说明（使用者）

全部通过设备本地 HTTP 接口或配置页调整，无需重新打包。

### 6.1 主题

```bash
curl -X POST -H 'Content-Type: application/json' -d '{"theme":"door"}' http://<设备IP>:8899/api/v1/config
```

| 值 | 说明 |
|---|---|
| `door` | 中式暗夜玻璃（默认，暖金强调） |
| `tech` / `light` | 科技蓝面板（深蓝 + 青色发光，`light` 为兼容别名） |
| `oled` | 纯黑防烧屏（适合电视/OLED） |

### 6.2 字号整体缩放

```bash
curl -X POST -H 'Content-Type: application/json' -d '{"font_scale":1.0}' http://<设备IP>:8899/api/v1/config
```

- 范围 `0.7–2.0`，默认 `1.0`；
- 只影响卡片内部文字（页头时钟与页码固定阶梯）；
- 放大后仍会自动吸附到阶梯，并通过省略号保证不溢出。

### 6.3 页头样式

```bash
curl -X POST -H 'Content-Type: application/json' -d '{"header_style":"bar"}' http://<设备IP>:8899/api/v1/config
```

`bar`（88px，完整信息）/ `compact`（64px）/ `none`（无页头，卡片区更大）。

### 6.4 布局网格

```bash
curl -X POST -H 'Content-Type: application/json' -d '{
  "grid_cols": 4, "grid_rows": 4,
  "slots": [
    {"card_id":"utility","page":0,"col":0,"row":0,"col_span":2,"row_span":2},
    {"card_id":"ac","page":1,"col":0,"row":2,"col_span":2,"row_span":2}
  ]
}' http://<设备IP>:8899/api/v1/layout
```

网格变化不影响 token：字号会按新的卡片尺寸重新吸附档位。

---

## 七、使用指引（维护者 / AI）

### 7.1 调整某个文字的字号

1. 打开 [`BoardCanvasRenderer.java`](./android/src/com/zhashu/zhabao/screensaver/BoardCanvasRenderer.java)，找到该文字的推导式；
2. 只改「推导上限」，不要写死像素：

```java
// 推荐：从布局推出上限，再吸附到阶梯
float titleSize = UiTokens.type(Math.max(14f, Math.min(22f, minSide * 0.105f)) * fs, root);

// 禁止：直接写死或只做 Math.max/min
float titleSize = 15.5f;
```

3. 主数值必须用 `UiTokens.metric(...)`，文字必须用 `UiTokens.type(...)`。

### 7.2 新增一个卡片图标

1. 在 [`IconSet.java`](./android/src/com/zhashu/zhabao/screensaver/IconSet.java) 的 `build()` 里加一个 `case`，坐标一律用 0–24；
2. 只用 `moveTo/lineTo/quadTo/cubicTo/addCircle`，不要填充、不要超过 24×24；
3. 若新卡片需要专属强调色，在 `BoardCanvasRenderer.accentFor()` 增加 `case`；
4. 卡片 id 与图标 id 一致（`drawCard` 直接传 `card.id`），缺省落到四角星兜底图标。

### 7.3 新增主题

在 `palette(String theme)` 里加一个分支，**只填颜色**；对比度修正、字阶、间距、图标都会自动继承，无需重复设置。

### 7.4 验收清单（改完必看）

- [ ] 三主题 × 两页截图，无文字溢出、无图标变形、无重叠；
- [ ] 同一卡片内「主数值 > 标题 > 标签 > 副行」层级成立；
- [ ] 并排数值字号一致（可用像素测量：字高差 ≤1px）；
- [ ] 按钮高度 ≥44px（触控下限）；
- [ ] 长按中部进入编辑态，虚线描边与「取消 / 完成」胶囊正常，取消后布局不变；
- [ ] `curl /api/v1/health` 版本号与新包一致。

---

## 八、1.5.0 实机验收记录

环境：vivo Y66i A / Android 7.1.2 / 1280×720 横屏，USB adb 直连。

| 项 | 结果 |
|---|---|
| 版本 | `1.5.0` / `versionCode 6`，health / UA 同步 |
| 三主题 | door、tech、oled 均正常；辅助文字对比度 ≥4.84:1 |
| 两页 | 概览页 4 卡、控制页 4 卡（含 6 按钮卡）排版正常 |
| 图标 | 电/价/天/室/冷/灯/扫/粮/智 9 个线性图标，线宽一致、无锯齿 |
| 数值一致性 | 同一行并排数值实测字高 30px vs 29px（吸附后同级） |
| 编辑态 | 虚线描边 + 缩放手柄 + 取消/完成胶囊（高 44px），取消提示「布局未保存」 |
| 稳定性 | 反复切主题、翻页、进出编辑态无崩溃；无 ANR |

截图见 `C:\Users\11409\Documents\Trae-CN\default\.screenshots\`：
`ui150_final_p1.png`、`ui150_final_p2.png`、`ui150_tech_p1.png`、`ui150_oled_p1.png`、`ui150_edit_p2.png`。

---

## 九、已知边界

1. **极小卡片**：卡片高度 <100px 时自动切换为「标签在上、数值在下」的横向统计条，此时标签固定为 11–12px，不再跟随比例缩小。
2. **超长数值**：仍会为宽度让路而降一档（例如「-19°C ~ -10°C」），这是有意的取舍：可读性优先于绝对一致。
3. **`font_scale` 极端值**：>1.6 时密集卡片可能出现省略号，属预期保护行为。
4. **触控下限**：按钮高度由卡片布局决定，极扁卡片（高度 <44px 的按钮区）不保证 44px；正常 4×4 布局下实测 46–76px。
5. 只覆盖看板渲染；配置网页（`LocalHttpServer` 内联 HTML）不在本设计系统范围内。
