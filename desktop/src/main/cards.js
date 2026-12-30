'use strict';

const { fetchOil, fetchGold, fetchWeather, fetchHaState } = require('./fetcher');

function now() {
  return Date.now();
}

function card(id, title, subtitle, priority, items) {
  return {
    id,
    title,
    subtitle,
    priority,
    updatedAtMs: now(),
    ttlSec: 86400,
    external: false,
    items: items.filter(Boolean)
  };
}

function kv(label, value, level = 'ok', extra = {}) {
  return Object.assign({ type: 'kv', label, value: String(value), level }, extra);
}

function metric(label, value, sub = '', level = 'ok', extra = {}) {
  return Object.assign({ type: 'metric', label, value: String(value), sub, level }, extra);
}

function progress(label, value, sub, percent, level) {
  return { type: 'progress', label, value: String(value), sub, percent: Math.max(0, Math.min(100, percent)), level };
}

function button(label, action, level = 'ok') {
  return { type: 'button', label, value: '', action, level };
}

/** 账单覆盖天数：余额可用天数按「整月 30 天」估算，避免月初分母只有 1~3 天导致误报。 */
const BILLING_DAYS = 30;

/** 电费/燃气：余额 + 日均推算可用天数 + 预警着色（与 Android 版逻辑一致）。 */
function utilityItem(name, balance, usage, monthCost, usageThisMonth, usageWeek, autoPay, source) {
  const bal = balance == null ? NaN : Number(balance);
  if (!Number.isFinite(bal)) {
    return progress(name, '待录入', '控制中心可录入金额', 0, 'muted');
  }
  if (bal < 0) {
    // 负余额 = 欠费：红色预警，可用天数无意义，改为展示欠费金额
    const owe = Math.abs(bal);
    const isElecOwe = name === '电费';
    const freshOwe = isElecOwe && (usageThisMonth >= 0 || usageWeek >= 0);
    const subParts = [`欠费¥${owe.toFixed(2)}`];
    if (freshOwe) {
      if (usageThisMonth >= 0) subParts.push(`本月${Number(usageThisMonth).toFixed(1)}度`);
      if (usageWeek >= 0) subParts.push(`近7天${Math.round(Number(usageWeek))}度`);
    } else if (usage) {
      const u = String(usage).trim();
      subParts.push(isElecOwe ? `上月${u.replace(/\s*kWh/i, '').trim()}度` : u);
    }
    subParts.push('请及时充值');
    if (autoPay) subParts.push('自动充');
    if (source) subParts.push(source);
    return progress(name, `-¥${owe.toFixed(2)}`, subParts.join(' · '), 0, 'crit');
  }
  const val = `¥${bal.toFixed(2)}`;
  let daysLeft = 30;
  if (monthCost > 0.1) {
    const daily = monthCost / BILLING_DAYS;
    daysLeft = Math.max(0, bal / Math.max(0.01, daily));
  }
  const parts = [];
  const isElec = name === '电费';
  // 数据源给了「本月 / 近 7 天」电量时优先展示，此时省略上期电费，避免一行塞不下
  const fresh = isElec && (usageThisMonth >= 0 || usageWeek >= 0);
  if (fresh) {
    if (usageThisMonth >= 0) parts.push(`本月${Number(usageThisMonth).toFixed(1)}度`);
    if (usageWeek >= 0) parts.push(`近7天${Math.round(Number(usageWeek))}度`);
  } else if (usage) {
    // 国网给的 44 kWh 是上月电量，不是本月；电费额外展示上期电费
    const u = String(usage).trim();
    parts.push(isElec ? `上月${u.replace(/\s*kWh/i, '').trim()}度` : u);
  }
  if (isElec && !fresh && monthCost > 0.1) parts.push(`上期¥${Number(monthCost).toFixed(2)}`);
  parts.push(monthCost > 0.1 ? `约${Math.round(daysLeft)}天` : '正常计费');
  if (autoPay) parts.push('自动充');
  if (source) parts.push(source);

  let level = 'ok';
  if (autoPay) {
    if (monthCost > 0.1 && daysLeft <= 1) level = 'crit';
  } else if (monthCost > 0.1 && daysLeft <= 3) level = 'crit';
  else if (monthCost > 0.1 && daysLeft <= 7) level = 'warn';
  else if (balance < 20) level = 'warn';

  const pct = Math.min(100, Math.max(4, (daysLeft / 30) * 100));
  return progress(name, val, parts.join(' · '), pct, level);
}

