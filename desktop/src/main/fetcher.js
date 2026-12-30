'use strict';

const UA = 'ZhaBaoDesk/1.0.0 (Windows)';

async function request(url, opts = {}) {
  const { method = 'GET', body = null, auth = '', timeout = 8000, json = false } = opts;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const headers = { 'User-Agent': UA };
    if (auth) headers.Authorization = auth;
    if (body != null) headers['Content-Type'] = 'application/json; charset=utf-8';
    const res = await fetch(url, { method, headers, body: body == null ? undefined : body, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return json ? JSON.parse(text) : text;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('网络超时');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function httpGet(url, auth, timeout) {
  return request(url, { auth, timeout });
}

async function httpPostJson(url, payload, timeout = 8000) {
  return request(url, {
    method: 'POST',
    body: JSON.stringify(payload),
    timeout,
    json: true
  });
}

function normalizeBase(url) {
  let s = String(url || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  return s.replace(/\/+$/, '');
}

/** 拉取 NAS 聚合数据源 /zhabao.json（与原设备完全同一个协议）。 */
async function pullBundle(base) {
  const b = normalizeBase(base);
  if (!b) throw new Error('未配置数据源');
  const raw = await httpGet(`${b}/zhabao.json`, '', 8000);
  return JSON.parse(raw);
}

/** 配置页「测试连接」：只读解析，不落盘。 */
async function probeDataSource(url) {
  const base = normalizeBase(url);
  const started = Date.now();
  try {
    const root = await pullBundle(base);
    const elec = root.electricity || {};
    const gas = root.gas || {};
    const cards = Array.isArray(root.cards) ? root.cards : [];
    return {
      ok: true,
      base,
      ms: Date.now() - started,
      version: String(root.version || ''),
      elec_balance: Number.isFinite(Number(elec.balance)) ? Number(elec.balance) : -1,
      gas_balance: Number.isFinite(Number(gas.balance)) ? Number(gas.balance) : -1,
      cards_count: cards.length,
      card_ids: cards.map((c) => c && c.id).filter(Boolean)
    };
  } catch (err) {
    return { ok: false, base, ms: Date.now() - started, error: String(err.message || err).slice(0, 120) };
  }
}

/** 全国省市油价（东方财富公开接口，免 Key）。 */
async function fetchOil(province) {
  const provEnc = encodeURIComponent(province || '北京');
  const url =
    'https://datacenter-web.eastmoney.com/api/data/v1/get' +
    '?reportName=RPTA_WEB_YJ_JH&columns=ALL&pageSize=2' +
    '&sortColumns=DIM_DATE&sortTypes=-1' +
    '&filter=(CITYNAME%3D%22' + provEnc + '%22)';
  const raw = await httpGet(url, '', 8000);
  const root = JSON.parse(raw);
  const data = root && root.result && root.result.data;
  if (!Array.isArray(data) || !data.length) throw new Error('无油价数据');
  const row = data[0];
  return {
    v92: Number(row.V92) || 0,
    v95: Number(row.V95) || 0,
    v0: Number(row.V0) || 0,
    date: String(row.DIM_DATE || '').split(' ')[0]
  };
}

/** 上海金 AU9999：优先东方财富日 K（含涨跌），不通时回落新浪 SGE 现货行情。 */
async function fetchGold() {
  const url =
    'https://push2his.eastmoney.com/api/qt/stock/kline/get' +
    '?secid=118.AU9999&fields1=f1&fields2=f51,f53&klt=101&fqt=0&end=20500101&lmt=2';
  try {
    const raw = await httpGet(url, '', 6000);
    const root = JSON.parse(raw);
    const klines = root && root.data && root.data.klines;
    if (Array.isArray(klines) && klines.length) {
      const last = String(klines[klines.length - 1]).split(',');
      const price = Number(last[1]);
      let pct = 0;
      if (klines.length > 1) {
        const prev = Number(String(klines[klines.length - 2]).split(',')[1]);
        if (prev > 0) pct = ((price - prev) / prev) * 100;
      }
      if (price > 0) return { price, pct, source: 'eastmoney' };
    }
  } catch (err) {
    /* 东财在部分网络被断连，继续走新浪 */
  }
  const res = await fetch('https://hq.sinajs.cn/list=SGE_AU9999', {
    headers: { 'User-Agent': UA, Referer: 'https://finance.sina.com.cn' },
    signal: AbortSignal.timeout(8000)
  });
  if (!res.ok) throw new Error(`新浪行情 HTTP ${res.status}`);
  const text = Buffer.from(await res.arrayBuffer()).toString('latin1');
  const m = text.match(/="([^"]*)"/);
  if (!m || !m[1]) throw new Error('无金价数据');
  const fields = m[1].split(',');
  const price = Number(fields[3]);
  const pctToken = fields.find((f) => /^-?\d+(\.\d+)?%$/.test(f.trim()));
  const pct = pctToken ? parseFloat(pctToken) : 0;
  if (!(price > 0)) throw new Error('金价解析失败');
  return { price, pct, source: 'sina' };
}

const WEATHER_ZH = [
  [/thunder|thundery/i, '雷阵雨'],
  [/blizzard/i, '暴雪'],
  [/torrential/i, '暴雨'],
  [/heavy snow/i, '大雪'],
  [/moderate snow/i, '中雪'],
  [/light snow|patchy snow|blowing snow/i, '小雪'],
  [/heavy rain/i, '大雨'],
  [/moderate rain/i, '中雨'],
  [/sleet/i, '雨夹雪'],
  [/freezing rain|ice pellets/i, '冻雨'],
  [/light rain|patchy rain|drizzle/i, '小雨'],
  [/freezing fog/i, '冻雾'],
  [/severe smog/i, '重度霾'],
  [/moderate smog/i, '中度霾'],
  [/smog|smoky|smoke/i, '霾'],
  [/dust|sand/i, '浮尘'],
  [/haze/i, '霾'],
  [/mist/i, '薄雾'],
  [/fog/i, '雾'],
  [/overcast/i, '阴'],
  [/partly cloudy/i, '多云'],
  [/cloudy/i, '多云'],
  [/sunny|clear/i, '晴']
];

function localizeWeather(desc) {
  const s = String(desc || '').trim();
  if (!s || /[\u4e00-\u9fa5]/.test(s)) return s || '实时天气';
  for (const [re, zh] of WEATHER_ZH) {
    if (re.test(s)) return zh;
  }
  return s;
}

async function fetchWeather(city) {
  const cityEnc = encodeURIComponent(city || '北京');
  const raw = await httpGet(`https://wttr.in/${cityEnc}?format=j1&lang=zh`, '', 8000);
  const root = JSON.parse(raw);
  const cur = root && root.current_condition && root.current_condition[0];
  if (!cur) throw new Error('无天气数据');
  const rawDesc =
    cur.lang_zh && cur.lang_zh.length ? String(cur.lang_zh[0].value || '') : String(cur.weatherDesc?.[0]?.value || '');
  const desc = localizeWeather(rawDesc);
  const today = (root.weather && root.weather[0]) || {};
  return {
    temp: String(cur.temp_C ?? '--'),
    feels: String(cur.FeelsLikeC ?? '--'),
    humidity: String(cur.humidity ?? '--'),
    desc,
    min: String(today.mintempC ?? '--'),
    max: String(today.maxtempC ?? '--')
  };
}

async function fetchHaState(baseUrl, token, entityId) {
  const base = normalizeBase(baseUrl);
  const raw = await httpGet(`${base}/api/states/${entityId}`, `Bearer ${token}`, 6000);
  return JSON.parse(raw);
}

/** 卡片按钮动作：与原设备一致，POST 到数据源 /zhabao/action。 */
async function postAction(baseUrl, actionId) {
  const base = normalizeBase(baseUrl);
  if (!base) throw new Error('未配置数据源');
  await httpPostJson(`${base}/zhabao/action`, { id: actionId }, 12000);
  return true;
}

module.exports = {
  normalizeBase,
  pullBundle,
  probeDataSource,
  fetchOil,
  fetchGold,
  fetchWeather,
  fetchHaState,
  postAction,
  httpGet,
  httpPostJson
};
