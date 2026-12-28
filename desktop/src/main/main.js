'use strict';

const { app, BrowserWindow, ipcMain, screen, Tray, Menu, globalShortcut, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const { ConfigStore } = require('./config');
const { Store } = require('./store');
const { themeVars } = require('./theme');
const Monitor = require('./monitor');
const fetcher = require('./fetcher');
const { runSelfTest } = require('./selftest');
const { createApiServer } = require('./server');
const { SgccClient, BALANCE_TTL_MS } = require('./sgcc');
const { resolvePanelDisplay, fitBoundsToWorkArea, boardDefaultBounds } = require('./layout');

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setAppUserModelId('com.zhashu.zhabao.desktop');

let config = null;
let store = null;
let tray = null;
let api = null;
let quitting = false;
let lastSelfTest = null;
let pushTimer = null;
let apiPort = null;
let sgcc = null;
let sgccTimer = null;
let lastMonitorPush = 0;
let timerCfg = { refresh: 0, ds: 0 };

// 每个窗口都是一个完整面板实例；displayId 决定看板落在哪台显示器。
const panelWins = new Map();
let manageWin = null;

const singleInstance = app.requestSingleInstanceLock();

function logError(where, err) {
  try {
    const file = path.join(app.getPath('userData'), 'error.log');
    fs.appendFileSync(file, `[${new Date().toISOString()}] ${where}: ${(err && (err.stack || err.message)) || err}\n`, 'utf8');
  } catch (e) {
    /* 忽略日志写入失败 */
  }
}

process.on('uncaughtException', (err) => logError('uncaughtException', err));
process.on('unhandledRejection', (err) => logError('unhandledRejection', err));

if (!singleInstance) {
  app.quit();
} else {
  app.on('second-instance', () => showBoard());
  app.whenReady().then(() => {
    boot().catch((err) => logError('boot', err));
  });
}

async function boot() {
  config = new ConfigStore();
  store = new Store(config);

  store.onUpdate(() => schedulePush(180));
  store.systemActionHandler = async (actionId) => {
    if (actionId === 'sys_selftest') {
      await doSelfTest();
      openPanel('test');
      return;
    }
    openPanel('test');
  };

  Monitor.start();
  Monitor.onChange((stats) => {
    store.updateMonitorCard(stats);
    // 监控卡片只改几个数字，1.5 秒一次的全量 state 广播（含全部卡片与配置）过密，压到 3 秒
    const now = Date.now();
    if (now - lastMonitorPush < 3000) return;
    lastMonitorPush = now;
    schedulePush(600);
  });

  api = createApiServer({
    config,
    store,
    version: () => app.getVersion(),
    runSelfTest: doSelfTest,
    onConfigChanged: () => applyConfigSideEffects()
  });
  api.start();
  apiPort = config.get().httpPort;

  createTray();
  registerShortcuts();
  createConfiguredPanels();
  applyLoginItem();
  initSgcc();

  store.refreshAll('boot').catch(() => {});
  store.startTimers();
  timerCfg = { refresh: config.get().refreshSec, ds: config.get().dataSourceSec };

  app.on('activate', () => showBoard());
}

/* ------------------------------------------------------------------ 状态广播 */

function displaySnapshot() {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((display) => ({
    id: display.id,
    primary: display.id === primaryId,
    bounds: display.bounds,
    workArea: display.workArea,
    size: display.size,
    scaleFactor: display.scaleFactor
  }));
}

function buildState() {
  const cfg = config.get();
  const theme = Object.assign({ id: cfg.theme }, themeVars(cfg.theme));
  // 一次排序后的卡片快照复用给所有分区，避免每个分区各跑一次 sort
  const allCards = store.snapshot();
  const sectionCards = {};
  for (const section of cfg.sections) sectionCards[section.id] = store.resolveSectionCards(section, allCards);
  return {
    version: app.getVersion(),
    platform: process.platform,
    theme,
    fontScale: cfg.fontScale,
    city: cfg.city,
    modules: cfg.modules,
    sections: cfg.sections,
    sectionCards,
    cards: allCards,
    ds: store.ds,
    sgcc: sgccStatus(),
    config: cfg,
    status: {
      lastRefresh: store.lastRefresh,
      errors: store.errors,
      httpPort: cfg.httpPort,
      apiListening: !!(api && api.isListening()),
      panelCount: panelWins.size,
      displays: displaySnapshot(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node
    },
    selfTest: lastSelfTest
  };
}

function schedulePush(delay) {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const state = buildState();
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('state:push', state);
    }
  }, delay == null ? 120 : delay);
}