function buildUtilityCard(cfg, dsState) {
  const dsOn = !!dsState.base;
  const dsErr = !!dsState.lastError;
  const realElec = cfg.elecSource === 'sgcc' && Number(cfg.elecSourceAt) > 0;
  // 没配数据源时明确提示，否则卡片只剩「待录入」，看不出是地址丢了还是真没数据
  let subtitle = `${cfg.city} · 未配置数据源`;
  if (dsOn) subtitle = `${cfg.city} · ${dsErr ? '数据源异常(重试中)' : 'NAS 自动同步'}`;
  if (realElec) {
    const t = new Date(Number(cfg.elecSourceAt));
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    subtitle = `${cfg.city} · 网上国网实时 · ${hh}:${mm} 更新`;
  }
  return card('utility', '电费与燃气', subtitle, 10, [
    utilityItem(
      '电费',
      cfg.elecBalance,
      cfg.elecUsage,
      cfg.elecMonthCost,
      Number(cfg.elecUsageThisMonth),
      Number(cfg.elecUsageWeek),
      cfg.elecAutoPay,
      realElec ? '国网实时余额' : ''
    ),
    utilityItem('燃气', cfg.gasBalance, cfg.gasUsage, cfg.gasMonthCost, -1, -1, cfg.gasAutoPay)
  ]);
}

