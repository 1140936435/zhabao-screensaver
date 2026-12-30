'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { normalizeSections, normalizePanels } = require('./layout');

/** 与 Android 版 ConfigStore 字段保持一致的配置仓（JSON 文件，原子写入）。 */
const DEFAULTS = {
  theme: 'door', // door | tech | oled | glass | glassLight | liquid | liquidLight
  // 液态玻璃外观（仅对 liquid / liquidLight 生效）
  liquidOpacity: 10, // 玻璃底色不透明度 0–60%
  liquidTint: '#ffffff', // 玻璃色调
  liquidRefraction: 40, // 液态感（边缘折射强度）0–100
  liquidGlow: 16, // 跟随鼠标的光晕强度 0–40
  liquidGlowSize: 18, // 光晕大小 0–100
  liquidBackdrop: 30, // 桌面透视 0–100（100 = 完全看清桌面壁纸）
  city: '北京',
  province: '北京',
  modules: 'utility,oil,gold,weather',
  fontScale: 1.0,

  // 留空即不启用数据源；首次运行请在面板「数据源」中填入自己的 NAS / Home Assistant 网关地址。
  dataSourceUrl: '',
  dataSourceSec: 120,
  refreshSec: 60,

  elecBalance: null,
  elecUsage: '',
  elecMonthCost: 0,
  elecAutoPay: false,
  // 数据源下发的「本月累计用电 / 近 7 天用电」（度），-1 表示未提供
  elecUsageThisMonth: -1,
  elecUsageWeek: -1,
  elecSource: '',
  elecSourceAt: 0,
  gasBalance: -1,
  gasUsage: '',
  gasMonthCost: 0,
  gasAutoPay: false,

  sgccEnabled: false,
  sgccAccount: '',
  sgccPasswordMd5: '',
  sgccConsTail: '',

  haEnabled: false,
  haUrl: '',
  haToken: '',
  haEntities: [],

  httpPort: 8899,
  apiToken: '',
  launchAtLogin: false,
  startHidden: false,
  monitorEnabled: true,

  // 主面板中的功能分区。cards 中的 '__external__' 展开为数据源下发的全部卡片。
  sections: [
    { id: 'w-overview', name: '能效概览', cards: ['utility', 'market', 'weather'], enabled: true, collapsed: false },
    { id: 'w-local', name: '本机监控', cards: ['monitor'], enabled: true, collapsed: false },
    { id: 'w-smart', name: '智能家居', cards: ['__external__'], enabled: true, collapsed: false }
  ],

  // 每个实例都是完整桌面看板。新增实例并指定 displayId 即可复制到副屏，无需拆分卡片结构。
  panels: [{ id: 'main', kind: 'board', displayId: 'primary', bounds: null, maximized: false, alwaysOnTop: false, visible: true }]
};

const CONFIG_KEYS = Object.keys(DEFAULTS);

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