/* ------------------------------------------------------------------ 桌面看板 + 设置窗口 */

const PRELOAD = path.join(__dirname, '../preload/preload.js');
const BOARD_PAGE = path.join(__dirname, '../renderer/board/index.html');
const PANEL_PAGE = path.join(__dirname, '../renderer/panel/index.html');

function createBoard(panel, show) {
  if (panelWins.has(panel.id)) return panelWins.get(panel.id);
  const display = resolvePanelDisplay(panel, displaySnapshot());
  if (!display) return null;
  const bounds = fitBoundsToWorkArea(panel.bounds || boardDefaultBounds(display.workArea), display.workArea);
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 720,
    minHeight: 320,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    show: false,
    skipTaskbar: true,
    title: '渣宝桌面看板',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  });
  win.loadFile(BOARD_PAGE, { query: { panel: panel.id } });
  win.setAlwaysOnTop(!!panel.alwaysOnTop);
  const reveal = () => {
    if (win.isDestroyed() || !show) return;
    if (panel.maximized) win.maximize();
    win.show();
  };
  win.once('ready-to-show', reveal);
  win.webContents.once('did-finish-load', reveal);

  let saveTimer = null;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (win.isDestroyed() || win.isMaximized() || win.isMinimized()) return;
      const b = win.getBounds();
      config.updatePanel(panel.id, { bounds: { x: b.x, y: b.y, width: b.width, height: b.height } });
    }, 500);
  };
  win.on('moved', persist);
  win.on('resize', persist);
  win.on('maximize', () => config.updatePanel(panel.id, { maximized: true }));
  win.on('unmaximize', () => config.updatePanel(panel.id, { maximized: false }));
  win.on('closed', () => {
    panelWins.delete(panel.id);
    schedulePush(60);
  });
  win.webContents.on('render-process-gone', (_event, details) => {
    logError('board render-process-gone', details.reason);
    if (!quitting) {
      win.destroy();
      setTimeout(() => {
        const current = config.getPanel(panel.id);
        if (current && current.visible) createBoard(current, true);
      }, 800);
    }
  });
  panelWins.set(panel.id, win);
  return win;
}

function createConfiguredPanels() {
  const show = !config.get().startHidden;
  for (const panel of config.get().panels) {
    if (panel.visible) createBoard(panel, show);
  }
}

/** 设置窗口只有一个，按需创建；它不属于看板实例，不参与副屏复制。 */
function openManage(tab) {
  if (manageWin && !manageWin.isDestroyed()) {
    if (manageWin.isMinimized()) manageWin.restore();
    manageWin.show();
    manageWin.focus();
    if (tab) manageWin.webContents.send('panel:navigate', tab);
    return manageWin;
  }
  manageWin = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    frame: false,
    show: false,
    transparent: true,
    backgroundColor: '#00000000',
    title: '渣宝桌面 · 设置',
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false
    }
  });
  manageWin.loadFile(PANEL_PAGE, { query: { tab: tab || 'sections' } });
  manageWin.once('ready-to-show', () => {
    if (!manageWin || manageWin.isDestroyed()) return;
    manageWin.center();
    manageWin.show();
    manageWin.focus();
  });
  manageWin.on('closed', () => {
    manageWin = null;
  });
  return manageWin;
}

function boardPanel() {
  return config.get().panels.find((panel) => panel.kind !== 'manage') || config.get().panels[0];
}

function showBoard(instanceId) {
  const panel = (instanceId && config.getPanel(instanceId)) || boardPanel();
  if (!panel) return null;
  if (!panel.visible) {
    config.updatePanel(panel.id, { visible: true });
  }
  const win = panelWins.get(panel.id) || createBoard(config.getPanel(panel.id), true);
  if (!win || win.isDestroyed()) return null;
  if (win.isMinimized()) win.restore();
  win.show();
  return win;
}

