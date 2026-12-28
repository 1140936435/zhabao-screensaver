# 渣宝屏保助手 · ZhaBao ScreenSaver

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Release](https://img.shields.io/github/v/release/1140936435/zhabao-screensaver?include_prereleases&sort=semver)](https://github.com/1140936435/zhabao-screensaver/releases)
[![Platform](https://img.shields.io/badge/Platform-Android%207.0%2B%20%7C%20Windows%2010%2B-3ddc84.svg)](#适用设备)
[![APK](https://img.shields.io/badge/APK-~290%20KB-orange.svg)](https://github.com/1140936435/zhabao-screensaver/releases/latest)
[![Stars](https://img.shields.io/github/stars/1140936435/zhabao-screensaver?style=social)](https://github.com/1140936435/zhabao-screensaver/stargazers)

> 把吃灰的旧手机、闲置平板、客厅电视、小区门禁面板、智能中控屏，**1 分钟变成零广告、超低内存的家庭信息看板**。
> Android 端是纯原生 Java（0 WebView、0 跨端框架、0 第三方库）的超轻量屏保 App；同时提供同一套卡片协议的 Windows 桌面端。

![渣宝屏保助手多设备效果图](./docs/previews/00_showcase_all.png)

---

## 目录

- [项目介绍](#项目介绍)
- [功能特性](#功能特性)
- [快速开始](#快速开始)
  - [方式一：Android 屏幕（APK）](#方式一android-屏幕apk)
  - [方式二：Windows 桌面端](#方式二windows-桌面端)
  - [方式三：从源码构建](#方式三从源码构建)
- [使用方法](#使用方法)
- [项目结构](#项目结构)
- [适用设备](#适用设备)
- [文档导航](#文档导航)
- [贡献指南](#贡献指南)
- [安全与隐私](#安全与隐私)
- [开源协议](#开源协议)

---

## 项目介绍

家里的旧手机、旧平板、闲置电视、门口门禁屏，刷机太折腾、装第三方看板又臃肿还带广告。
**渣宝屏保助手**把它们变成一块「只属于这个家」的信息屏：

- 一屏看完 **电费/燃气余额与剩余天数、油价、金价、实时天气**；
- 有 NAS / Home Assistant 时，**灯光、空调、窗帘、插座、门锁、扫地机、宠物喂食器**都能直接点；
- 常驻内存约 **70–85 MB**，**1 GB 内存的老门禁也能丝滑单机跑**；
- 断电重启自动回到看板，通知横幅不会遮挡数据。

项目由两端组成，共用一套「卡片协议 + 设计 token」：

| 端 | 技术栈 | 形态 | 产物 |
|---|---|---|---|
| `android/` | 原生 Java（无 Gradle，脚本化 aapt2/d8/apksigner 构建） | 系统屏保（DreamService）/ 全屏看板 / HOME 桌面 | `ZhaBaoScreenSaver.apk`（约 290 KB） |
| `desktop/` | Electron + 原生 HTML/CSS/Inline SVG（无前端框架） | 无边框置顶看板窗口 + 控制中心 | `ZhaBaoDesk-<ver>-Setup.exe` / `-Portable.exe` |

---

## 功能特性

### 家庭数据

| 卡片 | 内容 | 数据来源 |
|---|---|---|
| 电费 / 燃气 `utility` | 余额、本期用量、按日均推算可撑天数，≤7 天橙色、≤3 天红色预警 | 手动录入 / 手机推送 / NAS 网关 / 网上国网（桌面端） |
| 油价 `market` | 按省份拉取 92 / 95 / 0# 汽油价 | 东方财富公开接口 |
| 金价 `market` | 上海金 AU9999 日内行情 | 东方财富（失败自动回落新浪 SGE） |
| 天气 `weather` | 实时温度、体感、湿度、天气描述（英文自动中文化） | wttr.in |
| 本机监控 `monitor`（桌面端） | CPU / 内存 / 磁盘 / 网络吞吐 / 电池 | Windows 系统原生接口 |

### 智能家居控制

- 两页横滑看板（**概览 / 控制**），按钮卡片直接经 NAS 网关调用 Home Assistant 服务：开灯、空调开关与温度、窗帘、插座、门锁、扫地机、喂食器；
- 点完立刻回读最新读数，长按中部进入**布局编辑**（拖动 / 缩放 / 交换，带「取消 / 完成」）；
- 也可让设备**原生直连 HA API**，自动聚合全屋耗材、空净滤芯、门锁与传感器低电量。

### 显示与体验

- **七套主题**：`door` 中式暗夜玻璃、`tech` 现代白板、`oled` 纯黑防烧屏、`glass` / `glassLight` 透明磨砂（深浅）、`liquid` / `liquidLight` 液态玻璃（iOS 26 风格：边缘位移折射 + 镜面高光 + 色散，深浅），全部通过 WCAG AA 对比度自动校验（详见 [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) 与 [docs/LIQUID_GLASS_REFERENCE.md](./docs/LIQUID_GLASS_REFERENCE.md)）；
- **Bento 网格排版引擎**：按电视 / 平板 / 带鱼门禁 / 方屏 / 旧手机自动排布与调字号，AI 读取 [AI_LAYOUT_GUIDE.md](./AI_LAYOUT_GUIDE.md) 即可自主排版；
- **断电重启自动回到看板**：注册为 HOME 桌面 + 开机广播兜底拉起；看板期间常驻「勿扰」，微信等通知横幅不再遮挡页头；
- **零电脑配置**：App 内置配置页，同一 Wi-Fi 下手机扫码即可改城市、主题、模块与接口令牌；
- **多显示器**（桌面端）：每个实例都是完整看板，托盘菜单可把看板投到任意显示器，位置与尺寸持久化。

### 面向 AI 的安装设计

仓库内置 [AI_INSTALL.md](./AI_INSTALL.md) 防呆剧本：把这段文字发给任意 AI（豆包 / WorkBuddy / Cursor / Claude 等），它会先问清设备型号与家里是否有 NAS / HA，教你开启 ADB，再一键装包、按屏幕尺寸排版。

```text
请访问 https://github.com/1140936435/zhabao-screensaver 并严格按里面的 AI_INSTALL.md 剧本执行：
先问清我的安卓设备型号和家里有没有 NAS / Home Assistant，教我开启 ADB（如需），
再一键帮我装好安装包并按屏幕尺寸自动排好版，帮我接通所在城市的电费燃气自动更新。
```

---

## 快速开始

> 安装包统一放在 [Releases](https://github.com/1140936435/zhabao-screensaver/releases/latest)：APK 约 290 KB，Windows 安装包约 116 MB / 便携版约 105 MB。仓库本身只提交源码，不提交二进制。

### 方式一：Android 屏幕（APK）

1. 在 Releases 下载 `ZhaBaoScreenSaver.apk`，用 U 盘 / 微信 / 浏览器传到屏幕并安装（Android 7.0+）；
2. 打开 App，点「全屏看板」；或在系统「屏保 / 互动屏保」里选择「渣宝屏保助手」；
3. 同一 Wi-Fi 下，用手机浏览器打开 `http://<屏幕IP>:8899`，选主题、填城市、录入电费燃气，保存即生效；
4. **建议**：在系统权限里打开「自启动 / 后台弹出界面」，并授予「勿扰模式访问权限」，断电重启后会自动回到看板。

门禁 / 电视 / 封闭中控屏通常需要先开一次 ADB，可参考 [DEVICES.md](./DEVICES.md) 与 [AI_INSTALL.md](./AI_INSTALL.md) 的探测步骤。

### 方式二：Windows 桌面端

1. 下载 `ZhaBaoDesk-<版本>-Setup.exe` 安装（可选目录、创建快捷方式），或直接运行 `-Portable.exe` 免安装；
2. 启动后托盘常驻，左键托盘图标打开**控制中心**：分区与卡片、数据源、主题、城市、接口令牌、本机自检；
3. 控制中心 →「桌面看板」打开无边框看板窗口；托盘菜单可把看板移动到任意显示器；
4. 配置与缓存保存在 `%APPDATA%\zhabao-desktop`（`config.json` / `ext_cards.json`），安装版与便携版共用，卸载不删除。

全局快捷键：`Ctrl+Alt+H` 显隐看板 · `Ctrl+Alt+P` 控制中心 · `Ctrl+Alt+R` 立即刷新 · `Ctrl+Alt+S` 一键自检 · `Ctrl+Alt+T` 循环主题。

### 方式三：从源码构建

**Android（无需 Gradle）**：需要 JDK 11+ 与 Android SDK `build-tools`（aapt2 / d8 / apksigner）。

```bash
# Linux / macOS
bash android/build.sh
# Windows（Git Bash）
bash android/build-win.sh
```

产物：`dist/ZhaBaoScreenSaver.apk`。首次构建脚本会在 `android/keystore/` 生成仅用于调试的密钥（已被 .gitignore 排除）。

**Windows 桌面端**：需要 Node.js 18+。

```bash
cd desktop
npm install            # 安装 electron / electron-builder 等依赖
npm start              # 开发运行
npm test               # 单元测试（node --test）
npm run dist           # 打包 NSIS 安装包 + 便携版 → desktop/dist/
```

---

## 使用方法

### 配置

| 项目 | 位置 | 说明 |
|---|---|---|
| 主题 | 配置页 / 控制中心 / 托盘 | `door` / `tech` / `oled` / `glass` / `glassLight` |
| 城市与省份 | 配置页 | 决定天气与油价，默认北京 |
| 模块开关 | 配置页 | `utility,oil,gold,weather` 任意组合 |
| 数据源 | 配置页（桌面端为「数据源」页） | 填返回 `/zhabao.json` 的 NAS 网关地址，留空即不启用 |
| 接口令牌 | 配置页 | 填了之后除健康检查外都需带 `X-Zhb-Token` |
| Home Assistant | 配置页 / `zhabaoctl.py config-ha` | HA 地址 + 长期访问令牌 + 勾选实体 |

### 家里有 NAS / Home Assistant 怎么接？

| 环境 | 推荐路线 | 能显示什么 |
|---|---|---|
| **L1 纯单机** | 屏幕 APK + 手机扫码配置 | 电费、燃气、油价、金价、天气（手动录入或推送） |
| **L2 有 NAS** | 屏幕 APK + NAS 跑零依赖推送脚本 | L1 全部 + NAS 负载/磁盘/自定义卡片（股票、影视、快递、3D 打印等） |
| **L3 有 HA** | 屏幕 APK 原生直连 HA API | L1 全部 + 全屋耗材、滤芯、传感器低电量（AI 自动扫描实体） |
| **L4 NAS + HA** | HA 供全屋数据 + NAS 聚合或整屏渲染 | 多卡片聚合推送，或 `remote_image` 模式每 30 秒上屏一张高定整屏 PNG |

完整步骤见 [docs/NAS_AND_HA_GUIDE.md](./docs/NAS_AND_HA_GUIDE.md)，推送脚本模板见 [tools/nas_pusher_example.py](./tools/nas_pusher_example.py)。

### 推送自己的数据（HTTP API）

两端都监听 `0.0.0.0:8899`，协议一致，核心接口：

```bash
# 健康检查
curl http://<设备IP>:8899/api/v1/health

# 推送一张自定义卡片
curl -X POST http://<设备IP>:8899/api/v1/cards/stock \
  -H 'Content-Type: application/json' \
  -H 'X-Zhb-Token: <令牌，未设置可省略>' \
  -d '{"title":"自选股","items":[{"k":"贵州茅台","v":"1680.00"}]}'

# 更新电费 / 燃气
curl -X POST http://<设备IP>:8899/api/v1/utility \
  -H 'Content-Type: application/json' \
  -d '{"elec_balance":86.42,"gas_balance":132.10}'
```

全部接口、卡片原语（kv / progress / metric / button）与 HA 接入细节见 [API_PROTOCOL.md](./API_PROTOCOL.md)。

### 部署辅助脚本

```bash
python3 tools/zhabaoctl.py doctor --json     # 检查 adb / APK / 环境
python3 tools/zhabaoctl.py probe --target <IP> --json
python3 tools/zhabaoctl.py install --target <IP> --city "长春" --theme door --modules utility,oil,gold,weather --json
```

脚本仅依赖 Python 标准库与 `adb`，详细用法见 [AI_INSTALL.md](./AI_INSTALL.md)。

---

## 项目结构

```text
zhabao-screensaver/
├── android/                    # 原生 Android 看板（Java，无 Gradle）
│   ├── AndroidManifest.xml
│   ├── src/com/zhashu/zhabao/screensaver/
│   │   ├── BoardView.java              # 双页横滑看板与手势
│   │   ├── BoardCanvasRenderer.java    # 卡片绘制、度量与主题
│   │   ├── ConfigStore.java            # 配置持久化（应用私有目录）
│   │   ├── DataFetcher.java            # 天气/油价/金价/数据源/HA
│   │   ├── LocalHttpServer.java        # 8899 配置页与推送 API
│   │   ├── CoreService.java            # 前台服务与定时刷新
│   │   ├── ZhaBaoDreamService.java     # 系统屏保入口
│   │   └── ...
│   ├── res/                    # 图标、屏保元数据
│   ├── build.sh / build-win.sh # aapt2 + d8 + apksigner 构建脚本
│   └── keystore/               # 本地调试密钥（不提交）
├── desktop/                    # Windows 桌面端（Electron）
│   ├── src/main/               # 主进程：窗口/托盘/配置/卡片/数据源/API/自检
│   ├── src/preload/            # contextIsolation 白名单 IPC
│   ├── src/renderer/           # board（看板）/ panel（控制中心）/ shared（组件与 token）
│   ├── build/                  # 图标源图与 make-icons.ps1
│   └── tests/                  # node --test 单元测试
├── tools/                      # zhabaoctl 部署 CLI、NAS 推送示例、预览图生成
├── docs/                       # 效果图 + NAS / HA 接入指南
├── AI_INSTALL.md               # 面向 AI 的防呆安装剧本
├── AI_LAYOUT_GUIDE.md          # Bento 排版指南
├── API_PROTOCOL.md             # 卡片 Push API 与 HA 协议
├── DESIGN_SYSTEM.md            # 设计系统（字号/图标/间距/对比度）
├── DESKTOP.md                  # 桌面端详细说明
├── DEVICES.md                  # 安卓门禁与屏幕兼容清单
├── WATER_ADAPTERS.md           # 历史水务适配（v1.3 起下线，仅存档）
└── LICENSE                     # MIT
```

构建产物（`dist/`、`desktop/dist/`、`android/build/`、`node_modules/`、本地配置与密钥）全部被 [.gitignore](./.gitignore) 排除。

---

## 适用设备

| 设备类型 | 最低要求 | 推荐运行方式 |
|---|---|---|
| 旧手机 / 旧平板 / 中控屏 / 电视 | Android 7.0+，1 GB 内存，连 Wi-Fi | 直接安装 APK，点「全屏看板」或设为系统屏保 |
| 小区安卓门禁面板（狄耐克 / 立林 / 冠林 / NEXHome 等） | Android 7.0+，1 GB 内存，可开一次 ADB 或 U 盘装包 | `zhabaoctl install` 一键装包，启用系统屏保（免 root，来电秒退） |
| Windows 电脑 / 一体机 / 副屏 | Windows 10 1809+，x64，2 GB 内存 | 安装 `ZhaBaoDesk-Setup.exe` 或运行便携版 |

兼容性清单与实测记录见 [DEVICES.md](./DEVICES.md)，欢迎提 PR 补充型号。

---

## 文档导航

| 文档 | 内容 |
|---|---|
| [AI_INSTALL.md](./AI_INSTALL.md) | 面向 AI 的防呆安装剧本（L1–L4 自动分流） |
| [AI_LAYOUT_GUIDE.md](./AI_LAYOUT_GUIDE.md) | 多屏幕 Bento 网格排版指南 |
| [API_PROTOCOL.md](./API_PROTOCOL.md) | 开放卡片 Push API 与 Home Assistant 协议 |
| [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) | 设计系统 1.0：字号阶梯、图标规范、间距、对比度 |
| [DESKTOP.md](./DESKTOP.md) | Windows 桌面端功能与目录说明 |
| [docs/NAS_AND_HA_GUIDE.md](./docs/NAS_AND_HA_GUIDE.md) | NAS / Home Assistant 接入与 HA Docker 部署模板 |
| [DEVICES.md](./DEVICES.md) | 安卓门禁与屏幕兼容性清单 |
| [SKILL.md](./SKILL.md) | 标准 Agent Skill 定义（支持自动加载技能的客户端可直接识别） |
| [WATER_ADAPTERS.md](./WATER_ADAPTERS.md) | 历史水务适配表（v1.3 起已下线，仅存档） |

---

## 贡献指南

欢迎 Issue 与 PR，尤其是**新设备兼容性报告**、**NAS / HA 接入脚本**与**多语言文案**。

1. Fork 本仓库并从 `main` 切出分支：`feat/xxx`、`fix/xxx`、`docs/xxx`；
2. 遵守现有约束：
   - Android 端保持**纯原生 Java、零第三方依赖**，界面绘制统一走 `UiTokens` / `BoardCanvasRenderer`；
   - 桌面端渲染层保持 `contextIsolation: true`、`nodeIntegration: false`，不引入前端框架；
   - 任何颜色、字号、间距改动需符合 [DESIGN_SYSTEM.md](./DESIGN_SYSTEM.md) 的对比度与阶梯规范；
   - **禁止提交**任何真实账号、密码、令牌、内网地址、设备序列号、`config.json` 或构建产物；
3. 本地验证：

   ```bash
   cd desktop && npm install && npm test        # 桌面端单元测试
   bash android/build-win.sh                    # Android 可编译出 APK
   ```

4. 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：`feat:` / `fix:` / `docs:` / `refactor:` / `chore:`，一个 PR 只做一件事；
5. PR 描述写清：改动目的、验证方式（设备型号 / 系统版本 / 截图）、对协议或配置字段的影响。

提 Issue 时请附：设备型号与 Android 版本、屏幕分辨率、复现步骤、相关日志（**请先删除 IP、序列号与令牌**）。

---

## 安全与隐私

- 账号、密码、HA 令牌、接口令牌等**只保存在设备本机**（Android 应用私有目录 / `%APPDATA%\zhabao-desktop`），不会上传任何服务器；
- 仓库与提交历史中**不含**任何真实凭据、内网地址、设备序列号或个人配置，`.gitignore` 已排除 `config.json`、`*.keystore`、依赖与构建产物；
- 端口 `8899` 默认仅用于局域网，建议设置接口令牌后再对外开放；
- 发现安全问题请**不要公开提 Issue**，请通过仓库 Security 页面的私密报告渠道联系维护者。

---

## 开源协议

本项目基于 [MIT License](./LICENSE) 开源。水电燃气等外部数据接口仅供个人家庭设备自查使用，请遵守各数据提供方的服务条款。
