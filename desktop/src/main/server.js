'use strict';

const http = require('http');
const os = require('os');
const Monitor = require('./monitor');
const fetcher = require('./fetcher');

function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** 请求体 JSON 解析失败属于客户端错误，统一按 400 返回而不是 500。 */
async function readJson(req) {
  const text = await readBody(req);
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    const bad = new Error('请求体不是合法 JSON');
    bad.status = 400;
    throw bad;
  }
}

/** 对外只读配置去掉密钥类字段：接口无令牌时任何人都能访问，不能把明文口令吐出去。 */
function publicConfig(cfg) {
  const out = Object.assign({}, cfg);
  out.apiToken = cfg.apiToken ? '******' : '';
  out.haToken = cfg.haToken ? '******' : '';
  out.sgccPasswordMd5 = cfg.sgccPasswordMd5 ? '******' : '';
  return out;
}

function localIps() {
  const out = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) out.push(item.address);
    }
  }
  return out;
}

const INDEX_HTML = (port, version) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>渣宝桌面 · 本地接口</title><style>
body{margin:0;background:#0d0e11;color:#f2efe9;font:14px/1.7 "Microsoft YaHei UI",sans-serif;padding:32px}
h1{font-size:20px;color:#e9c77c;margin:0 0 4px}p{color:#a7a29a;margin:4px 0 20px}
code{background:#1b1d22;border:1px solid #2a2d34;border-radius:6px;padding:2px 6px;color:#d8c9a8}
li{margin:6px 0;color:#cfcac1}ul{padding-left:20px}
</style></head><body>
<h1>渣宝桌面 · 本地接口已启动</h1>
<p>端口 ${port} · 版本 ${version} · 设备 ${os.hostname()}</p>
<ul>
<li><code>GET /api/v1/health</code> 健康检查</li>
<li><code>GET|POST /api/v1/config</code> 配置读写（主题 / 数据源 / HA）</li>
<li><code>POST /api/v1/cards/{id}</code> 推送自定义卡片 · <code>DELETE</code> 删除</li>
<li><code>POST /api/v1/utility</code> 电费 / 燃气 Webhook</li>
<li><code>POST /api/v1/layout</code> 布局下发 · <code>POST /api/v1/action</code> 触发按钮动作</li>
<li><code>GET /api/v1/monitor</code> 本机系统资源（CPU/内存/磁盘/网络/电池）</li>
<li><code>POST /api/v1/selftest</code> 触发一键自检</li>
<li><code>GET|POST /api/v1/sections</code> 主面板分区配置（桌面端扩展）</li>
</ul>
</body></html>`;

function createApiServer(ctx) {
  const { config, store, getVersionLeft } = ctx;
  let server = null;
  let retryTimer = null;
  let listening = false;

  const authorized = (req) => {
    const token = String(config.get().apiToken || '').trim();
    if (!token) return true;
    return String(req.headers['x-zhb-token'] || '') === token;
  };

  async function route(req, res) {
    const url = new URL(req.url, 'http://local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = (req.method || 'GET').toUpperCase();
    const cfg = config.get();

    if (method === 'GET' && (path === '/' || path === '/index.html')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(INDEX_HTML(cfg.httpPort, ctx.version()));
      return;
    }

    if (path !== '/api/v1/health' && !authorized(req)) {
      sendJson(res, 401, { ok: false, error: '未授权：请带上正确的 X-Zhb-Token' });
      return;
    }

    if (method === 'GET' && path === '/api/v1/health') {
      sendJson(res, 200, {
        ok: true,
        app: 'ZhaBaoDesk',
        version: ctx.version(),
        platform: 'windows',
        theme: cfg.theme,
        city: cfg.city,
        province: cfg.province,
        modules: cfg.modules,
        cards_count: store.snapshot().length,
        sections_count: cfg.sections.length,
        panels_count: cfg.panels.length,
        data_source_url: cfg.dataSourceUrl,
        data_source_last_ok_ms: store.ds.lastOkMs,
        data_source_last_error: store.ds.lastError,
        elec_balance: cfg.elecBalance,
        gas_balance: cfg.gasBalance,
        mem_used_mb: Math.round(process.memoryUsage().rss / 1024 / 1024),
        host: os.hostname(),
        ips: localIps()
      });
      return;
    }

    if (path === '/api/v1/config') {
      if (method === 'GET') {
        sendJson(res, 200, publicConfig(cfg));
        return;
      }
      if (method === 'POST') {
        const body = await readJson(req);
        const unknown = [];
        if (body.modules != null) {
          const known = ['utility', 'oil', 'gold', 'weather'];
          const kept = [];
          for (const token of String(body.modules).toLowerCase().split(/[,\s]+/)) {
            if (!token) continue;
            if (token === 'market') kept.push('oil', 'gold');
            else if (known.includes(token)) kept.push(token);
            else unknown.push(token);
          }
          if (!unknown.length || kept.length) body.modules = [...new Set(kept)].join(',');
          else delete body.modules;
        }
        const changed = config.patch(body);
        if (changed) {
          store.ds.base = fetcher.normalizeBase(cfg.dataSourceUrl);
          store.rebuildUtility();
          store.refreshAll('api').catch(() => {});
          store.emit('config');
          ctx.onConfigChanged && ctx.onConfigChanged();
        }
        sendJson(res, 200, {
          ok: true,
          config: publicConfig(config.get()),
          unknown_modules: unknown.length ? unknown : undefined,
          warning: unknown.length ? `已忽略未知模块：${unknown.join(',')}，可用模块为 utility / oil / gold / weather` : undefined
        });
        return;
      }
    }

    if (path === '/api/v1/cards') {
      if (method === 'GET') {
        sendJson(res, 200, { ok: true, cards: store.snapshot() });
        return;
      }
    }

    const cardMatch = path.match(/^\/api\/v1\/cards\/([^/]+)$/);
    if (cardMatch) {
      const id = decodeURIComponent(cardMatch[1]);
      if (method === 'POST' || method === 'PUT') {
        const body = await readJson(req);
        body.id = id;
        const c = store.putExternal(body);
        store.emit('card');
        sendJson(res, 200, { ok: true, card: c });
        return;
      }
      if (method === 'DELETE') {
        sendJson(res, 200, { ok: store.removeExternal(id) });
        return;
      }
    }

    if (method === 'POST' && path === '/api/v1/utility') {
      const body = await readJson(req);
      const type = String(body.type || '').toLowerCase();
      const current = config.get();
      const patch = {};
      if (type === 'electricity' || type === 'dian') {
        if (body.balance != null) patch.elecBalance = Number(body.balance);
        if (body.month_usage != null) patch.elecUsage = String(body.month_usage);
        if (body.month_cost != null) patch.elecMonthCost = Number(body.month_cost);
        if (body.auto_pay != null) patch.elecAutoPay = !!body.auto_pay;
        if (body.current_month_usage != null) patch.elecUsageThisMonth = Number(body.current_month_usage);
        if (body.week_usage != null) patch.elecUsageWeek = Number(body.week_usage);
      } else if (type === 'gas' || type === 'ran') {
        if (body.balance != null) patch.gasBalance = Number(body.balance);
        if (body.month_usage != null) patch.gasUsage = String(body.month_usage);
        if (body.month_cost != null) patch.gasMonthCost = Number(body.month_cost);
        if (body.auto_pay != null) patch.gasAutoPay = !!body.auto_pay;
      } else {
        sendJson(res, 400, { ok: false, error: 'type 仅支持 electricity / gas' });
        return;
      }
      config.patch(patch);
      store.rebuildUtility();
      store.emit('card');
      sendJson(res, 200, { ok: true, config: current });
      return;
    }

    if (method === 'POST' && path === '/api/v1/datasource/test') {
      const body = await readJson(req);
      const target = String(body.data_source_url || cfg.dataSourceUrl || '');
      sendJson(res, 200, await fetcher.probeDataSource(target));
      return;
    }

    if (method === 'POST' && path === '/api/v1/layout') {
      const body = await readJson(req);
      // 网格布局转换为主面板中的卡片顺序，不再生成任何独立组件窗口。
      if (Array.isArray(body.slots)) {
        const order = body.slots
          .slice()
          .sort((a, b) => (a.page || 0) - (b.page || 0) || (a.row || 0) - (b.row || 0) || (a.col || 0) - (b.col || 0))
          .map((s) => String(s.card_id || ''))
          .filter(Boolean);
        if (order.length) {
          const section = config.get().sections.find((item) => item.cards.includes('__external__')) || config.get().sections[0];
          if (section) {
            config.updateSection(section.id, { cards: [...new Set(order)] });
            store.emit('config');
            ctx.onConfigChanged && ctx.onConfigChanged();
          }
        }
      }
      sendJson(res, 200, { ok: true, theme: cfg.theme, font_scale: cfg.fontScale, sections: config.get().sections });
      return;
    }

    if (method === 'POST' && (path === '/api/v1/action' || path.startsWith('/api/v1/action/'))) {
      const body = await readJson(req);
      const actionId = path.startsWith('/api/v1/action/')
        ? decodeURIComponent(path.slice('/api/v1/action/'.length))
        : String(body.id || body.action || '');
      try {
        const result = await store.runAction(actionId);
        sendJson(res, 200, Object.assign({ ok: true }, result));
      } catch (err) {
        sendJson(res, 502, { ok: false, error: String(err.message || err) });
      }
      return;
    }

    if (method === 'GET' && path === '/api/v1/monitor') {
      sendJson(res, 200, { ok: true, stats: await Monitor.sample() });
      return;
    }

    if (path === '/api/v1/sections') {
      if (method === 'GET') {
        sendJson(res, 200, { ok: true, sections: config.get().sections });
        return;
      }
      if (method === 'POST') {
        const body = await readJson(req);
        if (Array.isArray(body.sections)) {
          const kept = config.get().sections.filter((section) => body.sections.some((next) => next.id === section.id));
          const merged = body.sections.map((next) => Object.assign(kept.find((item) => item.id === next.id) || {}, next));
          config.patch({ sections: merged });
          store.emit('config');
          ctx.onConfigChanged && ctx.onConfigChanged();
        }
        sendJson(res, 200, { ok: true, sections: config.get().sections });
        return;
      }
    }

    if (method === 'POST' && path === '/api/v1/selftest') {
      if (!ctx.runSelfTest) {
        sendJson(res, 501, { ok: false, error: '自检未就绪' });
        return;
      }
      sendJson(res, 200, { ok: true, result: await ctx.runSelfTest() });
      return;
    }

    sendJson(res, 404, { ok: false, error: `未知接口 ${method} ${path}` });
  }

  function start() {
    const port = config.get().httpPort;
    server = http.createServer((req, res) => {
      route(req, res).catch((err) => {
        try {
          sendJson(res, err.status || 500, { ok: false, error: String(err.message || err).slice(0, 200) });
        } catch (e) {
          /* 连接已断开 */
        }
      });
    });
    server.on('error', (err) => {
      listening = false;
      console.error(`[api] 端口 ${port} 启动失败: ${err.message}，5 秒后重试`);
      retryTimer = setTimeout(start, 5000);
    });
    server.listen(port, '0.0.0.0', () => {
      listening = true;
      console.log(`[api] http://127.0.0.1:${port}/ 已就绪（局域网可访问）`);
    });
  }

  return {
    start,
    stop() {
      clearTimeout(retryTimer);
      if (server) server.close();
      listening = false;
    },
    isListening: () => listening
  };
}

module.exports = { createApiServer, localIps };
