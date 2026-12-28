'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const on = (channel) => (cb) => {
  const handler = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('zbd', {
  getState: () => ipcRenderer.invoke('state:get'),
  onState: on('state:push'),
  patchConfig: (patch) => ipcRenderer.invoke('config:patch', patch),

  setSection: (id, patch) => ipcRenderer.invoke('section:patch', { id, patch }),
  addSection: (section) => ipcRenderer.invoke('section:add', section),
  removeSection: (id) => ipcRenderer.invoke('section:remove', id),

  runAction: (id) => ipcRenderer.invoke('action:run', id),
  refreshAll: (force) => ipcRenderer.invoke('data:refresh', force),
  monitorNow: () => ipcRenderer.invoke('monitor:sample'),
  probeData: (url) => ipcRenderer.invoke('ds:probe', url),
  runSelfTest: () => ipcRenderer.invoke('selftest:run'),
  sgccRefresh: () => ipcRenderer.invoke('sgcc:refresh'),
  sgccTest: (payload) => ipcRenderer.invoke('sgcc:test', payload),

  openPanel: (tab) => ipcRenderer.send('panel:open', tab),
  closePanel: () => ipcRenderer.send('panel:close'),
  minimizePanel: () => ipcRenderer.send('panel:minimize'),
  boardPin: (on) => ipcRenderer.invoke('board:pin', on),
  fitBoardHeight: (height) => ipcRenderer.send('board:fit-height', height),
  hideBoard: () => ipcRenderer.send('board:hide'),
  onNavigate: on('panel:navigate'),
  movePanelToDisplay: (id, displayId) => ipcRenderer.invoke('panel:moveToDisplay', { id, displayId }),
  cardMenu: (info) => ipcRenderer.invoke('card:menu', info),
  pushCard: (payload) => ipcRenderer.invoke('card:push', payload),
  appInfo: () => ipcRenderer.invoke('app:info'),
  quit: () => ipcRenderer.send('app:quit')
});