/** 成品油「十个工作日一调」：从本期调价日往后数 10 个工作日（跳过周末，遇法定节假日会顺延）。 */
function nextAdjustDate(lastDate) {
  const start = new Date(`${lastDate}T00:00:00`);
  if (!lastDate || Number.isNaN(start.getTime())) return '';
  const d = new Date(start);
  let left = 10;
  while (left > 0) {
    d.setDate(d.getDate() + 1);
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function buildMarketCard(cfg, state) {
  const modules = String(cfg.modules || '');
  const wantOil = modules.includes('oil');
  const wantGold = modules.includes('gold');
  const items = [];
  let oilOk = !wantOil;
  let goldOk = !wantGold;

  if (wantOil) {
    try {
      const oil = await fetchOil(cfg.province);
      if (oil.v92 > 0) {
        const parts = [];
        // 东财给的是本期调价生效日，卡片上改为展示下一轮调价窗口，更符合加油决策需要
        const nextDate = nextAdjustDate(oil.date);
        let sub = nextDate ? `下次调价 ${nextDate}（预计）` : `调价日 ${oil.date}`;
        if (oil.v0 > 0) sub += ` · 0# ¥${oil.v0.toFixed(2)}`;
        items.push(metric('汽油', `¥${oil.v92.toFixed(2)} / ¥${oil.v95.toFixed(2)}`, sub, 'ok'));
        oilOk = true;
      }
    } catch (err) {
      state.lastOilError = String(err.message || err).slice(0, 80);
      items.push(kv('本地油价', '拉取重试中', 'muted'));
    }
  }
  if (wantGold) {
    try {
      const gold = await fetchGold();
      const pctStr = `${gold.pct >= 0 ? '+' : ''}${gold.pct.toFixed(2)}%`;
      const level = gold.pct > 0 ? 'crit' : gold.pct < 0 ? 'ok' : 'muted';
      items.push(metric('金价', `¥${gold.price.toFixed(2)}`, `AU9999 · ${pctStr}`, level));
      goldOk = true;
    } catch (err) {
      state.lastGoldError = String(err.message || err).slice(0, 80);
      items.push(kv('上海金 AU9999', '拉取重试中', 'muted'));
    }
  }
  if (!items.length) items.push(kv('行情数据', '等待联网刷新', 'muted'));
  const out = card('market', '油价与金价', `${cfg.province}实时参考`, 20, items);
  out.failed = !(oilOk && goldOk);
  return out;
}

async function buildWeatherCard(cfg, state) {
  try {
    const w = await fetchWeather(cfg.city);
    const out = card('weather', `${cfg.city}天气`, `实时气象 · 今日 ${w.min}°C ~ ${w.max}°C`, 30, [
      metric('当前温度', `${w.temp}°C`, `${w.desc} · 体感 ${w.feels}°C`, 'ok'),
      kv('相对湿度', `${w.humidity}%`, 'ok')
    ]);
    return out;
  } catch (err) {
    state.lastWeatherError = String(err.message || err).slice(0, 80);
    const out = card('weather', `${cfg.city}天气`, '实时气象', 30, [
      kv('实时天气', '暂未获取到', 'muted', { badge: '联网后自动刷新' })
    ]);
    out.failed = true;
    return out;
  }
}

async function buildHaCard(cfg) {
  const items = [];
  for (const entityId of cfg.haEntities) {
    try {
      const obj = await fetchHaState(cfg.haUrl, cfg.haToken, entityId);
      const stateVal = String(obj.state ?? '--');
      const attr = obj.attributes || {};
      const name = String(attr.friendly_name || entityId);
      const unit = String(attr.unit_of_measurement || '');
      if (unit === '%') {
        const pct = parseFloat(stateVal);
        const level = pct <= 15 ? 'crit' : pct <= 30 ? 'warn' : 'ok';
        items.push(progress(name, `${stateVal}%`, '', Number.isFinite(pct) ? pct : 0, level));
      } else {
        const bad = /^(unavailable|unknown)$/i.test(stateVal);
        items.push(kv(name, unit ? `${stateVal} ${unit}` : stateVal, bad ? 'muted' : 'ok'));
      }
    } catch (err) {
      items.push(kv(entityId, '读取失败', 'muted'));
    }
  }
  return card('ha_direct', '智能家居 · HA', '直连同步', 15, items);
}

/** 内置「本机监控」卡片：全部指标来自当前电脑的真实系统资源。 */
function buildMonitorCard(stats) {
  const items = [];
  if (stats.cpu) {
    const lvl = stats.cpu.percent >= 85 ? 'crit' : stats.cpu.percent >= 60 ? 'warn' : 'ok';
    items.push(progress('CPU 占用', `${stats.cpu.percent.toFixed(0)}%`, `${stats.cpu.model} · ${stats.cpu.cores} 线程`, stats.cpu.percent, lvl));
  }
  if (stats.mem) {
    const lvl = stats.mem.percent >= 88 ? 'crit' : stats.mem.percent >= 72 ? 'warn' : 'ok';
    items.push(progress('内存', `${stats.mem.usedGB.toFixed(1)} GB`, `共 ${stats.mem.totalGB.toFixed(1)} GB · ${stats.mem.percent.toFixed(0)}%`, stats.mem.percent, lvl));
  }
  if (stats.disk) {
    const lvl = stats.disk.percent >= 90 ? 'crit' : stats.disk.percent >= 78 ? 'warn' : 'ok';
    items.push(
      progress(
        `磁盘 ${stats.disk.drive}`,
        `${stats.disk.freeGB.toFixed(0)} GB`,
        `可用 · 共 ${stats.disk.totalGB.toFixed(0)} GB · 已用 ${stats.disk.percent.toFixed(0)}%`,
        stats.disk.percent,
        lvl
      )
    );
  }
  if (stats.net) {
    items.push(kv('网络', `${stats.net.rxText} ↓ / ${stats.net.txText} ↑`, 'ok', { badge: stats.net.ip || '' }));
  }
  if (stats.battery && stats.battery.percent != null) {
    const b = stats.battery;
    const lvl = b.charging ? 'ok' : b.percent <= 20 ? 'crit' : b.percent <= 40 ? 'warn' : 'ok';
    items.push(kv('电池', `${b.percent}%${b.charging ? ' · 充电中' : ''}`, lvl));
  }
  items.push(button('刷新指标', 'sys_monitor_refresh'));
  items.push(button('一键自检', 'sys_selftest'));
  items.push(button('打开监控面板', 'sys_monitor_panel'));
  const out = card('monitor', '本机监控', '实时读取本机系统资源', 5, items);
  if (stats.hostname) out.subtitle = `${stats.hostname} · ${stats.osName || 'Windows'}`;
  return out;
}

module.exports = {
  buildUtilityCard,
  buildMarketCard,
  buildWeatherCard,
  buildHaCard,
  buildMonitorCard,
  button,
  kv,
  metric,
  progress
};
