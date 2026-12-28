'use strict';

const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');

/**
 * 本机系统资源采集（内置本地测试能力的底座）。
 * - CPU / 内存 / 磁盘 / 系统运行时长：Node 原生 os / fs.statfs，零依赖；
 * - 网络吞吐 / 电池：Windows PowerShell CIM 查询（真实硬件接口），15s 一次；
 * 全部指标都是当前电脑的真实读数，不需要任何外部测试环境。
 */

const stats = {
  hostname: os.hostname(),
  osName: `Windows ${process.getSystemVersion ? process.getSystemVersion() : os.release()}`,
  cpu: null,
  mem: null,
  disk: null,
  net: null,
  battery: null,
  uptime: ''
};

let prevCpu = sampleCpu();
let prevNet = null;
let timerFast = null;
let timerSlow = null;
let listeners = new Set();

function sampleCpu() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total, model: (cpus[0] && cpus[0].model ? cpus[0].model : 'CPU').replace(/\s+/g, ' '), cores: cpus.length };
}

function readCpu() {
  const cur = sampleCpu();
  const dIdle = cur.idle - prevCpu.idle;
  const dTotal = cur.total - prevCpu.total;
  const percent = dTotal > 0 ? Math.max(0, Math.min(100, (1 - dIdle / dTotal) * 100)) : 0;
  prevCpu = cur;
  return { percent, model: shorten(cur.model, 42), cores: cur.cores };
}

function shorten(str, max) {
  const s = String(str || '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function readMem() {
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  return {
    totalGB: total / 1024 ** 3,
    usedGB: used / 1024 ** 3,
    percent: (used / total) * 100
  };
}

function readDisk() {
  const drive = `${(process.env.SystemDrive || 'C:').replace('\\', '')}\\`;
  try {
    const st = fs.statfsSync(drive);
    const total = st.blocks * st.bsize;
    const free = st.bavail * st.bsize;
    return {
      drive: drive.replace('\\', ''),
      totalGB: total / 1024 ** 3,
      freeGB: free / 1024 ** 3,
      percent: total > 0 ? ((total - free) / total) * 100 : 0
    };
  } catch (err) {
    return null;
  }
}

function primaryIp() {
  const ifaces = os.networkInterfaces();
  const names = Object.keys(ifaces);
  for (const name of names) {
    for (const item of ifaces[name] || []) {
      if (item.family === 'IPv4' && !item.internal) return { ip: item.address, name };
    }
  }
  return { ip: '', name: '' };
}

function formatRate(bytesPerSec) {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec < 0) return '0 B/s';
  if (bytesPerSec >= 1024 ** 2) return `${(bytesPerSec / 1024 ** 2).toFixed(2)} MB/s`;
  if (bytesPerSec >= 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  return `${bytesPerSec.toFixed(0)} B/s`;
}

function formatUptime(sec) {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d} 天 ${h} 小时`;
  if (h > 0) return `${h} 小时 ${m} 分`;
  return `${m} 分钟`;
}

function ps(command, timeout = 6000) {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { windowsHide: true, timeout },
      (err, stdout) => {
        if (err) resolve('');
        else resolve(String(stdout || '').trim());
      }
    );
  });
}

async function refreshNet() {
  const out = await ps(
    '$a = Get-NetAdapterStatistics; $r = ($a | Measure-Object -Property ReceivedBytes -Sum).Sum; ' +
      '$t = ($a | Measure-Object -Property SentBytes -Sum).Sum; Write-Output ($r.ToString() + "|" + $t.ToString())'
  );
  if (!out || !out.includes('|')) return;
  const [r, t] = out.split('|').map((v) => Number(v) || 0);
  const ts = Date.now();
  const ip = primaryIp();
  if (!prevNet) {
    // 首次采样只作为基线，1.2 秒后再采一次算出速率
    prevNet = { rx: r, tx: t, ts };
    setTimeout(() => {
      refreshNet().catch(() => {});
    }, 1200);
    return;
  }
  const dt = Math.max(0.2, (ts - prevNet.ts) / 1000);
  stats.net = {
    rx: (r - prevNet.rx) / dt,
    tx: (t - prevNet.tx) / dt,
    rxText: formatRate((r - prevNet.rx) / dt),
    txText: formatRate((t - prevNet.tx) / dt),
    ip: ip.ip,
    iface: ip.name
  };
  prevNet = { rx: r, tx: t, ts };
  emit();
}

async function refreshBattery() {
  const out = await ps(
    '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; ' +
      'if ($b) { "$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)" } else { "none" }'
  );
  if (!out || out === 'none') {
    stats.battery = null;
    return;
  }
  const [pct, status] = out.split('|');
  const percent = Number(pct);
  if (!Number.isFinite(percent)) {
    stats.battery = null;
    return;
  }
  // BatteryStatus: 2 = 接通电源（充电/满电）
  stats.battery = { percent, charging: Number(status) === 2 };
}

function tickFast() {
  stats.cpu = readCpu();
  stats.mem = readMem();
  stats.disk = readDisk();
  stats.uptime = formatUptime(os.uptime());
  emit();
}

function emit() {
  for (const fn of listeners) {
    try {
      fn(stats);
    } catch (err) {
      /* 忽略单个监听器异常 */
    }
  }
}

const Monitor = {
  getStats() {
    return stats;
  },
  onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  start() {
    if (timerFast) return;
    tickFast();
    timerFast = setInterval(tickFast, 1500);
    timerSlow = setInterval(() => {
      refreshNet().catch(() => {});
      refreshBattery().catch(() => {});
    }, 15000);
    refreshNet().catch(() => {});
    refreshBattery().catch(() => {});
  },
  stop() {
    clearInterval(timerFast);
    clearInterval(timerSlow);
    timerFast = null;
    timerSlow = null;
  },
  /** 供自检使用：立即刷新一次慢指标并返回快照。 */
  async sample() {
    tickFast();
    await Promise.all([refreshNet().catch(() => {}), refreshBattery().catch(() => {})]);
    return stats;
  }
};

module.exports = Monitor;