function openPanel(tab, instanceId) {
  if (!tab || tab === 'board') {
    return showBoard(instanceId);
  }
  return openManage(tab);
}

function applyPanelsConfig() {
  for (const panel of config.get().panels) {
    if (panel.kind === 'manage') continue;
    const win = panelWins.get(panel.id);
    if (!panel.visible) {
      if (win && !win.isDestroyed()) win.destroy();
      panelWins.delete(panel.id);
    } else if (!win) {
      createBoard(panel, true);
    }
  }
  for (const [id, win] of panelWins.entries()) {
    if (!config.getPanel(id)) {
      if (!win.isDestroyed()) win.destroy();
      panelWins.delete(id);
    }
  }
  updateTrayMenu();
  schedulePush(80);
}

function toggleBoard() {
  const panel = boardPanel();
  if (!panel) return;
  const win = panelWins.get(panel.id);
  if (win && !win.isDestroyed() && win.isVisible()) {
    win.hide();
  } else {
    showBoard(panel.id);
  }
}

function movePanelToDisplay(instanceId, displayId) {
  const panel = config.getPanel(instanceId || (boardPanel() && boardPanel().id));
  const display = displaySnapshot().find((item) => item.id === Number(displayId));
  if (!panel || panel.kind === 'manage' || !display) return false;
  config.updatePanel(panel.id, { displayId: display.id, bounds: null, visible: true });
  const win = panelWins.get(panel.id) || createBoard(config.getPanel(panel.id), true);
  if (win && !win.isDestroyed()) {
    if (win.isMaximized()) win.unmaximize();
    win.setBounds(fitBoundsToWorkArea(boardDefaultBounds(display.workArea), display.workArea));
    win.show();
  }
  updateTrayMenu();
  schedulePush(60);
  return true;
}

function setBoardPin(on) {
  const panel = boardPanel();
  if (!panel) return false;
  config.updatePanel(panel.id, { alwaysOnTop: !!on });
  const win = panelWins.get(panel.id);
  if (win && !win.isDestroyed()) win.setAlwaysOnTop(!!on);
  updateTrayMenu();
  schedulePush(60);
  return true;
}


/* ------------------------------------------------------------------ 托盘与快捷键 */

function trayImage() {
  const file = path.join(__dirname, '../assets/tray.png');
  const img = nativeImage.createFromPath(file);
  return img.isEmpty() ? nativeImage.createEmpty() : img.resize({ width: 16, height: 16 });
}

function buildTrayMenu() {
  const cfg = config.get();
  const themeItems = [
    { id: 'door', label: '中式暗夜玻璃' },
    { id: 'tech', label: '科技蓝面板' },
    { id: 'oled', label: '纯黑防烧屏' },
    { id: 'glass', label: '毛玻璃 · 深色' },
    { id: 'glassLight', label: '毛玻璃 · 浅色' },
    { id: 'liquid', label: '液态玻璃 · 深色' },
    { id: 'liquidLight', label: '液态玻璃 · 浅色' }
  ].map((theme) => ({
    label: theme.label,
    type: 'radio',
    checked: cfg.theme === theme.id,
    click: () => setTheme(theme.id)
  }));
  const displays = displaySnapshot();
  const displayMenu = displays.length > 1
    ? [{
        label: '看板移到显示器',
        submenu: displays.map((display, index) => ({
          label: `${index + 1}. ${display.size.width}×${display.size.height}${display.primary ? '（主屏）' : ''}`,
          click: () => movePanelToDisplay(boardPanel() && boardPanel().id, display.id)
        }))
      }]
    : [];
  return Menu.buildFromTemplate([
    { label: '显示 / 隐藏桌面看板', accelerator: 'Ctrl+Alt+H', click: () => toggleBoard() },
    { label: '打开设置与分区', accelerator: 'Ctrl+Alt+P', click: () => openPanel('sections') },
    { type: 'separator' },
    { label: '立即刷新数据', accelerator: 'Ctrl+Alt+R', click: () => refreshNow() },
    { label: '一键自检本机', accelerator: 'Ctrl+Alt+S', click: () => doSelfTest().then(() => openPanel('test')) },
    { label: '看板保持在最前', type: 'checkbox', checked: !!(boardPanel() && boardPanel().alwaysOnTop), click: (item) => setBoardPin(item.checked) },
    { label: '主题', submenu: themeItems },
    ...displayMenu,
    { type: 'separator' },
    { label: '打开本地接口页', click: () => shell.openExternal(`http://127.0.0.1:${config.get().httpPort}/`) },
    { label: '数据目录', click: () => shell.openPath(config.dir) },
    { type: 'separator' },
    { label: '退出渣宝桌面', click: () => quitApp() }
  ]);
}