class ConfigStore {
  constructor() {
    this.dir = app.getPath('userData');
    this.file = path.join(this.dir, 'config.json');
    this.data = clone(DEFAULTS);
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        const merged = Object.assign(clone(DEFAULTS), raw);
        if (!Array.isArray(raw.sections) && Array.isArray(raw.widgets)) merged.sections = raw.widgets;
        if (!Array.isArray(raw.panels)) {
          merged.panels = clone(DEFAULTS.panels);
          merged.panels[0].bounds = raw.panelBounds || null;
          merged.panels[0].visible = raw.widgetVisible !== false;
        }
        delete merged.widgets;
        delete merged.panelBounds;
        delete merged.widgetVisible;
        this.data = this.normalize(merged);
        this.save();
      }
    } catch (err) {
      console.error('[config] 读取失败，使用默认配置:', err.message);
    }
    return this.data;
  }

  normalize(obj) {
    if (!['door', 'tech', 'oled', 'glass', 'glassLight', 'liquid', 'liquidLight', 'light'].includes(obj.theme)) obj.theme = 'door';
    if (obj.theme === 'light') obj.theme = 'tech';
    const num = (v, min, max, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
    };
    obj.liquidOpacity = num(obj.liquidOpacity, 0, 60, 10);
    obj.liquidRefraction = num(obj.liquidRefraction, 0, 100, 40);
    obj.liquidGlow = num(obj.liquidGlow, 0, 40, 16);
    obj.liquidGlowSize = num(obj.liquidGlowSize, 0, 100, 18);
    obj.liquidBackdrop = num(obj.liquidBackdrop, 0, 100, 30);
    obj.liquidTint = /^#[0-9a-f]{6}$/i.test(String(obj.liquidTint || '')) ? String(obj.liquidTint) : '#ffffff';
    obj.city = String(obj.city || '北京').trim() || '北京';
    obj.province = String(obj.province || '北京');
    obj.fontScale = Math.max(0.7, Math.min(2.0, Number(obj.fontScale) || 1));
    obj.dataSourceSec = Math.max(20, Math.min(86400, Number(obj.dataSourceSec) || 120));
    obj.refreshSec = Math.max(20, Math.min(3600, Number(obj.refreshSec) || 60));
    obj.httpPort = Math.max(1024, Math.min(65535, Number(obj.httpPort) || 8899));
    obj.dataSourceUrl = String(obj.dataSourceUrl || '').trim();
    obj.elecSource = obj.elecSource === 'sgcc' ? 'sgcc' : '';
    obj.elecSourceAt = Number(obj.elecSourceAt) || 0;
    // 余额：null 表示未录入（-1 为历史哨兵值），负数表示欠费
    const eb = Number(obj.elecBalance);
    obj.elecBalance = obj.elecBalance == null || eb === -1 || !Number.isFinite(eb) ? null : eb;
    // 燃气同一口径：-1 是历史「未录入」哨兵值，必须归为 null，否则会显示成「欠费 ¥1.00」
    const gb = Number(obj.gasBalance);
    obj.gasBalance = obj.gasBalance == null || gb === -1 || !Number.isFinite(gb) ? null : gb;
    // 电费统一以 NAS 采集端为准：桌面直连国网默认关闭，需要时在控制中心手动开启
    obj.sgccEnabled = obj.sgccEnabled === true;
    obj.sgccAccount = String(obj.sgccAccount || '').trim();
    obj.sgccPasswordMd5 = String(obj.sgccPasswordMd5 || '').trim().toLowerCase();
    obj.sgccConsTail = String(obj.sgccConsTail || '').trim();
    if (!Array.isArray(obj.haEntities)) obj.haEntities = [];
    obj.sections = normalizeSections(obj.sections, DEFAULTS.sections);
    obj.panels = normalizePanels(obj.panels, null);
    return obj;
  }

  get() {
    return this.data;
  }

  getSection(id) {
    return this.data.sections.find((section) => section.id === id) || null;
  }

  getPanel(id) {
    return this.data.panels.find((panel) => panel.id === id) || null;
  }

  /** 合并写入（未知字段忽略），返回是否发生变更。 */
  patch(partial, opts) {
    if (!partial || typeof partial !== 'object') return false;
    const before = JSON.stringify(this.data);
    for (const key of Object.keys(partial)) {
      if (!CONFIG_KEYS.includes(key)) continue;
      if (key === 'sections' || key === 'panels') {
        const current = this.data[key];
        this.data[key] = Array.isArray(partial[key])
          ? partial[key].map((item) => {
              const old = current.find((entry) => entry.id === item.id);
              return old ? Object.assign({}, old, item) : item;
            })
          : current;
      } else {
        this.data[key] = partial[key];
      }
    }
    this.data = this.normalize(this.data);
    const changed = JSON.stringify(this.data) !== before;
    if (changed && !(opts && opts.silent)) this.save();
    return changed;
  }

  updateSection(id, patch) {
    const section = this.getSection(id);
    if (!section) return false;
    Object.assign(section, patch);
    this.data = this.normalize(this.data);
    this.save();
    return true;
  }

  addSection(section) {
    const id = section.id || `s-${Date.now().toString(36)}`;
    if (this.getSection(id)) return null;
    this.data.sections.push(
      Object.assign({ id, name: '新分区', cards: ['monitor'], enabled: true, collapsed: false }, section, { id })
    );
    this.data = this.normalize(this.data);
    this.save();
    return this.getSection(id);
  }

  removeSection(id) {
    const before = this.data.sections.length;
    this.data.sections = this.data.sections.filter((section) => section.id !== id);
    if (this.data.sections.length !== before) {
      this.save();
      return true;
    }
    return false;
  }

  updatePanel(id, patch) {
    const panel = this.getPanel(id);
    if (!panel) return false;
    Object.assign(panel, patch);
    this.data = this.normalize(this.data);
    this.save();
    return true;
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const text = JSON.stringify(this.data, null, 2);
      // 定时同步 / 窗口移动会频繁触发保存，内容没变就跳过同步写盘
      if (text === this._savedText) return;
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, text, 'utf8');
      fs.renameSync(tmp, this.file);
      this._savedText = text;
    } catch (err) {
      console.error('[config] 保存失败:', err.message);
    }
  }
}

module.exports = { ConfigStore, DEFAULTS };
