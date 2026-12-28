'use strict';

const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const { normalizeSections, normalizePanels } = require('./layout');

/** 与 Android 版 ConfigStore 字段保持一致的配置仓（JSON 文件，原子写入）。 */
const DEFAULTS = {
  theme: 'door', // door | tech | oled
  city: '北京',
  province: '北京',
  modules: 'utility,oil,gold,weather',
  fontScale: 1.0,

  // 留空即不启用数据源；首次运行请在面板「数据源」中填入自己的 NAS / Home Assistant 网关地址。
  dataSourceUrl: '',
  dataSourceSec: 120,
  refreshSec: 60,

  elecBalance: -1,
  elecUsage: '',
  elecMonthCost: 0,
  elecAutoPay: false,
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
    if (!['door', 'tech', 'oled', 'light'].includes(obj.theme)) obj.theme = 'door';
    if (obj.theme === 'light') obj.theme = 'tech';
    obj.city = String(obj.city || '长春').trim() || '长春';
    obj.province = String(obj.province || '吉林');
    obj.fontScale = Math.max(0.7, Math.min(2.0, Number(obj.fontScale) || 1));
    obj.dataSourceSec = Math.max(20, Math.min(86400, Number(obj.dataSourceSec) || 120));
    obj.refreshSec = Math.max(20, Math.min(3600, Number(obj.refreshSec) || 60));
    obj.httpPort = Math.max(1024, Math.min(65535, Number(obj.httpPort) || 8899));
    obj.dataSourceUrl = String(obj.dataSourceUrl || '').trim();
    obj.elecSource = obj.elecSource === 'sgcc' ? 'sgcc' : '';
    obj.elecSourceAt = Number(obj.elecSourceAt) || 0;
    obj.sgccEnabled = obj.sgccEnabled !== false;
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
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (err) {
      console.error('[config] 保存失败:', err.message);
    }
  }
}

module.exports = { ConfigStore, DEFAULTS };