/** 主题 / 置顶 / 显示器变化后重建托盘菜单，否则勾选状态会跟实际配置错位。 */
function updateTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(buildTrayMenu());
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip('渣宝桌面 · 桌面看板');
  updateTrayMenu();
  tray.on('click', () => showBoard());
}

function setTheme(theme) {
  config.patch({ theme });
  store.emit('config');
  updateTrayMenu();
  schedulePush(60);
}

function refreshNow() {
  store.refreshAll('manual').catch(() => {});
  store.emit('action');
}

function registerShortcuts() {
  const bind = (accelerator, fn) => {
    try {
      globalShortcut.register(accelerator, fn);
    } catch (err) {
      console.warn('[shortcut] 注册失败', accelerator, err.message);
    }
  };
  bind('Control+Alt+H', () => toggleBoard());
  bind('Control+Alt+P', () => openPanel('sections'));
  bind('Control+Alt+R', () => refreshNow());
  bind('Control+Alt+S', () => doSelfTest().then(() => openPanel('test')));
  bind('Control+Alt+T', () => {
    const order = ['door', 'tech', 'oled', 'glass', 'glassLight', 'liquid', 'liquidLight'];
    const next = order[(order.indexOf(config.get().theme) + 1) % order.length];
    setTheme(next);
  });
}

/* ------------------------------------------------------------------ 网上国网余额 */

function sgccStatus() {
  if (!sgcc) return null;
  const st = sgcc.status || {};
  return {
    ok: !!st.ok,
    balance: st.balance == null ? null : Number(st.balance),
    at: Number(st.at) || 0,
    error: String(st.error || ''),
    message: String(st.message || ''),
    cooldownUntil: Number(st.cooldownUntil) || 0,
    consTail: String(st.consTail || ''),
    account: String(st.account || config.get().sgccAccount || ''),
    busy: !!sgcc.busy
  };
}

function initSgcc() {
  sgcc = new SgccClient({ dir: config.dir });
  const last = sgcc.session && sgcc.session.balance;
  if (last && Number.isFinite(Number(last.balance))) {
    store.setRealElec({ balance: Number(last.balance), at: Number(last.at) || 0 });
  }
  setTimeout(() => syncSgcc(false).catch(() => {}), 2500);
  clearInterval(sgccTimer);
  sgccTimer = setInterval(() => syncSgcc(false).catch(() => {}), BALANCE_TTL_MS);
}

async function syncSgcc(force) {
  if (!sgcc) return null;
  const cfg = config.get();
  if (!cfg.sgccEnabled) {
    sgcc.status.error = 'disabled';
    sgcc.status.message = '网上国网直连已关闭，电费使用数据源余额';
    schedulePush(80);
    return sgccStatus();
  }
  if (sgcc.busy) return sgccStatus();
  if (!force && sgcc.cachedBalance()) return sgccStatus();
  if (!cfg.sgccAccount || String(cfg.sgccPasswordMd5 || '').length !== 32) {
    sgcc.status.error = 'not_configured';
    sgcc.status.message = '请填写网上国网手机号与密码后点击「保存并测试」';
    schedulePush(80);
    return sgccStatus();
  }
  sgcc.busy = true;
  try {
    const real = await sgcc.fetchBalance(cfg.sgccAccount, cfg.sgccPasswordMd5, cfg.sgccConsTail);
    if (real) {
      store.setRealElec(real);
      config.patch({ elecBalance: real.balance, elecSource: 'sgcc', elecSourceAt: real.at });
      store.emit('source');
    }
  } catch (err) {
    sgcc.status.error = 'unknown';
    sgcc.status.message = String(err.message || err);
  } finally {
    sgcc.busy = false;
    schedulePush(120);
  }
  return sgccStatus();
}

