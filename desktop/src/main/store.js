'use strict';

const fs = require('fs');
const path = require('path');
const fetcher = require('./fetcher');
const cards = require('./cards');
const Monitor = require('./monitor');

const EXTERNAL_FILE = 'ext_cards.json';

/** 读取网关下发的用电量：兼容数字与 "12.6 kWh" 文本，缺失返回 -1。 */
function pickUsage(obj, key) {
  if (!obj || obj[key] == null) return -1;
  const n = Number(String(obj[key]).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : -1;
}

/** 由每日电量数组累加「本月」与「近 7 天」（天数为 0 的日期忽略）。 */
function sumUsageDays(days) {
  const now = new Date();
  const monthPrefix = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const weekFrom = new Date(now.getTime() - 6 * 86400000);
  const weekFromKey = `${weekFrom.getFullYear()}-${String(weekFrom.getMonth() + 1).padStart(2, '0')}-${String(
    weekFrom.getDate()
  ).padStart(2, '0')}`;
  let month = -1;
  let week = -1;
  for (const d of days) {
    if (!d || !d.date) continue;
    const date = String(d.date).trim();
    const kwh = pickUsage(d, 'usage') >= 0 ? pickUsage(d, 'usage') : pickUsage(d, 'kwh');
    if (kwh < 0) continue;
    if (date.startsWith(monthPrefix)) month = Math.max(0, month) + kwh;
    if (date >= weekFromKey) week = Math.max(0, week) + kwh;
  }
  return { month, week };
}

/**
 * 卡片仓库 + 刷新调度：与 Android 版 DataModels.Repository / DataFetcher 等价，
 * 额外承载桌面端「本机监控」卡片与组件（窗口）配置。
 */
class Store {
  constructor(config) {
    this.cfg = config;
    this.builtin = new Map();
    this.external = new Map();
    this.bundleMisses = new Map();
    this.ds = { base: '', lastOkMs: 0, lastTryMs: 0, lastError: '', version: '' };
    this.errors = {};
    this.refreshing = false;
    this.lastRefresh = 0;
    this.listeners = new Set();
    this.systemActionHandler = null;
    this.timers = [];
    // 网上国网实时余额（由主进程写入）：数据源每次同步都会把网关值写回 cfg，
    // 这里单独留一份，构建卡片时以它为准，避免被「上月应交电费」顶掉。
    this.elecReal = null;
    this.externalFile = path.join(config.dir, EXTERNAL_FILE);
    this.loadExternal();
    this.ds.base = fetcher.normalizeBase(config.get().dataSourceUrl);
  }

  onUpdate(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(reason) {
    for (const fn of this.listeners) {
      try {
        fn(reason);
      } catch (err) {
        console.error('[store] listener error:', err.message);
      }
    }
  }

  // ------------------------------------------------------------ 外部卡片持久化

  loadExternal() {
    try {
      if (!fs.existsSync(this.externalFile)) return;
      const root = JSON.parse(fs.readFileSync(this.externalFile, 'utf8'));
      for (const [id, c] of Object.entries(root)) {
        if (!c || typeof c !== 'object') continue;
        this.external.set(id, this.normalizeCard(Object.assign({ id }, c), true));
      }
    } catch (err) {
      console.error('[store] 外部卡片读取失败:', err.message);
    }
  }

  persistExternal() {
    try {
      const root = {};
      for (const [id, c] of this.external.entries()) root[id] = c;
      const text = JSON.stringify(root, null, 2);
      // 每轮数据源同步都会走到这里，内容没变就不要写盘
      if (text === this._externalText) return;
      fs.writeFileSync(this.externalFile, text, 'utf8');
      this._externalText = text;
    } catch (err) {
      console.error('[store] 外部卡片保存失败:', err.message);
    }
  }

  normalizeCard(raw, external) {
    const items = Array.isArray(raw.items) ? raw.items : [];
    return {
      id: String(raw.id || 'custom'),
      title: String(raw.title || raw.id || '自定义卡片'),
      subtitle: String(raw.subtitle || ''),
      priority: Number.isFinite(Number(raw.priority)) ? Number(raw.priority) : 50,
      updatedAtMs: Number(raw.updated_at_ms) || Date.now(),
      ttlSec: Number.isFinite(Number(raw.ttl_sec)) ? Number(raw.ttl_sec) : 86400,
      external,
      fromBundle: !!raw.from_bundle,
      items: items.map((it) => ({
        type: String(it.type || 'kv'),
        label: String(it.label || ''),
        value: String(it.value ?? ''),
        sub: String(it.sub || ''),
        percent: Number.isFinite(Number(it.percent)) ? Number(it.percent) : -1,
        level: String(it.level || 'ok'),
        badge: String(it.badge || ''),
        action: String(it.action || '')
      }))
    };
  }

  putExternal(raw) {
    const c = this.normalizeCard(raw, true);
    this.external.set(c.id, c);
    this.persistExternal();
    this.emit('card');
    return c;
  }

  removeExternal(id) {
    if (this.external.delete(id)) {
      this.persistExternal();
      this.emit('card');
      return true;
    }
    return false;
  }

  /** NAS 端已删除的卡片连续 3 次同步没出现 → 下屏（只回收 bundle 下发的卡片）。 */
  alignBundle(presentIds, maxMisses = 3) {
    let changed = false;
    for (const id of presentIds) this.bundleMisses.delete(id);
    for (const [id, c] of [...this.external.entries()]) {
      if (presentIds.has(id) || !c.fromBundle) continue;
      const miss = (this.bundleMisses.get(id) || 0) + 1;
      if (miss < maxMisses) {
        this.bundleMisses.set(id, miss);
      } else {
        this.external.delete(id);
        this.bundleMisses.delete(id);
        changed = true;
      }
    }
    if (changed) this.persistExternal();
  }

  // ------------------------------------------------------------ 卡片读取

  snapshot() {
    const all = [...this.builtin.values(), ...this.external.values()];
    return all
      .filter((c) => c && c.items && c.items.length)
      .sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title, 'zh-CN'));
  }

  cardIds() {
    return this.snapshot().map((c) => c.id);
  }

  getCard(id) {
    return this.builtin.get(id) || this.external.get(id) || null;
  }

  /** 分区声明的卡片：'__external__' 展开为全部外部卡片。传入 allCards 可复用已排好序的快照。 */
  resolveSectionCards(section, allCards) {
    const ids = new Set(section.cards || []);
    const out = [];
    for (const c of allCards || this.snapshot()) {
      if (ids.has(c.id) || (ids.has('__external__') && c.external)) out.push(c);
    }
    return out;
  }

  // ------------------------------------------------------------ 数据源同步

  get dsState() {
    return this.ds;
  }

  async refreshSource(force) {
    const cfg = this.cfg.get();
    const base = fetcher.normalizeBase(cfg.dataSourceUrl);
    if (!base) {
      this.ds = { base: '', lastOkMs: 0, lastTryMs: 0, lastError: '', version: '' };
      return false;
    }
    const gapMs = Math.max(20, cfg.dataSourceSec) * 1000;
    const nowTs = Date.now();
    const failed = !!this.ds.lastError;
    if (!force && !failed && this.ds.lastTryMs && nowTs - this.ds.lastTryMs < gapMs) return false;
    this.ds = Object.assign({}, this.ds, { base, lastTryMs: nowTs });
    try {
      const root = await fetcher.pullBundle(base);
      this.applyBundle(root);
      this.ds.lastOkMs = Date.now();
      this.ds.lastError = '';
      this.ds.version = String(root.version || '');
      return true;
    } catch (err) {
      this.ds.lastError = String(err.message || err).slice(0, 120);
      return false;
    }
  }

  applyBundle(root) {
    const cfg = this.cfg.get();
    const elec = root.electricity || null;
    if (elec) {
      if (elec.balance != null) cfg.elecBalance = Number(elec.balance);
      if (elec.month_cost != null) cfg.elecMonthCost = Number(elec.month_cost);
      if (elec.auto_pay != null) cfg.elecAutoPay = !!elec.auto_pay;
      if (elec.month_usage != null) cfg.elecUsage = String(elec.month_usage);
      const month = pickUsage(elec, 'current_month_usage');
      if (month >= 0) cfg.elecUsageThisMonth = month;
      const week = pickUsage(elec, 'week_usage');
      if (week >= 0) cfg.elecUsageWeek = week;
      if (Array.isArray(elec.days)) {
        const sum = sumUsageDays(elec.days);
        if (month < 0 && sum.month >= 0) cfg.elecUsageThisMonth = sum.month;
        if (week < 0 && sum.week >= 0) cfg.elecUsageWeek = sum.week;
      }
    }
    const gas = root.gas || null;
    if (gas) {
      if (gas.balance != null) cfg.gasBalance = Number(gas.balance);
      if (gas.month_cost != null) cfg.gasMonthCost = Number(gas.month_cost);
      if (gas.auto_pay != null) cfg.gasAutoPay = !!gas.auto_pay;
      if (gas.month_usage != null) cfg.gasUsage = String(gas.month_usage);
    }
    const list = Array.isArray(root.cards) ? root.cards : null;
    if (list) {
      const ids = new Set();
      for (const co of list) {
        if (!co || !co.id) continue;
        ids.add(String(co.id));
        const card = this.normalizeCard(Object.assign({}, co, { id: String(co.id) }), true);
        card.fromBundle = true;
        this.external.set(card.id, card);
      }
      this.alignBundle(ids, 3);
      this.persistExternal();
    }
    this.cfg.save();
  }

  pullDataSource_only() {
    return this.refreshSource(false);
  }

  // ------------------------------------------------------------ 全量刷新

  async refreshAll(reason = 'timer') {
    if (this.refreshing) return;
    this.refreshing = true;
    const cfg = this.cfg.get();
    try {
      await this.refreshSource(false);
      this.rebuildUtility();

      const modules = String(cfg.modules || '');
      const wantOil = modules.includes('oil');
      const wantGold = modules.includes('gold');
      const wantWeather = modules.includes('weather');

      const tasks = [];
      if (wantOil || wantGold) {
        tasks.push(
          cards.buildMarketCard(cfg, this.errors).then((c) => {
            if (!(c.failed && this.builtin.has('market'))) this.builtin.set('market', c);
          })
        );
      } else {
        this.builtin.delete('market');
      }

      if (wantWeather) {
        tasks.push(
          cards.buildWeatherCard(cfg, this.errors).then((c) => {
            if (!(c.failed && this.builtin.has('weather'))) this.builtin.set('weather', c);
          })
        );
      } else {
        this.builtin.delete('weather');
      }

      if (cfg.haEnabled && cfg.haUrl && cfg.haToken && cfg.haEntities.length) {
        tasks.push(
          cards.buildHaCard(cfg).then((c) => {
            if (c.items.length) this.builtin.set('ha_direct', c);
          })
        );
      } else {
        this.builtin.delete('ha_direct');
      }

      await Promise.all(tasks);
      this.rebuildUtility();
      this.lastRefresh = Date.now();
    } catch (err) {
      this.errors.lastRefresh = String(err.message || err);
    } finally {
      this.refreshing = false;
      this.emit('refresh');
    }
  }

  rebuildUtility() {
    const cfg = this.cfg.get();
    if (cfg.sgccEnabled && this.elecReal && Number.isFinite(Number(this.elecReal.balance))) {
      cfg.elecBalance = Number(this.elecReal.balance);
      cfg.elecSource = 'sgcc';
      cfg.elecSourceAt = Number(this.elecReal.at) || Date.now();
    } else if (!cfg.sgccEnabled) {
      // 桌面直连关闭时，电费完全以 NAS 采集端为准，不再标注国网实时来源
      cfg.elecSource = '';
      cfg.elecSourceAt = 0;
    }
    if (String(cfg.modules || '').includes('utility')) {
      this.builtin.set('utility', cards.buildUtilityCard(cfg, this.ds));
    } else {
      this.builtin.delete('utility');
    }
  }

  /** 写入网上国网实时余额；传 null 表示清掉覆盖、回到数据源的值。 */
  setRealElec(real) {
    this.elecReal = real && Number.isFinite(Number(real.balance)) ? real : null;
    this.rebuildUtility();
  }

  updateMonitorCard(stats) {
    const cfg = this.cfg.get();
    if (!cfg.monitorEnabled) {
      this.builtin.delete('monitor');
      return;
    }
    this.builtin.set('monitor', cards.buildMonitorCard(stats));
  }

  // ------------------------------------------------------------ 动作

  async runAction(actionId) {
    if (!actionId) throw new Error('空动作');
    const cfg = this.cfg.get();
    if (actionId === 'sys_light' || actionId === 'sys_tech') {
      this.cfg.patch({ theme: 'tech' });
      this.emit('config');
      return { ok: true, system: true, message: '已切换科技蓝主题' };
    }
    if (actionId === 'sys_door') {
      this.cfg.patch({ theme: 'door' });
      this.emit('config');
      return { ok: true, system: true, message: '已切换暗夜玻璃主题' };
    }
    if (actionId === 'sys_monitor_refresh') {
      await Monitor.sample();
      this.emit('monitor');
      return { ok: true, system: true, message: '本机指标已刷新' };
    }
    if (actionId === 'sys_selftest' || actionId === 'sys_monitor_panel') {
      if (this.systemActionHandler) this.systemActionHandler(actionId);
      return { ok: true, system: true, message: actionId === 'sys_selftest' ? '自检已开始' : '已打开监控面板' };
    }
    const base = fetcher.normalizeBase(cfg.dataSourceUrl);
    if (!base) throw new Error('未配置数据源，动作无法下发');
    await fetcher.postAction(base, actionId);
    await this.refreshSource(true);
    this.rebuildUtility();
    this.emit('action');
    return { ok: true, action: actionId };
  }

  startTimers() {
    this.stopTimers();
    const cfg = this.cfg.get();
    const refreshMs = Math.max(30, cfg.refreshSec) * 1000;
    const dsMs = Math.max(20, cfg.dataSourceSec) * 1000;
    this.timers.push(
      setInterval(() => {
        this.refreshAll('timer').catch(() => {});
      }, refreshMs)
    );
    this.timers.push(
      setInterval(() => {
        this.refreshSource(false)
          .then((pulled) => {
            if (pulled) {
              this.rebuildUtility();
              this.emit('source');
            }
          })
          .catch(() => {});
      }, dsMs)
    );
  }

  stopTimers() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }
}

module.exports = { Store };
