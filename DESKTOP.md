# DESKTOP.md · 渣宝桌面（Windows 桌面组件版）

> 基于 Android 看板 **zhabao-screensaver 1.5.0** 的同一套卡片协议与设计 token 重建的 Windows 桌面端。
> 纯 Electron（主进程 Node + 渲染层 HTML/CSS/inline SVG），无第三方运行时依赖；
> 产物：NSIS 安装包 + 免安装便携 exe。

---

## 1. 交付物

| 文件 | 说明 |
|---|---|
| `ZhaBaoDesk-1.0.0-Setup.exe`（116 MB） | NSIS 安装包（可选安装目录、创建桌面/开始菜单快捷方式、可静默 `/S` 安装） |
| `ZhaBaoDesk-1.0.0-Portable.exe`（105 MB） | 免安装单文件 exe，双击即用 |
| `desktop/dist/win-unpacked/` | 解包目录（排障用，可整体拷贝运行） |
| `desktop/` | 源码：主进程 / 渲染层 / 打包脚本 |

两个 exe 同时放在 `desktop/dist/` 与 GitHub Releases（仓库内不提交二进制，构建方法见第 7 节）。

系统要求：Windows 10 1809 及以上（含 Windows 11），x64，2GB 内存起。
配置与卡片缓存保存在 `%APPDATA%\zhabao-desktop`（`config.json` / `ext_cards.json`），
安装版与便携版共用同一份配置，卸载不会删除配置。

---

## 2. 桌面组件（悬浮窗口）

每个组件都是一个独立的无边框透明置顶窗口，卡片组可以在控制中心自由组合。

| 操作 | 方式 |
|---|---|
| 移动 | 鼠标拖拽组件顶部条（悬停时出现），靠近屏幕边缘 22px 自动吸附 |
| 调整尺寸 | 拖拽右下角斜纹手柄；或右键 →「组件尺寸」预设（紧凑/标准/宽屏/大屏/高度自适应） |
| 微调 | `Alt` + 方向键移动 8px；`Alt` + `Ctrl` + 方向键改尺寸 |
| 置顶显示 | 右键菜单 / 组件顶部条图钉按钮 / 控制中心图钉；置顶后始终浮在其它窗口之上 |
| 锁定位置 | 右键菜单「锁定位置与尺寸」，避免误拖；`Ctrl+Alt+E` 可一键锁定/解锁全部 |
| 透明度 | 右键 →「透明度」100% / 96% / 90% / 82% |
| 拆分卡片 | 右键某张卡片 →「将「xx」作为独立组件悬浮」 |
| 关闭 / 恢复 | 右键「关闭此组件」，在控制中心「桌面组件」重新打开 |

组件位置、尺寸、置顶、透明度、锁定状态全部写入配置并持久化（`widgets` 字段），重启后原位恢复。

### 全局快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+Alt+H` | 显示 / 隐藏全部组件 |
| `Ctrl+Alt+P` | 打开控制中心 |
| `Ctrl+Alt+E` | 一键锁定 / 解锁全部组件 |
| `Ctrl+Alt+R` | 立即刷新数据 |
| `Ctrl+Alt+S` | 一键自检并打开自检页 |
| `Ctrl+Alt+T` | 循环切换主题（door → tech → oled → glass → glassLight） |

托盘图标左键 = 打开控制中心；右键 = 显示/隐藏、刷新、自检、主题、数据目录、退出。

---

## 3. 卡片与功能（保留 Android 版全部核心逻辑）

内置 4 张 + 数据源下发（本机当前 5 张，共 9 张）：

| 卡片 | 数据来源 | 说明 |
|---|---|---|
| 电费与燃气 `utility` | 数据源 `/zhabao.json` + 手动录入 | 余额、本期用量、按日均推算可撑天数，≤7 天橙、≤3 天红；自动充值逻辑保留 |
| 油价与金价 `market` | 东方财富公开接口 | 按省份拉 92/95/0# 汽油价；上海金 AU9999 日 K（东财不通时自动回落新浪 SGE 现货行情） |
| 天气 `weather` | wttr.in | 实时温度、体感、湿度、天气描述（英文自动中文化） |
| 空调 / 灯光 / 扫地机器人 / 宠物喂食器 / 室内环境 | NAS 网关卡片 | 全部 kv / progress / metric / button 原语，动作按钮 POST 回网关 `/zhabao/action` |
| 本机监控 `monitor` | 当前电脑 | CPU（原生 os 采样）、内存、磁盘（statfs）、网络吞吐（Get-NetAdapterStatistics）、电池（Win32_Battery） |