/* ------------------------------------------------------------------ 自检与配置 */

async function doSelfTest() {
  lastSelfTest = await runSelfTest({
    app,
    store,
    port: config.get().httpPort,
    getDisplays: () => displaySnapshot(),
    panelCount: () => panelWins.size
  });
  schedulePush(60);
  return lastSelfTest;
}

function applyLoginItem() {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: !!config.get().launchAtLogin, openAsHidden: true, args: ['--autostart'] });
  } catch (err) {
    console.warn('[login] 设置开机自启失败:', err.message);
  }
}

function applyConfigSideEffects() {
  const cfg = config.get();
  if (api && apiPort !== cfg.httpPort) {
    api.stop();
    apiPort = cfg.httpPort;
    setTimeout(() => api.start(), 200);
  }
  // 同步间隔改动后要重建定时器，否则新配置要等下次重启才生效
  if (timerCfg.refresh !== cfg.refreshSec || timerCfg.ds !== cfg.dataSourceSec) {
    timerCfg = { refresh: cfg.refreshSec, ds: cfg.dataSourceSec };
    store.startTimers();
  }
  applyPanelsConfig();
  applyLoginItem();
  schedulePush(120);
}

/* ------------------------------------------------------------------ IPC */

ipcMain.handle('state:get', () => buildState());

// 只有这些字段会改变外部数据内容，才需要重新拉取；
// 主题 / 字号 / 液态玻璃参数等纯渲染字段不该触发网络请求，否则拖一次滑杆就是一轮行情+天气请求。
const NETWORK_KEYS = ['modules', 'dataSourceUrl', 'city', 'province', 'haEnabled', 'haUrl', 'haToken', 'haEntities'];

ipcMain.handle('config:patch', (_event, patch) => {
  const changed = config.patch(patch || {});
  if (changed) {
    const keys = Object.keys(patch || {});
    store.ds.base = fetcher.normalizeBase(config.get().dataSourceUrl);
    store.rebuildUtility();
    store.emit('config');
    if (keys.some((key) => NETWORK_KEYS.includes(key))) store.refreshAll('config').catch(() => {});
    applyConfigSideEffects();
    if (keys.some((key) => key.startsWith('sgcc'))) syncSgcc(true).catch(() => {});
  }
  return buildState();
});

ipcMain.handle('section:patch', (_event, payload) => {
  if (payload && payload.id) config.updateSection(payload.id, payload.patch || {});
  store.emit('config');
  schedulePush(60);
  return buildState();
});

ipcMain.handle('section:add', (_event, section) => {
  config.addSection(section || {});
  store.emit('config');
  schedulePush(60);
  return buildState();
});

ipcMain.handle('section:remove', (_event, id) => {
  config.removeSection(id);
  store.emit('config');
  schedulePush(60);
  return buildState();
});

ipcMain.handle('action:run', async (_event, actionId) => {
  try {
    const result = await store.runAction(actionId);
    schedulePush(120);
    return Object.assign({ ok: true }, result);
  } catch (err) {
    return { ok: false, error: String(err.message || err) };
  }
});

ipcMain.handle('data:refresh', async () => {
  await store.refreshSource(true).catch(() => {});
  await store.refreshAll('manual').catch(() => {});
  schedulePush(60);
  return buildState();
});

ipcMain.handle('monitor:sample', async () => Monitor.sample());
ipcMain.handle('ds:probe', async (_event, url) => fetcher.probeDataSource(url || config.get().dataSourceUrl));
ipcMain.handle('selftest:run', async () => doSelfTest());

ipcMain.handle('sgcc:refresh', async () => {
  const status = await syncSgcc(true);
  schedulePush(60);
  return { status, state: buildState() };
});

ipcMain.handle('sgcc:test', async (_event, payload) => {
  const input = payload || {};
  const patch = {};
  if (input.account != null) patch.sgccAccount = String(input.account).trim();
  if (input.consTail != null) patch.sgccConsTail = String(input.consTail).trim();
  if (input.password) patch.sgccPasswordMd5 = crypto.createHash('md5').update(String(input.password)).digest('hex');
  if (Object.keys(patch).length) config.patch(patch);
  config.patch({ sgccEnabled: true });
  const status = await syncSgcc(true);
  schedulePush(60);
  return { status, state: buildState() };
});

