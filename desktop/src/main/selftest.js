'use strict';

const os = require('os');
const fs = require('fs');
const path = require('path');
const Monitor = require('./monitor');
const fetcher = require('./fetcher');

const tmpDirOf = (app) => app.getPath('temp');

async function loopLag() {
  const samples = [];
  for (let i = 0; i < 8; i++) {
    const t0 = Date.now();
    await new Promise((r) => setTimeout(r, 16));
    samples.push(Math.max(0, Date.now() - t0 - 16));
  }
  return samples.reduce((a, b) => a + b, 0) / samples.length;
}

function diskPerf(app) {
  const file = path.join(tmpDirOf(app), `zhabao-selftest-${Date.now()}.bin`);
  const buf = Buffer.alloc(4 * 1024 * 1024, 7);
  const t0 = Date.now();
  fs.writeFileSync(file, buf);
  const writeMs = Date.now() - t0;
  const t1 = Date.now();
  const back = fs.readFileSync(file);
  const readMs = Date.now() - t1;
  fs.unlinkSync(file);
  const mbps = (n) => (n <= 0 ? 999 : (4 / (n / 1000)).toFixed(1));
  return { writeMs, readMs, ok: back.length === buf.length, writeMBps: mbps(writeMs), readMBps: mbps(readMs) };
}

/**
 * 一键自检：全部在「当前这台电脑」上真实执行，不依赖任何外部测试环境。
 * 覆盖：系统/硬件接口、磁盘读写、本地 HTTP 回环、数据源连通、UI 事件循环延迟。
 */
async function runSelfTest(ctx) {
  const { app, store, port } = ctx;
  const items = [];
  const push = (name, ok, detail, ms) => items.push({ name, ok, detail, ms: ms == null ? null : Math.round(ms) });
  const cfg = store.cfg.get();

  // 1. 系统与硬件
  let t = Date.now();
  const displays = ctx.getDisplays ? ctx.getDisplays() : [];
  const dispText = displays.map((d) => `${d.size.width}×${d.size.height}@${d.scaleFactor}x`).join(' / ') || '未知';
  push(
    '系统与显示器',
    true,
    `${os.type()} ${os.release()} · ${os.arch()} · ${os.hostname()} · 显示器 ${displays.length} 台（${dispText}）`,
    Date.now() - t
  );

  // 2. CPU / 内存 / 磁盘真实读数
  t = Date.now();
  const stats = await Monitor.sample();
  const cpuOk = !!(stats.cpu && stats.cpu.cores > 0);
  push(
    'CPU / 内存 / 磁盘',
    cpuOk && !!stats.mem && !!stats.disk,
    `${stats.cpu ? stats.cpu.model : 'CPU'} · ${stats.cpu ? stats.cpu.cores : 0} 线程 · CPU ${stats.cpu ? stats.cpu.percent.toFixed(0) : '--'}% · ` +
      `内存 ${stats.mem ? stats.mem.usedGB.toFixed(1) : '--'}/${stats.mem ? stats.mem.totalGB.toFixed(1) : '--'} GB · ` +
      `磁盘 ${stats.disk ? stats.disk.drive : '--'} 可用 ${stats.disk ? stats.disk.freeGB.toFixed(0) : '--'} GB`,
    Date.now() - t
  );

  // 3. 电池 / 电源
  t = Date.now();
  push(
    '电池 / 电源接口',
    true,
    stats.battery ? `电量 ${stats.battery.percent}%${stats.battery.charging ? '（充电中）' : '（放电中）'}` : '台式机或无电池设备（AC 供电）',
    Date.now() - t
  );

  // 4. 网络吞吐接口
  t = Date.now();
  push(
    '网络接口',
    !!stats.net,
    stats.net ? `${stats.net.iface || '网卡'} ${stats.net.ip || ''} · ↓${stats.net.rxText} ↑${stats.net.txText}` : '未取到网卡吞吐（可在下次自检重试）',
    Date.now() - t
  );

  // 5. 磁盘读写性能
  t = Date.now();
  try {
    const perf = diskPerf(app);
    push('磁盘读写', perf.ok, `4MB 写入 ${perf.writeMs}ms（${perf.writeMBps} MB/s）· 读取 ${perf.readMs}ms（${perf.readMBps} MB/s）`, Date.now() - t);
  } catch (err) {
    push('磁盘读写', false, `失败：${String(err.message || err).slice(0, 80)}`, Date.now() - t);
  }

  // 6. 本地 HTTP 服务回环
  t = Date.now();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(4000) });
    const body = await res.json();
    push('本地 API 回环', res.ok && body.ok === true, `127.0.0.1:${port} · 版本 ${body.version} · ${body.cards_count} 张卡片`, Date.now() - t);
  } catch (err) {
    push('本地 API 回环', false, `端口 ${port} 无响应：${String(err.message || err).slice(0, 70)}`, Date.now() - t);
  }

  // 7. 数据源连通（NAS 网关）
  t = Date.now();
  const probe = await fetcher.probeDataSource(cfg.dataSourceUrl);
  push(
    '数据源连通',
    probe.ok,
    probe.ok
      ? `${probe.base} · ${probe.ms}ms · 版本 ${probe.version || '未标注'} · 外部卡片 ${probe.cards_count} 张`
      : `${probe.base} · ${probe.error}`,
    Date.now() - t
  );

  // 8. UI 事件循环延迟（卡顿体检）
  t = Date.now();
  const lag = await loopLag();
  push('UI 事件循环', lag < 12, `平均延迟 ${lag.toFixed(1)}ms（<12ms 视为流畅）`, Date.now() - t);

  // 9. 桌面能力
  t = Date.now();
  push(
    '主面板与显示器',
    true,
    `统一面板 ${ctx.panelCount ? ctx.panelCount() : 0} 个 · 功能分区 ${cfg.sections.length} 个 · 显示器绑定可用于整面板迁移/复制 · 开机自启 ${cfg.launchAtLogin ? '开' : '关'}`,
    Date.now() - t
  );

  const passed = items.filter((i) => i.ok).length;
  return {
    startedAt: Date.now(),
    items,
    passed,
    total: items.length,
    allOk: passed === items.length
  };
}

module.exports = { runSelfTest };