七套主题与 Android 同源：`door` 中式暗夜玻璃、`tech` 科技蓝面板、`oled` 纯黑防烧屏、`glass` / `glassLight` 透明磨砂（深色 / 浅色）、`liquid` / `liquidLight` 液态玻璃（深色 / 浅色）；
次级文字 ≥6.0:1、辅助文字与状态色 ≥4.8:1 的 WCAG 对比度校正由主进程按主题实时计算后注入。

### 毛玻璃主题（glass / glassLight）

样式与折射引擎集中在 [`desktop/src/renderer/shared/liquid-glass.css`](./desktop/src/renderer/shared/liquid-glass.css) 与 [`liquid-glass.js`](./desktop/src/renderer/shared/liquid-glass.js)，未启用时零副作用；参数取自公开的 iOS 26 Liquid Glass 实现（详见 [docs/LIQUID_GLASS_REFERENCE.md](./docs/LIQUID_GLASS_REFERENCE.md)）：

| 参数 | 深色 `glass` | 浅色 `glassLight` | 说明 |
|---|---|---|---|
| 玻璃底色 | `rgba(255,255,255,.10)` | `rgba(255,255,255,.34)` | 液态玻璃靠边缘折光分界，不靠白度 |
| 模糊 / 饱和 | `blur(4–10px)` / `saturate(150–180%)` | 同左 | 模糊大于 12px 就退回磨砂质感 |
| 位移折射 | `feDisplacementMap scale 40–60` | 同左 | 按圆角 SDF 贴图弯折边缘，中心保持平坦 |
| 弯折厚度 | `bezel ≤ min(24px, 短边×0.18)` | 同左 | 超过短边 1/4 会导致中心也变形 |
| 边缘光泽 | 上沿 `.6` / 下沿 `.15` / 发丝边 `.2` | `.9` / `.25` / `.55` | 三重内阴影模拟玻璃厚度 |
| 色散 | 弹层 `chroma 0.06` | 同左 | 仅小面积组件开启三通道位移 |
| 镜面高光 | 随指针移动 `--lg-spec-x/y` | 同左 | 默认左上主光，指针进入后跟随 |

覆盖范围：侧栏、顶栏、Toast 弹层、看板分区（真实折射）；内容卡片、按钮、表单、开关、胶囊标签、主题卡（只做光泽层，避免滚动时逐帧重采样）。不支持 `backdrop-filter: url()` 时自动退化为高不透明底色。

### 液态玻璃外观（可调）

控制中心「数据源与主题 → 液态玻璃外观」提供六项实时调节，最后写入 `config.json`：

| 配置项 | 范围 | 默认 | 作用 |
|---|---|---|---|
| `liquidOpacity` | 0–60% | 10% | 玻璃填充不透明度，0 只剩边缘高光 |
| `liquidTint` | 颜色 | `#ffffff` | 玻璃色调，可偏灰 / 偏暖 |
| `liquidRefraction` | 0–100 | 40 | 液态感（边缘折射位移强度），0 为完全平直 |
| `liquidGlow` | 0–40% | 16% | 跟随鼠标的镜面光晕强度 |
| `liquidGlowSize` | 0–100 | 30 | 光晕大小（光斑直径） |
| `liquidBackdrop` | 0–100 | 30 | 桌面透视：100 时底色完全透明，可直接看清桌面壁纸 |

> 说明：Chromium 的 `backdrop-filter` 只能采样窗口内部内容，无法模糊窗口外的桌面，因此透视率越高越接近「纯透明玻璃」而不是「桌面磨砂」。

---

## 4. 本地测试能力（无需部署测试环境）

控制中心 →「本机自检」，或托盘「一键自检本机」，或 `POST /api/v1/selftest`。共 9 项，全部读取真实系统资源：

1. 系统与显示器（Windows 版本、架构、主机名、显示器数量与分辨率/缩放）
2. CPU / 内存 / 磁盘真实读数
3. 电池 / 电源接口（台式机显示 AC 供电）
4. 网络接口（网卡名、本机 IPv4、上下行速率）
5. 磁盘读写性能（4MB 写入/读取实测耗时）
6. 本地 API 回环（127.0.0.1:8899 健康检查）
7. 数据源连通（NAS 网关握手、版本、外部卡片数）
8. UI 事件循环延迟（<12ms 视为流畅）
9. 桌面窗口能力（悬浮组件数、透明/置顶/无边框、开机自启状态）

「刷新本机指标」可随时读取一次当前 CPU/内存/磁盘/网络快照。

---

## 5. 与 Android 版一致的本地 HTTP 接口

监听 `0.0.0.0:8899`（端口可在控制中心修改），局域网内手机、脚本可直接推送。