ipcMain.handle('card:push', (_event, payload) => {
  if (!payload || !payload.id) return buildState();
  store.putExternal({
    id: String(payload.id),
    title: String(payload.title || payload.id),
    subtitle: payload.subtitle || '本机推送',
    priority: Number.isFinite(Number(payload.priority)) ? Number(payload.priority) : 60,
    ttl_sec: Number(payload.ttl_sec) || 86400,
    items: Array.isArray(payload.items) ? payload.items : []
  });
  schedulePush(60);
  return buildState();
});

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  node: process.versions.node,
  platform: process.platform,
  arch: process.arch,
  userData: app.getPath('userData'),
  port: config.get().httpPort,
  packaged: app.isPackaged,
  displays: displaySnapshot()
}));

ipcMain.handle('panel:moveToDisplay', (_event, payload) => {
  movePanelToDisplay(payload && payload.id, payload && payload.displayId);
  return buildState();
});

ipcMain.handle('board:pin', (_event, on) => {
  setBoardPin(!!on);
  return buildState();
});

ipcMain.on('board:hide', () => {
  const panel = boardPanel();
  const win = panel && panelWins.get(panel.id);
  if (win && !win.isDestroyed()) win.hide();
});

ipcMain.on('panel:open', (_event, tab) => openPanel(tab));

// 看板高度贴合内容，避免卡片下方留出透明空窗
ipcMain.on('board:fit-height', (event, height) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || win.isMaximized() || win.isMinimized()) return;
  const b = win.getBounds();
  const area = screen.getDisplayMatching(b).workArea;
  const maxH = Math.max(320, area.y + area.height - b.y);
  const target = Math.max(320, Math.min(Math.round(Number(height) || 0), maxH));
  if (Math.abs(b.height - target) <= 2) return;
  win.setBounds({ x: b.x, y: b.y, width: b.width, height: target });
});
ipcMain.on('panel:close', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.close();
});
ipcMain.on('panel:minimize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && !win.isDestroyed()) win.minimize();
});
ipcMain.on('app:quit', () => quitApp());

function expandedCardsWithout(section, cardId) {
  const cards = [];
  for (const id of section.cards || []) {
    if (id === '__external__') {
      for (const card of store.snapshot().filter((item) => item.external)) cards.push(card.id);
    } else {
      cards.push(id);
    }
  }
  return [...new Set(cards)].filter((id) => id !== cardId);
}

ipcMain.handle('card:menu', (event, info) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const card = store.getCard(info && info.cardId);
  if (!win || !card) return;
  const sections = config.get().sections;
  // 一次 patch 写完所有分区，避免逐分区 updateSection 触发 N 次配置归一化与同步写盘
  const rewrite = (targetId) => {
    const next = sections.map((section) => {
      const cards = expandedCardsWithout(section, card.id);
      if (section.id === targetId) cards.push(card.id);
      return Object.assign({}, section, { cards: [...new Set(cards)] });
    });
    config.patch({ sections: next });
    store.emit('config');
    schedulePush(60);
  };
  const menu = Menu.buildFromTemplate([
    {
      label: '移动到分区',
      submenu: sections.map((section) => ({ label: section.name, click: () => rewrite(section.id) }))
    },
    {
      label: '从总览隐藏此卡片',
      click: () => rewrite(null)
    },
    { type: 'separator' },
    { label: '立即刷新数据', click: () => refreshNow() },
    { label: '分区与卡片管理…', click: () => openPanel('sections') }
  ]);
  menu.popup({ window: win, x: Math.round(info.x || 0), y: Math.round(info.y || 0) });
});

function quitApp() {
  quitting = true;
  app.quit();
}

app.on('before-quit', () => {
  quitting = true;
  globalShortcut.unregisterAll();
  if (store) store.stopTimers();
  clearInterval(sgccTimer);
  sgccTimer = null;
  Monitor.stop();
  if (api) api.stop();
});

app.on('window-all-closed', () => {
  if (quitting) app.quit();
});