| 接口 | 说明 |
|---|---|
| `GET /api/v1/health` | 健康检查（app/version/theme/cards_count/ip 等） |
| `GET｜POST /api/v1/config` | 配置读写（主题、城市、模块、数据源、HA、端口、令牌） |
| `POST｜DELETE /api/v1/cards/{id}` | 推送 / 删除自定义卡片 |
| `GET /api/v1/cards` | 当前全部卡片（桌面端新增，便于脚本核对） |
| `POST /api/v1/utility` | 电费 / 燃气 Webhook |
| `POST /api/v1/datasource/test` | 数据源连通探测 |
| `POST /api/v1/layout` | 布局下发（桌面端转为组件卡片顺序） |
| `POST /api/v1/action` | 触发卡片按钮动作 |
| `GET /api/v1/monitor` | 本机系统资源快照（桌面端新增） |
| `POST /api/v1/selftest` | 触发一键自检 |
| `GET｜POST /api/v1/widgets` | 桌面组件配置（桌面端扩展） |

设置 `apiToken` 后，除 `/api/v1/health` 与首页外均需 `X-Zhb-Token`。

---

## 6. 目录结构

```
desktop/
├─ package.json            # electron / electron-builder 配置
├─ build/                  # 图标（icon.ico / icon.png，由 make-icons.ps1 生成）
├─ src/
│  ├─ main/
│  │  ├─ main.js           # 生命周期、组件窗口、托盘、快捷键、右键菜单、IPC
│  │  ├─ config.js         # 配置仓（%APPDATA%\zhabao-desktop\config.json，原子写入）
│  │  ├─ store.js          # 卡片仓库 + 数据源同步 + 动作派发
│  │  ├─ cards.js          # 卡片构建（电费/行情/天气/HA/本机监控）
│  │  ├─ fetcher.js        # HTTP 拉取（NAS / 油价 / 金价 / 天气 / HA / 动作）
│  │  ├─ monitor.js        # 本机 CPU/内存/磁盘/网络/电池采集
│  │  ├─ theme.js          # 三主题 + WCAG 对比度校正 + 每卡强调色
│  │  ├─ server.js         # 本地 8899 HTTP API（协议兼容）
│  │  └─ selftest.js       # 9 项本机自检
│  ├─ preload/preload.js   # contextIsolation 白名单 IPC
│  └─ renderer/
│     ├─ shared/           # tokens.css / cards.css / icons.js / cardview.js
│     ├─ widget/           # 悬浮组件页面（拖拽、缩放、右键、快捷键）
│     └─ panel/            # 控制中心（组件 / 卡片 / 数据源 / 自检 / 关于）
└─ dist/                   # 打包产物
```

渲染安全：全部窗口 `contextIsolation: true`、`nodeIntegration: false`，并启用 CSP；
渲染层只能通过 preload 暴露的白名单方法访问主进程能力。

---

## 7. 兼容性与稳定性验证

| 项目 | 结果 |
|---|---|
| 操作系统 | Windows 10 22H2（10.0.19045，x64）实机运行；Electron 45 官方支持 Win10 1809+ / Win11 |
| 运行时 | Electron 45.8.2 / Chromium 156 / Node 24 |
| 显示 | 1920×1080 @100% 单显示器；多显示器与高 DPI 由 `screen` 工作区约束兜底，组件不会移出可视区域 |
| 交互 | 拖拽移动（实测 640,32 → 535,142 并落盘）、手柄缩放（实测 600×448 → 553×401 并落盘）、屏幕边缘吸附、右键菜单（置顶/锁定/尺寸/透明度/刷新/控制中心/关闭）、全局快捷键 `Ctrl+Alt+H` 隐藏与恢复全部组件，均已实机验证 |
| 自检 | 9/9 通过（CPU 34%、内存 9.6/31.8GB、磁盘可用 316GB、网络 11.4KB/s↓、API 回环 10ms、数据源 21ms、事件循环延迟 7.3ms） |
| 数据 | 数据源 9 张卡片全部上屏，动作按钮走网关 `/zhabao/action` |
| 安装包 | 静默安装 → 安装到 `%LOCALAPPDATA%\Programs\ZhaBaoDesk`、桌面与开始菜单生成「渣宝桌面」快捷方式、启动后接口 200 → 静默卸载后目录与快捷方式全部清理 |
| 便携版 | 从交付目录直接双击运行，接口 200、9 张卡片正常刷新 |
| 稳定性 | 常驻托盘运行，组件刷新为增量 DOM 更新（不重建卡片，滚动与悬停状态不丢失）；透明窗口显式关闭系统遮挡优化，避免后台停止绘制 |

已知限制：
- Android 专属的「整屏远程拉图屏保（render_mode=remote_image）」不适用于桌面组件形态，桌面端不做该模式；
- 透明窗口在部分显卡驱动下无法被系统截图工具按窗口捕获（截屏取桌面像素正常），不影响显示；
- 「开机自启」仅在安装版生效（便携版无注册表项），可在控制中心开关。
